// おまかせ登録（プレミアム・2026-12-16 柴野）。先に決めた条件に合う新しい予定を、その人の ♡（＝カレンダー）に自動で入れる。
// アンケートで「条件を決めて自動で入れてほしい」が35%。フォローが増えるほど1件ずつ ♡ を押すのが面倒になるので、そこを課金で解決してもらう。
// 条件は auto_add_rules（本人が /auto-add で作る）、入れた記録は auto_add_log（sql/2026-12-16-auto-add-rules.sql）。
// 表がまだ無い環境（SQL 未適用）では空振りするだけ。
//
// 入れる予定（**全部に当たるものだけ**。迷ったら入れない側に倒す）:
//   - 前の回より後に公開された予定（pool = 0）。確認中（pool -1 / -2）は見ない。確認中から公開に変わったものは拾う
//   - 条件を作った（直した・オンにし直した）時刻より後に投稿された予定。さかのぼっては入れない
//   - これからの予定（日付がどれも過ぎた在庫品などは入れない）
// 入れる相手（**サーバーの値だけで決める**。画面から送られた値は信じない）:
//   - プレミアムが今有効な人（_alerts.ts の activePremiumUsers）。期限が切れた人の条件は残るが、効かない
//   - その作品を今フォローしていて、非表示（hidden_work_ids）にもミュート（muted_work_ids）にもしていない人
//   - 自分が投稿した予定・ブロックした人の予定・もう ♡ している予定は入れない
//   - 前におまかせで入れた予定は、本人が ♡ を外していても二度と入れない（auto_add_log の主キー）
//
// 知らせ方: 入れた分を1人1通にまとめて「おまかせで3件入れました」（notifyAutoAdded）。
//   ボットは GitHub Actions で回っていてプッシュの鍵を持たないので、送るのは5分おきの api/notify-preorder-starts.ts から。
//   締切や受付開始の通知は、♡ が付いたので今までの仕組み（_alerts.ts の pushAlerts）でそのまま届く。
import type { SupabaseClient } from '@supabase/supabase-js';
import { activePremiumUsers, selectAll, writeSkippingBad, logPushRun } from './_alerts.js';
import { sendPushes, fcmConfigured, type PushMessage } from './_fcm.js';
import { matchesRule, ruleFromRow, eventFromRow, AUTO_ADD_MAX_RULES, type AutoAddRule, type AutoAddEvent } from './_autoaddMatch.js';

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
const EVENT_COLS = 'id, title, work_id, author_id, pool, category, type, event_date, end_date, date_label, is_order_made, preorder_start_date, preorder_end_date, prefecture, created_at';

function jstToday(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function asIdSet(v: unknown): Set<string> {
  return new Set(Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : []);
}

export type RuleEntry = { id: string; userId: string; updatedAt: string; rule: AutoAddRule };
export type EventEntry = {
  id: string; authorId: string | null; pool: number;
  /** この時刻より後に、みんなに見えるようになった。新しく投稿された予定は投稿の時刻。確認中から公開に変わった予定は
   *  投稿の時刻が古いままなので、前の回の時刻（そのときはまだ確認中だった）を入れる */
  since: string;
  event: AutoAddEvent;
};
/** その人について、サーバーで確かめたこと。**ここに居ない人には何も入れない** */
export type UserFacts = { premium: boolean; follows: Set<string>; hidden: Set<string>; muted: Set<string>; blocked: Set<string> };
export type Planned = { userId: string; eventId: string; ruleId: string };

/** だれに・どの予定を入れるかを決める。DB を触らない（scratchpad のスクリプトで確かめられるように分けてある）。
 *  もう ♡ しているか・前に入れたかは、このあと DB で確かめる（applyPlanned） */
export function planAutoAdds(events: EventEntry[], rules: RuleEntry[], facts: Map<string, UserFacts>, today: string): Planned[] {
  const out: Planned[] = [];
  const seen = new Set<string>();
  const perUser = new Map<string, number>();
  for (const r of rules) {
    const f = facts.get(r.userId);
    if (!f || !f.premium) continue;
    // 1人の条件は AUTO_ADD_MAX_RULES まで（画面でも止めているが、直接書かれても増やさない）
    const n = (perUser.get(r.userId) ?? 0) + 1;
    perUser.set(r.userId, n);
    if (n > AUTO_ADD_MAX_RULES) continue;
    const ruleAt = Date.parse(r.updatedAt);
    for (const e of events) {
      const wid = e.event.workId;
      if (e.pool !== 0 || !wid) continue;
      if (e.authorId && e.authorId === r.userId) continue;
      if (!f.follows.has(wid) || f.hidden.has(wid) || f.muted.has(wid)) continue;
      if (e.authorId && f.blocked.has(e.authorId)) continue;
      // 条件を作る（直す・オンにし直す）前から見えていた予定は入れない。時刻が読めないときも入れない
      if (!(Date.parse(e.since) >= ruleAt)) continue;
      if (!matchesRule(r.rule, e.event, today)) continue;
      const key = `${r.userId}|${e.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ userId: r.userId, eventId: e.id, ruleId: r.id });
    }
  }
  return out;
}

function toEntry(r: Record<string, unknown>, since?: string): EventEntry {
  return {
    id: r.id as string, authorId: (r.author_id as string | null) ?? null, pool: r.pool as number,
    since: since ?? (r.created_at as string), event: eventFromRow(r),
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

/** 決めた分を入れる。もう ♡ している予定は飛ばし、記録（auto_add_log）に**書けた行だけ** ♡ を入れる。
 *  記録が先なので、二度回っても・本人が ♡ を外したあとでも、同じ予定は入らない */
async function applyPlanned(db: Db, planned: Planned[], deadline: number): Promise<{ added: number; done: boolean }> {
  const byUser = new Map<string, Planned[]>();
  for (const p of planned) byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p]);
  let added = 0;
  const touched = new Set<string>();
  let done = true;
  for (const [uid, list] of byUser) {
    if (Date.now() > deadline) { done = false; break; }
    const liked = new Set<string>();
    for (let i = 0; i < list.length; i += IN_CHUNK) {
      const { data, error } = await db.from('likes').select('event_id').eq('user_id', uid).in('event_id', list.slice(i, i + IN_CHUNK).map((p) => p.eventId));
      if (error) throw new Error(`likes: ${error.message}`);
      for (const l of data ?? []) liked.add(l.event_id as string);
    }
    const rows = list.filter((p) => !liked.has(p.eventId)).map((p) => ({ user_id: uid, event_id: p.eventId, rule_id: p.ruleId }));
    if (!rows.length) continue;
    // 入った行だけが返る（前に入れた予定は主キーに当たって返らない）
    const { data: logged, error: logError } = await db.from('auto_add_log')
      .upsert(rows, { onConflict: 'user_id,event_id', ignoreDuplicates: true }).select('event_id');
    if (logError) throw new Error(`auto_add_log: ${logError.message}`);
    for (const l of logged ?? []) {
      const { error } = await db.from('likes').insert({ event_id: l.event_id, user_id: uid });
      if (error) { console.error('[auto-add] ♡ を入れられなかった:', uid, l.event_id, error.message); continue; }
      touched.add(l.event_id as string);
      added++;
    }
  }
  // 保存してある件数（events.like_count）を合わせる（_submissions.ts の likeFor と同じ）
  for (const id of touched) await db.rpc('sync_like_count', { p_event_id: id });
  return { added, done };
}

type State = { after?: string | null; afterId?: string | null; pending?: string[]; at?: string };

/** ボットの1回ぶん（api/_bot.ts から10分おき）。どこまで見たかは bot_state（key='auto_add'）に持つ */
export async function autoAdd(db: Db, budgetMs: number): Promise<Record<string, unknown>> {
  const started = Date.now();
  const { data: ruleRows, error: ruleError } = await db.from('auto_add_rules')
    .select('id, user_id, work_id, kind, categories, keywords, preorder_only, prefectures, updated_at')
    .eq('enabled', true).order('created_at', { ascending: true }).limit(1000);
  // 表がまだ無い（SQL 未適用）・読めない → 何もしない。どこまで見たかも進めない
  if (ruleError) return { skipped: ruleError.message };
  // 条件を持つ人が居なければ、予定も読まない
  if (!ruleRows?.length) return { rules: 0 };
  const rules: RuleEntry[] = ruleRows.map((r) => ({
    id: r.id as string, userId: r.user_id as string, updatedAt: r.updated_at as string, rule: ruleFromRow(r as Record<string, unknown>),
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
  if (entries.size) {
    const facts = await loadFacts(db, [...new Set(rules.map((r) => r.userId))]);
    planned = planAutoAdds([...entries.values()], rules, facts, jstToday());
    if (planned.length) ({ added, done } = await applyPlanned(db, planned, started + budgetMs));
  }
  // 時間切れで入れ残したら、どこまで見たかを進めない（次の回に同じ予定をもう一度見る。入れた分は記録があるので二重にならない）
  if (!done) return { rules: rules.length, checked: entries.size, matched: planned.length, added, unfinished: true };

  const next: State = {
    after: last ? (last.created_at as string) : after,
    afterId: last ? (last.id as string) : afterId,
    pending: pendingNow,
    at: new Date(started).toISOString(),
  };
  await db.from('bot_state').upsert({ key: 'auto_add', value: next, updated_at: new Date().toISOString() });
  return { rules: rules.length, checked: entries.size, matched: planned.length, added };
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
  const { data: claimed, error } = await db.from('auto_add_log')
    .update({ notified_at: now.toISOString() })
    .is('notified_at', null).gte('added_at', new Date(now.getTime() - LOOKBACK_MS).toISOString())
    .select('user_id, event_id');
  // 表がまだ無い（SQL 未適用）→ 何もしない
  if (error) return { skipped: error.message };
  if (!claimed?.length) return { users: 0, sent: 0, failed: 0 };

  const eventIds = [...new Set(claimed.map((c) => c.event_id as string))];
  const events = new Map<string, { title: string; workName: string }>();
  for (let i = 0; i < eventIds.length; i += IN_CHUNK) {
    const { data } = await db.from('events').select('id, title, works(name)').eq('pool', 0).in('id', eventIds.slice(i, i + IN_CHUNK));
    for (const e of data ?? []) events.set(e.id as string, { title: String(e.title ?? ''), workName: ((e.works as { name?: string } | null)?.name) ?? '' });
  }
  const byUser = new Map<string, string[]>();
  for (const c of claimed) byUser.set(c.user_id as string, [...(byUser.get(c.user_id as string) ?? []), c.event_id as string]);

  type Notice = { user_id: string; kind: string; title: string; body: string; path: string; event_id: string | null };
  const logs: Notice[] = [];
  const texts = new Map<string, { title: string; body: string; data: Record<string, string> }>();
  for (const [uid, ids] of byUser) {
    // 知らせる前に本人が ♡ を外した予定（夜のあいだに外した、など）は知らせない。消えた予定も知らせない
    const still = new Set<string>();
    let readable = true;
    for (let i = 0; i < ids.length && readable; i += IN_CHUNK) {
      const { data: likes, error: likeError } = await db.from('likes').select('event_id').eq('user_id', uid).in('event_id', ids.slice(i, i + IN_CHUNK));
      if (likeError) readable = false;
      for (const l of likes ?? []) still.add(l.event_id as string);
    }
    if (!readable) continue;
    const list = ids.filter((id) => still.has(id) && events.has(id)).map((id) => ({ id, ...events.get(id)! }));
    if (!list.length) continue;
    // お知らせ履歴は1件ずつ（_alerts.ts と同じ。通知欄では1通でも、見返すときは予定ごとに辿りたい）
    for (const e of list) {
      logs.push({ user_id: uid, kind: 'auto_add', title: `${e.workName ? `【${e.workName}】` : ''}おまかせで入れました`, body: `「${e.title}」`, path: `/item/${e.id}`, event_id: e.id });
    }
    if (list.length === 1) {
      const one = logs[logs.length - 1];
      texts.set(uid, { title: one.title, body: one.body, data: { eventId: list[0].id } });
    } else {
      const works = [...new Set(list.map((e) => e.workName).filter(Boolean))];
      // 押すとお知らせの一覧（入った予定が1件ずつ並んでいる。古いアプリにもあるページ）
      texts.set(uid, { title: `おまかせで${list.length}件入れました`, body: works.slice(0, 3).join(' / ') || 'アプリで確認できます', data: { path: '/notices' } });
    }
  }
  if (!texts.size) return { users: 0, sent: 0, failed: 0 };

  // 種類 auto_add を足す SQL がまだの環境では1行も書けないので、そのときだけ新着（new_events）として残す
  const write = (rows: Notice[]) => writeSkippingBad<Notice, { id: string }>('notifications', rows, (r) => db.from('notifications').insert(r).select('id'));
  const first = await write(logs);
  if (first.failed === logs.length) await write(logs.map((l) => ({ ...l, kind: 'new_events' })));

  if (!fcmConfigured()) return { users: texts.size, sent: 0, failed: 0 };
  const users = [...texts.keys()];
  const messages: PushMessage[] = [];
  for (let i = 0; i < users.length; i += IN_CHUNK) {
    const { data: tokenRows } = await db.from('push_tokens').select('user_id, token').in('user_id', users.slice(i, i + IN_CHUNK));
    for (const t of tokenRows ?? []) {
      const text = texts.get(t.user_id as string);
      if (text) messages.push({ token: t.token as string, ...text });
    }
  }
  if (!messages.length) return { users: texts.size, sent: 0, failed: 0 };
  const { sent, failed, deadTokens } = await sendPushes(messages);
  if (deadTokens.length) await db.from('push_tokens').delete().in('token', deadTokens);
  await logPushRun(db, { kind: 'auto_add', users: texts.size, sent, failed, dead: deadTokens.length });
  return { users: texts.size, sent, failed };
}
