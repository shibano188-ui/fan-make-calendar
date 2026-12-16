// おまかせ登録（プレミアム・2026-12-16 柴野）。先に決めた条件に合う新しい予定を、その人の ♡（＝カレンダー）に自動で入れる。
// アンケートで「条件を決めて自動で入れてほしい」が35%。フォローが増えるほど1件ずつ ♡ を押すのが面倒になるので、そこを課金で解決してもらう。
// 条件は auto_add_rules（本人が /auto-add で作る）、入れた記録は auto_add_log（sql/2026-12-16-auto-add-rules.sql）。
// 表がまだ無い環境（SQL 未適用）では空振りするだけ。
//
// 入れる予定（**全部に当たるものだけ**。迷ったら入れない側に倒す）:
//   - 前の回より後に公開された予定（pool = 0）。確認中（pool -1 / -2）は見ない。確認中から公開に変わったものは拾う
//   - **だれかが確かめた予定だけ**（2026-12-17）: ボット自身の投稿（staff.role = 'bot'）か、ボットがポストと照らし合わせて
//     公開した予定（_checked.ts の控え）。events は本人なら pool = 0 のまま直接入れられるので、公開されているだけの予定は入れない
//     （人気作品に言葉を合わせた投稿が、確かめなしで大勢のカレンダーと通知に入るのを防ぐ）
//   - 条件を作った（直した・オンにし直した）時刻より後に投稿された予定。さかのぼっては入れない
//   - これからの予定（日付がどれも過ぎた在庫品などは入れない）
// 入れる相手（**サーバーの値だけで決める**。画面から送られた値は信じない）:
//   - プレミアムが今有効な人（_alerts.ts の activePremiumUsers）。期限が切れた人の条件は残るが、効かない
//   - その作品を今フォローしていて、非表示（hidden_work_ids）にもミュート（muted_work_ids）にもしていない人
//   - 自分が投稿した予定・ブロックした人の予定・もう ♡ している予定は入れない
//   - 前におまかせで入れた予定は、本人が ♡ を外していても二度と入れない（auto_add_log の主キー）
//
// 入れ方は条件ごとに2つ（auto_add_rules.mode・2026-12-17 柴野「候補だけ出してほしい人もいる」）:
//   add … ♡ を入れる（カレンダーに入る）／suggest … ♡ は入れず、候補として知らせるだけ。
//   同じ予定に両方の条件が当たったら add を取る。どちらも auto_add_log に書くので、同じ予定を二度知らせない
//
// 入れる数: 1人につき1回30件まで（PER_USER_PER_RUN）。超えた分は古い順に次の回へ回す（bot_state の carry）。
//   店の初回の巡回で何百件も足されたとき、広い条件の人に一度に入れて、ボットの持ち時間を使い切らないため
//
// 知らせ方: 入れた分を1人1通にまとめて「おまかせで3件入れました」（notifyAutoAdded）。候補は別の1通「新しい候補が3件」。
//   1人あたり1時間に1回まで（それまでに入った分は、次の1通にまとめる）。
//   ボットは GitHub Actions で回っていてプッシュの鍵を持たないので、送るのは5分おきの api/notify-preorder-starts.ts から。
//   締切や受付開始の通知は、♡ が付いたので今までの仕組み（_alerts.ts の pushAlerts）でそのまま届く。
import type { SupabaseClient } from '@supabase/supabase-js';
import { activePremiumUsers, selectAll, writeSkippingBad, logPushRun } from './_alerts.js';
import { sendPushes, fcmConfigured, type PushMessage } from './_fcm.js';
import { matchesRule, ruleFromRow, eventFromRow, AUTO_ADD_MAX_RULES, type AutoAddRule, type AutoAddEvent } from './_autoaddMatch.js';
import { loadCheckedPublished } from './_checked.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

/** 1回に見る新しい予定の数。巡回が一度に数百件足すことがあるので、残りは次の回（10分後）に回す */
const SCAN_LIMIT = 300;
/** 投稿されてからこの時間は待つ。書き込みの途中の行を「見た」ことにして飛ばさないため */
const SETTLE_MS = 30_000;
/** さかのぼる上限。ボットが長く止まっていたあとに、古い予定をまとめて入れない。
 *  確認中の予定の控えも、前の回からこれ以上あいていたら使わない（ずっと前に公開された予定を今入れない） */
const LOOKBACK_MS = 24 * 60 * 60 * 1000;
const IN_CHUNK = 100;
/** 1人に1回で入れる数（♡ と候補を合わせて）。超えた分は次の回に回す */
export const PER_USER_PER_RUN = 30;
/** 次の回に回す予定の数の上限。これを超えた分は入れない（新しいものから落とす） */
const CARRY_LIMIT = 1000;
/** 通知は1人あたりこの間隔に1回まで */
const NOTIFY_GAP_MS = 60 * 60 * 1000;
const EVENT_COLS = 'id, title, work_id, author_id, pool, category, type, event_date, end_date, date_label, is_order_made, preorder_start_date, preorder_end_date, prefecture, created_at';

function jstToday(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function asIdSet(v: unknown): Set<string> {
  return new Set(Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : []);
}

export type AutoAddMode = 'add' | 'suggest';
export const modeOf = (v: unknown): AutoAddMode => (v === 'suggest' ? 'suggest' : 'add');
export type RuleEntry = { id: string; userId: string; updatedAt: string; rule: AutoAddRule; mode: AutoAddMode };
export type EventEntry = {
  id: string; authorId: string | null; pool: number;
  /** この時刻より後に、みんなに見えるようになった。新しく投稿された予定は投稿の時刻。確認中から公開に変わった予定は
   *  投稿の時刻が古いままなので、前の回の時刻（そのときはまだ確認中だった）を入れる */
  since: string;
  /** だれかが確かめた予定か（ボットの投稿・ボットが照らし合わせて公開した予定）。false の予定は入れない */
  trusted: boolean;
  event: AutoAddEvent;
};
/** その人について、サーバーで確かめたこと。**ここに居ない人には何も入れない** */
export type UserFacts = { premium: boolean; follows: Set<string>; hidden: Set<string>; muted: Set<string>; blocked: Set<string> };
export type Planned = { userId: string; eventId: string; ruleId: string; mode: AutoAddMode };

/** だれに・どの予定を入れるかを決める。DB を触らない（scratchpad のスクリプトで確かめられるように分けてある）。
 *  もう ♡ しているか・前に入れたかは、このあと DB で確かめる（applyPlanned） */
export function planAutoAdds(events: EventEntry[], rules: RuleEntry[], facts: Map<string, UserFacts>, today: string): Planned[] {
  const out: Planned[] = [];
  const seen = new Set<string>();
  const perUser = new Map<string, number>();
  // 1人の条件の数は作った順で数え、照らすのは add の条件から（同じ予定に候補の条件も当たったら、入れるほうを取る）
  const counted = rules.filter((r) => {
    const n = (perUser.get(r.userId) ?? 0) + 1;
    perUser.set(r.userId, n);
    return n <= AUTO_ADD_MAX_RULES;
  });
  const ordered = [...counted.filter((r) => r.mode !== 'suggest'), ...counted.filter((r) => r.mode === 'suggest')];
  for (const r of ordered) {
    const f = facts.get(r.userId);
    // 1人の条件は AUTO_ADD_MAX_RULES まで（画面でも止めているが、直接書かれても増やさない。上の counted で数えた）
    if (!f || !f.premium) continue;
    const ruleAt = Date.parse(r.updatedAt);
    for (const e of events) {
      const wid = e.event.workId;
      if (e.pool !== 0 || !wid || !e.trusted) continue;
      if (e.authorId && e.authorId === r.userId) continue;
      if (!f.follows.has(wid) || f.hidden.has(wid) || f.muted.has(wid)) continue;
      if (e.authorId && f.blocked.has(e.authorId)) continue;
      // 条件を作る（直す・オンにし直す）前から見えていた予定は入れない。時刻が読めないときも入れない
      if (!(Date.parse(e.since) >= ruleAt)) continue;
      if (!matchesRule(r.rule, e.event, today)) continue;
      const key = `${r.userId}|${e.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ userId: r.userId, eventId: e.id, ruleId: r.id, mode: r.mode });
    }
  }
  return out;
}

/** trusted は、全部の予定を集めたあとで付ける（autoAdd） */
function toEntry(r: Record<string, unknown>, since?: string): EventEntry {
  return {
    id: r.id as string, authorId: (r.author_id as string | null) ?? null, pool: r.pool as number,
    since: since ?? (r.created_at as string), trusted: false, event: eventFromRow(r),
  };
}

/** 条件のある人について、プレミアム・フォロー・非表示・ミュート・ブロックを読む。
 *  **読めなかったら投げる**（読めないまま進むと「だれも止めていない」になり、止めた人にも入れてしまう） */
async function loadFacts(db: Db, userIds: string[]): Promise<Map<string, UserFacts>> {
  const facts = new Map<string, UserFacts>();
  const premium = await activePremiumUsers(db, userIds);
  const ids = [...premium];
  for (const uid of ids) facts.set(uid, { premium: true, follows: new Set(), hidden: new Set(), muted: new Set(), blocked: new Set() });
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const follows = await selectAll<{ user_id: string; work_id: string }>(
      () => db.from('participations').select('user_id, work_id').in('user_id', chunk).order('user_id').order('work_id'));
    for (const f of follows) facts.get(f.user_id)?.follows.add(f.work_id);
    const { data: states, error: stateError } = await db.from('user_app_state').select('user_id, hidden_work_ids, muted_work_ids').in('user_id', chunk);
    if (stateError) throw new Error(`user_app_state: ${stateError.message}`);
    for (const s of states ?? []) {
      const f = facts.get(s.user_id as string);
      if (!f) continue;
      f.hidden = asIdSet(s.hidden_work_ids);
      f.muted = asIdSet(s.muted_work_ids);
    }
    const blocks = await selectAll<{ blocker_id: string; blocked_id: string }>(
      () => db.from('blocks').select('blocker_id, blocked_id').in('blocker_id', chunk).order('blocker_id').order('blocked_id'));
    for (const b of blocks) facts.get(b.blocker_id)?.blocked.add(b.blocked_id);
  }
  return facts;
}

/** 決めた分を入れる。もう ♡ している予定・前に入れた予定は飛ばし、1人につき古い順に PER_USER_PER_RUN 件まで。
 *  記録（auto_add_log）に**書けた行だけ** ♡ を入れる（候補の行は記録だけ）。記録が先なので、二度回っても・本人が ♡ を
 *  外したあとでも、同じ予定は入らない。♡ が入らなかった行は記録を消して、次の回にやり直す。
 *  carry … 次の回に回す予定（上限を超えた分・♡ が入らなかった分） */
async function applyPlanned(db: Db, planned: Planned[], order: Map<string, string>, deadline: number): Promise<{ added: number; done: boolean; carry: Set<string> }> {
  const byUser = new Map<string, Planned[]>();
  for (const p of planned) byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p]);
  let added = 0;
  let done = true;
  const carry = new Set<string>();
  for (const [uid, all] of byUser) {
    if (Date.now() > deadline) { done = false; break; }
    // 古い順（みんなに見えるようになった順）に入れる
    const list = [...all].sort((a, b) => (order.get(a.eventId) ?? '').localeCompare(order.get(b.eventId) ?? ''));
    const skip = new Set<string>();
    for (let i = 0; i < list.length; i += IN_CHUNK) {
      const ids = list.slice(i, i + IN_CHUNK).map((p) => p.eventId);
      const { data: likes, error: likeError } = await db.from('likes').select('event_id').eq('user_id', uid).in('event_id', ids);
      if (likeError) throw new Error(`likes: ${likeError.message}`);
      for (const l of likes ?? []) skip.add(l.event_id as string);
      // 前に入れた予定を先に除く（除かないと、もう入れた分で上限を使ってしまい、次の回に回した分が進まない）
      const { data: had, error: hadError } = await db.from('auto_add_log').select('event_id').eq('user_id', uid).in('event_id', ids);
      if (hadError) throw new Error(`auto_add_log: ${hadError.message}`);
      for (const l of had ?? []) skip.add(l.event_id as string);
    }
    const todo = list.filter((p) => !skip.has(p.eventId));
    for (const p of todo.slice(PER_USER_PER_RUN)) carry.add(p.eventId);
    const rows = todo.slice(0, PER_USER_PER_RUN).map((p) => ({ user_id: uid, event_id: p.eventId, rule_id: p.ruleId, mode: p.mode }));
    if (!rows.length) continue;
    // 入った行だけが返る（前に入れた予定は主キーに当たって返らない）
    const { data: logged, error: logError } = await db.from('auto_add_log')
      .upsert(rows, { onConflict: 'user_id,event_id', ignoreDuplicates: true }).select('event_id, mode');
    if (logError) throw new Error(`auto_add_log: ${logError.message}`);
    // 候補は ♡ を入れない（知らせるのは notifyAutoAdded）
    const toLike = (logged ?? []).filter((l) => l.mode !== 'suggest').map((l) => l.event_id as string);
    added += (logged ?? []).length - toLike.length;
    if (!toLike.length) continue;
    // ♡ はまとめて入れる。まとめて書けなかったときだけ1件ずつ書き直して、入らなかった予定を見つける
    const like = (ids: string[]) => db.from('likes')
      .upsert(ids.map((event_id) => ({ event_id, user_id: uid })), { onConflict: 'event_id,user_id', ignoreDuplicates: true });
    const failed: string[] = [];
    const { error: bulkError } = await like(toLike);
    if (bulkError) {
      for (const id of toLike) {
        const { error } = await like([id]);
        if (error) { failed.push(id); console.error('[auto-add] ♡ を入れられなかった:', uid, id, error.message); }
      }
    }
    if (failed.length) {
      // 記録だけ残ると、その予定は二度と入らない。記録を消して次の回にやり直す（消せなかったら回さない。入れた扱いのまま）
      const { error: undoError } = await db.from('auto_add_log').delete().eq('user_id', uid).in('event_id', failed).is('notified_at', null);
      if (undoError) console.error('[auto-add] 記録を消せなかった:', uid, undoError.message);
      else for (const id of failed) carry.add(id);
    }
    const liked = toLike.filter((id) => !failed.includes(id));
    added += liked.length;
    // 保存してある件数（events.like_count）を合わせる（_submissions.ts の likeFor と同じ）。次の人へ進む前に済ませる
    for (let i = 0; i < liked.length; i += 10) {
      await Promise.all(liked.slice(i, i + 10).map((id) => db.rpc('sync_like_count', { p_event_id: id })));
    }
  }
  return { added, done, carry };
}

/** carry … 前の回に入れきれなかった予定（1人30件の上限を超えた・♡ が入らなかった）。since は、その予定がみんなに見えるようになった時刻 */
type State = { after?: string | null; afterId?: string | null; pending?: string[]; at?: string; carry?: { id: string; since: string }[] };

/** ボットの1回ぶん（api/_bot.ts から10分おき）。どこまで見たかは bot_state（key='auto_add'）に持つ */
export async function autoAdd(db: Db, budgetMs: number): Promise<Record<string, unknown>> {
  const started = Date.now();
  // 全部読む（1000行で切ると、古い条件が多い人の分だけで埋まって、ほかの人の条件が黙って効かなくなる）
  let ruleRows: Record<string, unknown>[];
  try {
    ruleRows = await selectAll<Record<string, unknown>>(() => db.from('auto_add_rules')
      .select('id, user_id, work_id, kind, categories, keywords, preorder_only, prefectures, mode, updated_at')
      .eq('enabled', true).order('created_at', { ascending: true }).order('id', { ascending: true }));
  } catch (e) {
    // 表がまだ無い（SQL 未適用）・読めない → 何もしない。どこまで見たかも進めない
    return { skipped: e instanceof Error ? e.message : String(e) };
  }
  // 条件を持つ人が居なければ、予定も読まない
  if (!ruleRows.length) return { rules: 0 };
  const rules: RuleEntry[] = ruleRows.map((r) => ({
    id: r.id as string, userId: r.user_id as string, updatedAt: r.updated_at as string, rule: ruleFromRow(r), mode: modeOf(r.mode),
  }));

  const { data: st } = await db.from('bot_state').select('value').eq('key', 'auto_add').maybeSingle();
  const state = (st?.value ?? {}) as State;
  const floor = started - LOOKBACK_MS;
  const keep = !!state.after && Date.parse(state.after) > floor;
  let after = keep ? (state.after as string) : new Date(floor).toISOString();
  let afterId = keep ? state.afterId ?? null : null;
  // いちばん古い条件より前に投稿された予定は、どの条件にも当たらない（planAutoAdds）ので読まない
  const earliest = Math.min(...rules.map((r) => Date.parse(r.updatedAt)).filter((t) => !Number.isNaN(t)));
  if (Number.isFinite(earliest) && earliest > Date.parse(after)) { after = new Date(earliest).toISOString(); afterId = null; }
  const fresh = !!state.at && started - Date.parse(state.at) < LOOKBACK_MS;

  // ① 確認中の予定の控え。前の回に確認中で、今は公開（pool = 0）になっているものが「確認中から公開に変わった予定」
  //    （投稿の時刻は古いままなので、②の「前の回より後に投稿された」では拾えない）
  const { data: pendingRows, error: pendingError } = await db.from('events').select('id')
    .in('pool', [-1, -2]).gte('created_at', new Date(started - 30 * 24 * 60 * 60 * 1000).toISOString()).limit(1000);
  if (pendingError) throw new Error(`events(pending): ${pendingError.message}`);
  const pendingNow = (pendingRows ?? []).map((r) => r.id as string);
  const stillPending = new Set(pendingNow);
  const left = fresh ? (state.pending ?? []).filter((id) => !stillPending.has(id)) : [];
  const entries = new Map<string, EventEntry>();
  for (let i = 0; i < left.length; i += IN_CHUNK) {
    const { data, error } = await db.from('events').select(EVENT_COLS).eq('pool', 0).in('id', left.slice(i, i + IN_CHUNK));
    if (error) throw new Error(`events(published): ${error.message}`);
    for (const r of data ?? []) entries.set(r.id as string, toEntry(r as Record<string, unknown>, state.at));
  }

  // 前の回に入れきれなかった予定（今も公開のものだけ）。条件・フォローなどは、下でもう一度はじめから確かめる
  const carried = (state.carry ?? []).filter((c) => c && typeof c.id === 'string' && typeof c.since === 'string' && Date.parse(c.since) > floor - LOOKBACK_MS);
  for (let i = 0; i < carried.length; i += IN_CHUNK) {
    const part = carried.slice(i, i + IN_CHUNK);
    const { data, error } = await db.from('events').select(EVENT_COLS).eq('pool', 0).in('id', part.map((c) => c.id));
    if (error) throw new Error(`events(carry): ${error.message}`);
    const sinceOf = new Map(part.map((c) => [c.id, c.since]));
    for (const r of data ?? []) if (!entries.has(r.id as string)) entries.set(r.id as string, toEntry(r as Record<string, unknown>, sinceOf.get(r.id as string)));
  }

  // ② 前の回より後に投稿された、公開の予定。同じ時刻の行が何百件あっても飛ばさないよう、時刻と id の2つで続きを決める
  let q = db.from('events').select(EVENT_COLS).eq('pool', 0)
    .lt('created_at', new Date(started - SETTLE_MS).toISOString())
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(SCAN_LIMIT);
  q = afterId ? q.or(`created_at.gt.${after},and(created_at.eq.${after},id.gt.${afterId})`) : q.gt('created_at', after);
  const { data: createdRows, error: createdError } = await q;
  if (createdError) throw new Error(`events(new): ${createdError.message}`);
  for (const r of createdRows ?? []) if (!entries.has(r.id as string)) entries.set(r.id as string, toEntry(r as Record<string, unknown>));
  const last = createdRows?.length ? createdRows[createdRows.length - 1] : null;

  let planned: Planned[] = [];
  let added = 0;
  let done = true;
  let carry = new Set<string>();
  let trusted = 0;
  if (entries.size) {
    // だれかが確かめた予定だけを入れる: ボットの投稿か、ボットが照らし合わせて公開した予定。
    // **読めなかったら投げる**（どこまで見たかを進めない。読めないまま進むと、確かめた予定まで通り過ぎる）
    const { data: bots, error: botError } = await db.from('staff').select('user_id').eq('role', 'bot');
    if (botError) throw new Error(`staff: ${botError.message}`);
    const botIds = new Set((bots ?? []).map((b) => b.user_id as string));
    const checked = await loadCheckedPublished(db);
    for (const e of entries.values()) {
      e.trusted = (!!e.authorId && botIds.has(e.authorId)) || checked.has(e.id);
      if (e.trusted) trusted++;
    }
  }
  if (trusted) {
    const facts = await loadFacts(db, [...new Set(rules.map((r) => r.userId))]);
    planned = planAutoAdds([...entries.values()], rules, facts, jstToday());
    const order = new Map([...entries.values()].map((e) => [e.id, e.since]));
    if (planned.length) ({ added, done, carry } = await applyPlanned(db, planned, order, started + budgetMs));
  }
  // 時間切れで入れ残したら、どこまで見たかを進めない（次の回に同じ予定をもう一度見る。入れた分は記録があるので二重にならない）
  if (!done) return { rules: rules.length, checked: entries.size, trusted, matched: planned.length, added, unfinished: true };

  // 入れきれなかった予定は、古い順に次の回へ
  const carryList = [...carry].map((id) => ({ id, since: entries.get(id)?.since ?? '' })).filter((c) => c.since)
    .sort((a, b) => a.since.localeCompare(b.since));
  if (carryList.length > CARRY_LIMIT) console.error(`[auto-add] 次の回に回す予定が多すぎる（${carryList.length}件）。${CARRY_LIMIT}件より後は入れない`);
  const next: State = {
    after: last ? (last.created_at as string) : after,
    afterId: last ? (last.id as string) : afterId,
    pending: pendingNow,
    at: new Date(started).toISOString(),
    carry: carryList.slice(0, CARRY_LIMIT),
  };
  await db.from('bot_state').upsert({ key: 'auto_add', value: next, updated_at: new Date().toISOString() });
  return { rules: rules.length, checked: entries.size, trusted, matched: planned.length, added, ...(carryList.length ? { carried: carryList.length } : {}) };
}

/** 夜は知らせない（23時〜8時・日本時間）。巡回は夜中も予定を足すので、その分は朝8時すぎに1通にまとめる */
function quietHours(now = Date.now()): boolean {
  const h = new Date(now + 9 * 60 * 60 * 1000).getUTCHours();
  return h >= 23 || h < 8;
}

/** おまかせで入れた予定を、本人に1通で知らせる（api/notify-preorder-starts.ts から5分おき）。
 *  **同じ予定を二度知らせない**: 先に notified_at を書き、書けた行だけを送る（二度回っても、同時に回っても、片方にしか返らない）。
 *  送る前に落ちたらその分は届かないが、二重に届くよりよい。お知らせ履歴（notifications）には、プッシュが送れなくても残す */
export async function notifyAutoAdded(db: Db): Promise<Record<string, unknown>> {
  if (quietHours()) return { skipped: 'night' };
  const now = new Date(Date.now());
  const lookback = new Date(now.getTime() - LOOKBACK_MS).toISOString();
  // まだ知らせていない分がある人
  let waiting: string[];
  try {
    const rows = await selectAll<{ user_id: string }>(() => db.from('auto_add_log').select('user_id, event_id')
      .is('notified_at', null).gte('added_at', lookback).order('user_id').order('event_id'));
    waiting = [...new Set(rows.map((r) => r.user_id))];
  } catch (e) {
    // 表がまだ無い（SQL 未適用）→ 何もしない
    return { skipped: e instanceof Error ? e.message : String(e) };
  }
  if (!waiting.length) return { users: 0, sent: 0, failed: 0 };

  // 1人あたり1時間に1回まで（巡回が続くと、10分おきに届いてしまう）。この1時間に知らせた人の分は取らずに残す＝次の1通にまとまる。
  // 読めなかったら、間隔を見ずに送る（届かないよりよい）
  const recent = new Set<string>();
  const gapFrom = new Date(now.getTime() - NOTIFY_GAP_MS).toISOString();
  for (let i = 0; i < waiting.length; i += IN_CHUNK) {
    const { data, error } = await db.from('notifications').select('user_id')
      .eq('kind', 'auto_add').gte('created_at', gapFrom).in('user_id', waiting.slice(i, i + IN_CHUNK)).limit(5000);
    if (error) { console.error('[auto-add] この1時間のお知らせを読めなかった:', error.message); recent.clear(); break; }
    for (const r of data ?? []) recent.add(r.user_id as string);
  }
  const ready = waiting.filter((u) => !recent.has(u));
  if (!ready.length) return { users: 0, sent: 0, failed: 0, held: recent.size };

  const claimed: { user_id: string; event_id: string; mode: string | null }[] = [];
  for (let i = 0; i < ready.length; i += IN_CHUNK) {
    const { data, error } = await db.from('auto_add_log')
      .update({ notified_at: now.toISOString() })
      .is('notified_at', null).gte('added_at', lookback).in('user_id', ready.slice(i, i + IN_CHUNK))
      .select('user_id, event_id, mode');
    if (error) { console.error('[auto-add] 知らせる分を取れなかった:', error.message); continue; }
    claimed.push(...((data ?? []) as typeof claimed));
  }
  if (!claimed.length) return { users: 0, sent: 0, failed: 0 };

  const eventIds = [...new Set(claimed.map((c) => c.event_id as string))];
  const events = new Map<string, { title: string; workName: string }>();
  for (let i = 0; i < eventIds.length; i += IN_CHUNK) {
    const { data, error: eventError } = await db.from('events').select('id, title, works(name)').eq('pool', 0).in('id', eventIds.slice(i, i + IN_CHUNK));
    // 読めなかった分は届かない（取った印は戻さない。二重に届くよりよい）。気づけるようにログには出す
    if (eventError) console.error('[auto-add] 知らせる予定を読めなかった:', eventError.message);
    for (const e of data ?? []) events.set(e.id as string, { title: String(e.title ?? ''), workName: ((e.works as { name?: string } | null)?.name) ?? '' });
  }
  // 入れた分と候補は、別の1通にする（人＋入れ方ごと）
  const byUser = new Map<string, string[]>();
  for (const c of claimed) {
    const key = `${c.user_id as string}|${modeOf(c.mode)}`;
    byUser.set(key, [...(byUser.get(key) ?? []), c.event_id as string]);
  }

  type Notice = { user_id: string; kind: string; title: string; body: string; path: string; event_id: string | null };
  const logs: Notice[] = [];
  const texts = new Map<string, { title: string; body: string; data: Record<string, string> }>();
  for (const [key, ids] of byUser) {
    const [uid, mode] = key.split('|') as [string, AutoAddMode];
    const suggest = mode === 'suggest';
    // 知らせる前に本人が ♡ を外した予定（夜のあいだに外した、など）は知らせない。消えた予定も知らせない。
    // 候補は逆に、知らせる前に本人がもう ♡ した予定を知らせない
    const still = new Set<string>();
    let readable = true;
    for (let i = 0; i < ids.length && readable; i += IN_CHUNK) {
      const { data: likes, error: likeError } = await db.from('likes').select('event_id').eq('user_id', uid).in('event_id', ids.slice(i, i + IN_CHUNK));
      if (likeError) readable = false;
      for (const l of likes ?? []) still.add(l.event_id as string);
    }
    if (!readable) continue;
    const list = ids.filter((id) => still.has(id) !== suggest && events.has(id)).map((id) => ({ id, ...events.get(id)! }));
    if (!list.length) continue;
    // お知らせ履歴は1件ずつ（_alerts.ts と同じ。通知欄では1通でも、見返すときは予定ごとに辿りたい）
    for (const e of list) {
      logs.push({ user_id: uid, kind: 'auto_add', title: `${e.workName ? `【${e.workName}】` : ''}${suggest ? '新しい候補' : 'カレンダーに入れました'}`, body: `「${e.title}」`, path: `/item/${e.id}`, event_id: e.id });
    }
    if (list.length === 1) {
      const one = logs[logs.length - 1];
      texts.set(key, { title: one.title, body: one.body, data: { eventId: list[0].id } });
    } else {
      const works = [...new Set(list.map((e) => e.workName).filter(Boolean))];
      // 押すとお知らせの一覧（予定が1件ずつ並んでいる。古いアプリにもあるページ）
      texts.set(key, { title: suggest ? `新しい候補が${list.length}件` : `${list.length}件をカレンダーに入れました`, body: works.slice(0, 3).join(' / ') || `「${list[0].title}」`, data: { path: '/notices' } });
    }
  }
  if (!texts.size) return { users: 0, sent: 0, failed: 0 };

  // 種類 auto_add を足す SQL がまだの環境では1行も書けないので、そのときだけ新着（new_events）として残す
  const write = (rows: Notice[]) => writeSkippingBad<Notice, { id: string }>('notifications', rows, (r) => db.from('notifications').insert(r).select('id'));
  const first = await write(logs);
  if (first.failed === logs.length) await write(logs.map((l) => ({ ...l, kind: 'new_events' })));

  const users = [...new Set([...texts.keys()].map((k) => k.split('|')[0]))];
  if (!fcmConfigured()) return { users: users.length, sent: 0, failed: 0 };
  const messages: PushMessage[] = [];
  for (let i = 0; i < users.length; i += IN_CHUNK) {
    const { data: tokenRows } = await db.from('push_tokens').select('user_id, token').in('user_id', users.slice(i, i + IN_CHUNK));
    for (const t of tokenRows ?? []) {
      for (const mode of ['add', 'suggest'] as const) {
        const text = texts.get(`${t.user_id as string}|${mode}`);
        if (text) messages.push({ token: t.token as string, ...text });
      }
    }
  }
  if (!messages.length) return { users: users.length, sent: 0, failed: 0 };
  const { sent, failed, deadTokens } = await sendPushes(messages);
  if (deadTokens.length) await db.from('push_tokens').delete().in('token', deadTokens);
  await logPushRun(db, { kind: 'auto_add', users: users.length, sent, failed, dead: deadTokens.length });
  return { users: users.length, sent, failed };
}
