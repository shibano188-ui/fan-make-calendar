import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { sendPushes, fcmConfigured, type PushMessage } from './_fcm.js';
import { activePremiumUsers, logNotifications, logPushRun, selectAll, writeSkippingBad } from './_alerts.js';
import { rateLimited } from './_ratelimit.js';
import { digestMessage, loadDeadlines, type DeadlineItem } from './_deadlines.js';

// フォロー作品の新着まとめ。
//
// 2026-10-04 に見直し（仕様 → Obsidian: Decisions/2026-10-04-fanhive-home-story-premium.md）:
//   無料 … 毎朝9時に1通（2026-08-04 は課金限定にしていたが、ホームのストーリーが無料になったので、
//          通知は毎朝ストーリーを開くきっかけとして全員に送る）
//   課金 … 届き方を選べる（全体: user_app_state.new_events_notify／作品ごと: new_events_notify_works・2026-10-05）
//          instant … 30分ごとにまとめて ／ thrice … 9・13・19時 ／ daily（既定）… 9時
//   呼び出し: Supabase の pg_cron。slot なし＝9時の回（全員）、?slot=thrice＝13・19時、?slot=instant＝30分ごと
//
// 他の通知と性格が違う:
//   値下げ・受付開始 … 自分が**いいねしたもの**を見張る。取りこぼすと損なので即時
//   新着まとめ       … **まだ知らないもの**を見つける。1件ずつ即時に来るとうるさいのでまとめる
// 無料でも、いいねした予定のローカル通知（◯日前・当日の朝）は今までどおり届く。
//
// 送らない相手:
//   - 自分が投稿した予定しか無い人（自分の投稿を自分に知らせない）
//   - その作品を非表示(hidden_work_ids)またはミュート(muted_work_ids)にしている人
//   - まとめを止めた人(new_events_digest_off)
//   - プッシュ宛先が無い人
// 重ならないように: 人 × 届き方ごとの「どこまで知らせたか」（new_event_notify_cursor）より後の予定だけを送る。
//   9時の回は、加えて user_alert_digests（user_id + 日付の主キー）で1日1通を保証する。
//   カーソルの表がまだ無い環境（SQL 未適用）では、9時の回だけを今までどおり24時間ぶんで送る。
// 再入荷（events.restocked_at・ボットがちいかわマーケットの再入荷の一覧から入れる。2026-12-02）も、再入荷した時刻を
//   新着の時刻として同じまとめに入れる。文言は「再入荷が◯件」と分ける。列が無い DB では再入荷を数えないだけ
// 締切（2026-12-16 柴野。無料の人にも）: 9時の回だけ、フォロー中の作品で今日・明日が予約締切の予定も同じ1通に入れる
//   （新着が無い日も、締切があれば送る）。前は ♡ してベルを押さないと締切が届かず、知らないまま過ぎていた。
//   ♡ した予定の通知（端末の当日朝・プレミアムの1時間前）で別に届く予定は入れない＝朝に同じ話が2通来ないように

/** さかのぼる上限。毎朝1回の実行に合わせて24時間（カーソルがもっと古くても、これより前は送らない） */
const WINDOW_MS = 24 * 60 * 60 * 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;
type Slot = 'daily' | 'thrice' | 'instant';
type Mode = 'instant' | 'thrice' | 'daily';

/** この回で送る届き方。9時の回は「1日1回」と「1日3回」の9時ぶん、13・19時は「1日3回」、30分ごとは「すぐ」 */
const SLOT_MODES: Record<Slot, Mode[]> = { daily: ['daily', 'thrice'], thrice: ['thrice'], instant: ['instant'] };
const isMode = (m: unknown): m is Mode => m === 'instant' || m === 'thrice' || m === 'daily';

function jstDate(offsetDays = 0): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
}

function asIdSet(v: unknown): Set<string> {
  return new Set(Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : []);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // 通知の設定の「テスト通知を送る」（?test=1・ログインの合言葉で本人を確かめ、本人の端末だけに送る）。関数を増やせないので相乗りする
  if (req.query.test === '1') return sendTestPush(req, res);
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization ?? '';
  if (!secret || auth !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });

  const supabaseUrl = process.env.VITE_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (!supabaseUrl || !serviceKey) return res.status(500).json({ error: 'Server config error' });
  const db = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const slot: Slot = req.query.slot === 'thrice' ? 'thrice' : req.query.slot === 'instant' ? 'instant' : 'daily';
  const now = new Date().toISOString();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { data: fresh, error } = await db
    .from('events')
    .select('id, title, work_id, author_id, created_at, works(name)')
    .eq('pool', 0)
    .gte('created_at', since);
  if (error) return res.status(500).json({ error: error.message });
  // 再入荷した予定（列が無ければ error になるので空にする）
  const { data: restockedRows } = await db
    .from('events')
    .select('id, work_id, author_id, restocked_at, works(name)')
    .eq('pool', 0)
    .gte('restocked_at', since);
  const restockIds = new Set<string>();
  const freshIds = new Set((fresh ?? []).map((e) => e.id as string));
  type Row = { id: string; title?: string | null; work_id: string | null; author_id: string | null; created_at: string; works: unknown };
  const newEvents: Row[] = [
    ...((fresh ?? []) as unknown as Row[]),
    // 再入荷は再入荷した時刻で数える。投稿もこの間なら投稿として数える（二重に数えない）。ボットの予定なので「自分の投稿」には当たらない
    ...((restockedRows ?? []) as Record<string, unknown>[]).filter((e) => !freshIds.has(e.id as string))
      .map((e) => { restockIds.add(e.id as string); return { ...(e as unknown as Row), created_at: e.restocked_at as string }; }),
  ].filter((e) => e.work_id);
  const done = (extra: Record<string, unknown> = {}) => res.status(200).json({ slot, newEvents: newEvents.length, sent: 0, failed: 0, ...extra });
  if (!fcmConfigured()) return done();
  // 今日・明日が予約締切の予定（9時の回だけ）。読めなくても新着のまとめは送る
  const deadlinesByWork = new Map<string, DeadlineItem[]>();
  if (slot === 'daily') {
    try {
      const nowHm = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(11, 16);
      for (const d of await loadDeadlines(db, jstDate(), jstDate(1), nowHm)) {
        const list = deadlinesByWork.get(d.workId);
        if (list) list.push(d); else deadlinesByWork.set(d.workId, [d]);
      }
    } catch (e) { console.error('[new-events] 締切を読めなかった:', e); }
  }
  if (!newEvents.length && !deadlinesByWork.size) return done();

  const workNames = new Map<string, string>();
  const byWork = new Map<string, { id: string; title: string; authorId: string | null; createdAt: string; restock: boolean }[]>();
  for (const e of newEvents) {
    const wid = e.work_id as string;
    workNames.set(wid, ((e.works as { name?: string } | null)?.name) ?? '');
    const list = byWork.get(wid) ?? [];
    list.push({ id: e.id as string, title: e.title ?? '', authorId: (e.author_id as string | null) ?? null, createdAt: e.created_at as string, restock: restockIds.has(e.id as string) });
    byWork.set(wid, list);
  }

  // 人気作品はフォロワーが1000人を超える（ハイキュー!!は1035人）。上限で切れないように全部取る
  const workIds = [...new Set([...byWork.keys(), ...deadlinesByWork.keys()])];
  const follows = await selectAll<{ user_id: string; work_id: string }>(
    () => db.from('participations').select('user_id, work_id').in('work_id', workIds).order('user_id').order('work_id'),
  );
  if (!follows.length) return done();

  const followers = [...new Set(follows.map((f) => f.user_id as string))];
  const premium = await activePremiumUsers(db, followers);
  // 9時以外の回は課金の人だけ
  const candidates = slot === 'daily' ? followers : followers.filter((u) => premium.has(u));
  if (!candidates.length) return done();

  // 届き方（全体の new_events_notify・作品ごとの new_events_notify_works）。列が無い環境では古い列だけで読み直す（全員「1日1回」扱い）
  type StateRow = { user_id: string; hidden_work_ids: unknown; muted_work_ids: unknown; new_events_digest_off: boolean | null; new_events_notify?: string | null; new_events_notify_works?: unknown };
  const readStates = async (cols: string) => {
    const rows: StateRow[] = [];
    for (let i = 0; i < candidates.length; i += 500) {
      const { data, error: e } = await db.from('user_app_state').select(cols).in('user_id', candidates.slice(i, i + 500));
      if (e) return null;
      rows.push(...((data ?? []) as unknown as StateRow[]));
    }
    return rows;
  };
  const states = (await readStates('user_id, hidden_work_ids, muted_work_ids, new_events_digest_off, new_events_notify, new_events_notify_works'))
    ?? (await readStates('user_id, hidden_work_ids, muted_work_ids, new_events_digest_off, new_events_notify'))
    ?? (await readStates('user_id, hidden_work_ids, muted_work_ids, new_events_digest_off'))
    ?? [];
  const hidden = new Map<string, Set<string>>();
  const muted = new Map<string, Set<string>>();
  const off = new Set<string>();
  const mode = new Map<string, Mode>();
  const workModes = new Map<string, Record<string, unknown>>();
  for (const s of states) {
    const uid = s.user_id;
    hidden.set(uid, asIdSet(s.hidden_work_ids));
    muted.set(uid, asIdSet(s.muted_work_ids));
    if (s.new_events_digest_off === true) off.add(uid);
    if (isMode(s.new_events_notify)) mode.set(uid, s.new_events_notify);
    if (s.new_events_notify_works && typeof s.new_events_notify_works === 'object') workModes.set(uid, s.new_events_notify_works as Record<string, unknown>);
  }
  // 作品ごとの届き方（2026-10-05）。無料の人は選べない（1日1回）。課金をやめた人が前に選んだ値も、ここで1日1回に戻る。
  // 作品で選んでいなければ全体の設定。「通知しない」は作品ごとのミュート（muted_work_ids）で表すので、ここには来ない
  // プレミアムで選んでいない人は「すぐ」（2026-12-19 柴野。ストアで「新着をすぐ」と言っているのに既定が毎朝9時だった）
  const modeOf = (uid: string, wid: string): Mode => {
    if (!premium.has(uid)) return 'daily';
    const w = workModes.get(uid)?.[wid];
    return isMode(w) ? w : (mode.get(uid) ?? 'instant');
  };
  // その届き方で初めて送る人は、ほかの届き方で知らせた所から数える（既定が「すぐ」に変わった最初の回に、
  // 朝9時に知らせた新着をもう一度送らないため）
  const firstAfter = (uid: string): string => {
    let best = since;
    for (const m of ['daily', 'thrice', 'instant'] as Mode[]) {
      const c = cursor.get(`${uid}|${m}`);
      if (c && c > best) best = c;
    }
    return best;
  };
  const slotModes = new Set(SLOT_MODES[slot]);
  const userIds = candidates.filter((u) => !off.has(u));
  if (!userIds.length) return done();

  // どこまで知らせたか（人 × 届き方）。作品ごとに届き方が違うと、1つの時刻では「すぐ」で進めた分だけ
  // 「1日1回」の作品の新着が抜け落ちるので、届き方ごとに持つ。
  // 表（または mode の列）が無ければ、9時の回だけ今までどおり（24時間ぶん）で送り、他の回は送らない
  const cursor = new Map<string, string>();
  let hasCursor = true;
  for (let i = 0; i < userIds.length; i += 500) {
    const { data, error: e } = await db.from('new_event_notify_cursor').select('user_id, mode, notified_until').in('user_id', userIds.slice(i, i + 500));
    if (e) { hasCursor = false; break; }
    for (const r of data ?? []) cursor.set(`${r.user_id}|${r.mode}`, r.notified_until as string);
  }
  if (!hasCursor && slot !== 'daily') return done({ skipped: 'cursor table missing' });

  // おまかせ登録（2026-12-16・_autoadd.ts）で入った予定は「おまかせで◯件入れました」で知らせてあるので、新着には数えない。
  // 再入荷は別の知らせなので、おまかせで入った予定でも数える。表が無い・読めないときは、今までどおり数える
  const autoAdded = new Set<string>();
  try {
    const ids = newEvents.map((e) => e.id);
    for (let i = 0; i < ids.length; i += 100) {
      const rows = await selectAll<{ user_id: string; event_id: string }>(
        () => db.from('auto_add_log').select('user_id, event_id').in('event_id', ids.slice(i, i + 100)).order('user_id').order('event_id'));
      for (const r of rows) autoAdded.add(`${r.user_id}|${r.event_id}`);
    }
  } catch { autoAdded.clear(); }
  // おまかせ登録が入れるのは、予定ができた次のボットの回（10分おき）。その前に新着の回が来ると、「新しい予定が1件」の
  // 数分後に「おまかせで入れました」が届いて二重になる（2026-12-17）。有効な条件を持つプレミアムの人にだけ、
  // できて15分以内の予定（再入荷も）をこの回では数えず、どこまで知らせたかも15分前までしか進めない＝次の回で数える
  // （そのときにはおまかせで入った分が上の autoAdded で外れる）。
  // 「1日1回」の届き方には使わない: 次の回が24時間後で、さかのぼる上限（WINDOW_MS）から15分ぶんがはみ出して数え落とすため。
  // 条件を持たない人・無料の人は今までどおり。表が無い・読めないときも今までどおり
  const HOLD_MS = 15 * 60 * 1000;
  const holdAt = new Date(Date.parse(now) - HOLD_MS).toISOString();
  const holdUsers = new Set<string>();
  try {
    const owners = await selectAll<{ user_id: string }>(
      () => db.from('auto_add_rules').select('id, user_id').eq('enabled', true).order('id'));
    for (const o of owners) if (premium.has(o.user_id)) holdUsers.add(o.user_id);
  } catch { holdUsers.clear(); }
  const held = (uid: string, m: Mode) => m !== 'daily' && holdUsers.has(uid);

  // ユーザーごとに「知らせる新着」を数える（自分の投稿・この届き方で前に知らせた分は数えない）
  const targetSet = new Set(userIds);
  type Agg = { count: number; restocks: number; works: Map<string, string>; modes: Set<Mode>; deadlines: DeadlineItem[]; newItem: { id: string; title: string } | null };
  const perUser = new Map<string, Agg>();
  const aggOf = (uid: string): Agg => {
    let a = perUser.get(uid);
    if (!a) { a = { count: 0, restocks: 0, works: new Map(), modes: new Set(), deadlines: [], newItem: null }; perUser.set(uid, a); }
    return a;
  };
  for (const f of follows) {
    const uid = f.user_id as string;
    const wid = f.work_id as string;
    // 宛先が無くても数える（プッシュは届かなくても、お知らせ履歴には残す）
    if (!targetSet.has(uid)) continue;
    if (hidden.get(uid)?.has(wid) || muted.get(uid)?.has(wid)) continue;
    const m = modeOf(uid, wid);
    if (!slotModes.has(m)) continue;
    const after = cursor.get(`${uid}|${m}`) ?? firstAfter(uid);
    const wait = held(uid, m);
    const items = (byWork.get(wid) ?? []).filter((e) => e.authorId !== uid && e.createdAt > after && (!wait || e.createdAt <= holdAt) && (e.restock || !autoAdded.has(`${uid}|${e.id}`)));
    if (!items.length) continue;
    const cur = aggOf(uid);
    cur.restocks += items.filter((e) => e.restock).length;
    const added = items.filter((e) => !e.restock);
    cur.count += added.length;
    if (slot === 'daily' && added.length) cur.newItem = { id: added[0].id, title: added[0].title };
    cur.works.set(wid, workNames.get(wid) || '');
    cur.modes.add(m);
  }
  // 締切。新着の届き方（すぐ・1日3回）に関わらず、朝のまとめに入れる。作品を止めている・まとめを止めている人には入れない
  if (deadlinesByWork.size) {
    const skip = await alreadyReminded(db, userIds, premium, [...deadlinesByWork.values()].flat().map((d) => d.id));
    // 除く予定を読めなかったときは、二重に届くより締切を入れないほうを選ぶ
    if (skip) {
      for (const f of follows) {
        if (!targetSet.has(f.user_id) || hidden.get(f.user_id)?.has(f.work_id) || muted.get(f.user_id)?.has(f.work_id)) continue;
        const items = (deadlinesByWork.get(f.work_id) ?? []).filter((d) => !skip.get(f.user_id)?.has(d.id));
        if (items.length) aggOf(f.user_id).deadlines.push(...items);
      }
      // 今日 → 明日の順
      for (const a of perUser.values()) a.deadlines.sort((x, y) => Number(x.day === 'tomorrow') - Number(y.day === 'tomorrow'));
    }
  }
  if (!perUser.size) return done();

  const tokensByUser = new Map<string, string[]>();
  const sendTo = [...perUser.keys()];
  for (let i = 0; i < sendTo.length; i += 500) {
    const { data: tokenRows } = await db.from('push_tokens').select('user_id, token').in('user_id', sendTo.slice(i, i + 500));
    for (const t of tokenRows ?? []) {
      const list = tokensByUser.get(t.user_id as string) ?? [];
      list.push(t.token as string);
      tokensByUser.set(t.user_id as string, list);
    }
  }

  // 9時の回は、その日の分を記録できた人にだけ送る（**入った行だけ**が返るので、二度回っても二重に送らない）。
  // 記録できない人（消えたアカウントなど）はその人だけ飛ばす。前は1人の失敗で全員分が「送り済み」扱いになっていた
  let targets = new Set(perUser.keys());
  let skippedUsers = 0;
  if (slot === 'daily') {
    const { written, failed } = await writeSkippingBad<{ user_id: string; digest_date: string }, { user_id: string }>(
      'new-events digest',
      [...perUser.keys()].map((user_id) => ({ user_id, digest_date: jstDate() })),
      (rows) => db.from('user_alert_digests').upsert(rows, { onConflict: 'user_id,digest_date', ignoreDuplicates: true }).select('user_id'),
    );
    targets = new Set(written.map((r) => r.user_id));
    skippedUsers = failed;
    if (!targets.size) {
      // 全員書けなかったのは「送り済み」ではない。気づけるようにエラーで返す
      if (failed) return res.status(500).json({ slot, error: `user_alert_digests に書けなかった（${failed}人）` });
      return done({ skipped: 'already sent today' });
    }
  }
  // 送る前に進めておく（途中で落ちても、同じ分を次の回にもう一度送らない）。送った届き方の分だけ進める
  if (hasCursor) {
    const rows = [...targets].flatMap((user_id) => [...(perUser.get(user_id)?.modes ?? [])].map((m) => ({ user_id, mode: m, notified_until: held(user_id, m) ? holdAt : now })));
    await writeSkippingBad('new-events cursor', rows, (r) => db.from('new_event_notify_cursor').upsert(r, { onConflict: 'user_id,mode' }));
  }

  const messages: PushMessage[] = [];
  const logs: { user_id: string; kind: string; title: string; body: string; path: string; event_id: string | null }[] = [];
  for (const [uid, agg] of perUser) {
    if (!targets.has(uid)) continue;
    // 「新しい予定が3件・再入荷が2件」。片方だけならその片方。締切があれば先頭に。
    // 押すとホームのカードが開く（1作品ならその作品から、締切があれば今週のまとめから。?story= は Home.tsx が読む）。
    // 9時の回で新着か締切が1件だけなら、その予定を開く
    const { title, body, path } = digestMessage(agg);
    logs.push({ user_id: uid, kind: 'new_events', title, body, path, event_id: null });
    for (const token of tokensByUser.get(uid) ?? []) {
      messages.push({ token, title, body, data: { path } });
    }
  }
  await logNotifications(db, logs);

  const { sent, failed, deadTokens } = await sendPushes(messages);
  if (deadTokens.length) await db.from('push_tokens').delete().in('token', deadTokens);
  await logPushRun(db, { kind: `new_events:${slot}`, users: targets.size, sent, failed, dead: deadTokens.length });
  return res.status(200).json({ slot, newEvents: newEvents.length, users: targets.size, skippedUsers, sent, failed });
}

/** 締切のまとめに入れない予定（人ごと）。
 *   - ♡ した予定の締切が別に届く人: 無料はベルを押した予定（notify_event_ids）、プレミアムは ♡ した予定全部
 *     （ベルで止めた予定も ♡ に含まれるので、ここで外れる）
 *   - 探すで「興味なし」にした予定（dismissed_event_ids）
 *  読めなければ null */
async function alreadyReminded(db: Db, userIds: string[], premium: Set<string>, eventIds: string[]): Promise<Map<string, Set<string>> | null> {
  const out = new Map<string, Set<string>>();
  const add = (uid: string, id: string) => { const s = out.get(uid); if (s) s.add(id); else out.set(uid, new Set([id])); };
  try {
    for (let i = 0; i < userIds.length; i += 500) {
      const { data, error } = await db.from('user_app_state').select('user_id, notify_event_ids, dismissed_event_ids').in('user_id', userIds.slice(i, i + 500));
      if (error) throw new Error(error.message);
      for (const s of data ?? []) {
        for (const id of asIdSet(s.dismissed_event_ids)) add(s.user_id as string, id);
        if (!premium.has(s.user_id as string)) for (const id of asIdSet(s.notify_event_ids)) add(s.user_id as string, id);
      }
    }
    if (premium.size) {
      for (let i = 0; i < eventIds.length; i += 100) {
        const likes = await selectAll<{ user_id: string; event_id: string }>(
          () => db.from('likes').select('user_id, event_id').in('event_id', eventIds.slice(i, i + 100)).order('user_id').order('event_id'));
        for (const l of likes) if (premium.has(l.user_id)) add(l.user_id, l.event_id);
      }
    }
    return out;
  } catch (e) {
    console.error('[new-events] 締切の除外を読めなかった:', e);
    return null;
  }
}

/** テスト通知。本人の端末（push_tokens）に1通ずつ送り、何台に届けられたかを返す（2026-12-05）。
 *  「通知が来ない」ときに、サーバーから端末までがつながっているかを本人が確かめられるようにする。
 *  返す devices は宛先の数、sent は FCM が受け取った数。端末に出たかどうかはサーバーからは分からない */
async function sendTestPush(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (await rateLimited('testPush', req, res)) return;
  const supabaseUrl = process.env.VITE_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (!supabaseUrl || !serviceKey) return res.status(500).json({ error: 'Server config error' });
  const db = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const header = req.headers.authorization ?? '';
  const jwt = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const { data: { user } } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  if (!fcmConfigured()) return res.status(200).json({ devices: 0, sent: 0, failed: 0 });

  const { data: rows, error } = await db.from('push_tokens').select('token, platform').eq('user_id', user.id);
  if (error) return res.status(500).json({ error: error.message });
  const messages: PushMessage[] = (rows ?? []).map((r) => ({
    token: r.token as string,
    title: 'テスト通知',
    body: 'FanHive からの通知は、この端末に届きます',
    data: { path: '/notifications' },
  }));
  if (!messages.length) return res.status(200).json({ devices: 0, sent: 0, failed: 0 });
  const { sent, failed, deadTokens } = await sendPushes(messages);
  if (deadTokens.length) await db.from('push_tokens').delete().in('token', deadTokens);
  await logPushRun(db, { kind: 'test', users: 1, sent, failed, dead: deadTokens.length });
  return res.status(200).json({ devices: messages.length, sent, failed, dead: deadTokens.length });
}
