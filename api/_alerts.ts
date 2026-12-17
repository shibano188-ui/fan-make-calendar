import type { SupabaseClient } from '@supabase/supabase-js';
import { sendPushes, fcmConfigured, type PushMessage } from './_fcm.js';

// サーバー起点の通知をプッシュで届ける（プレミアムの「値下げ・再入荷アラート」「即時通知」）。
//
// 送る相手の決め方（この順で絞る。**サーバー側だけで完結させる**）:
//   1. その予定を**いいね**している人（＝自分のカレンダーに入れた人だけ。全員には送らない）
//   2. **プレミアムが有効**な人（どちらも有料機能）
//   3. その予定・作品の通知を**止めていない**（ベルで止めた muted_event_ids・作品ごとの「通知しない」muted_work_ids）
//   4. プッシュ宛先(push_tokens)を持っている人
//
// どの種類も「♡したら届く・止めたものだけ届かない」（2026-12-05 柴野。アプリの lib/constants の isNotifyActive と同じ）。
// 前は受付開始・予約締切だけ「ベルを押した予定（notify_event_ids）」に限っていた。11-07 から♡でベルが ON にならないので、
// ♡だけのプレミアムの人には1通も届いていなかった（11/21〜12/05 の21件で、届け先は0人）
//
// 1人に複数件たまったときは**1通にまとめる**（通知欄が同じ日に何通も並ぶと、次から開かれなくなる）。

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

export type AlertKind = 'price_drop' | 'restock' | 'preorder_start' | 'preorder_end';

export type Alert = {
  eventId: string;
  workId: string | null;
  title: string;
  workName: string;
  kind: AlertKind;
  oldPrice?: number | null;
  newPrice?: number | null;
  /** 予約締切のとき: 締切の時刻（'HH:MM'）。時刻の分かる締切だけ送る */
  endTime?: string | null;
};

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`;

/** 1件だけのときの文面。何が起きたのかを一目で分かるようにする。 */
function oneMessage(c: Alert): { title: string; body: string } {
  const tag = c.workName ? `【${c.workName}】` : '';
  if (c.kind === 'preorder_start') {
    return { title: `${tag}受付が始まりました`, body: `「${c.title}」の予約受付が始まりました` };
  }
  if (c.kind === 'preorder_end') {
    return { title: `${tag}まもなく予約締切（${c.endTime}まで）`, body: `「${c.title}」の予約は${c.endTime}までです` };
  }
  if (c.kind === 'restock') {
    return { title: `${tag}再入荷しました`, body: `「${c.title}」が買えるようになりました` };
  }
  const price = c.oldPrice && c.newPrice ? `${yen(c.oldPrice)} → ${yen(c.newPrice)}` : c.newPrice ? yen(c.newPrice) : '';
  return { title: `${tag}過去最安になりました`, body: price ? `「${c.title}」が ${price}` : `「${c.title}」が値下がりしました` };
}

/** まとめて送るときの文面。件数と「何の話か」だけを伝える。 */
function manyMessage(list: Alert[]): { title: string; body: string } {
  if (list.every((c) => c.kind === 'preorder_start')) {
    return { title: `受付が始まったものが${list.length}件あります`, body: 'いいねした予定の予約受付が始まりました' };
  }
  if (list.every((c) => c.kind === 'preorder_end')) {
    return { title: `予約締切が近いものが${list.length}件あります`, body: 'いいねした予定の予約締切が近づいています' };
  }
  if (list.every((c) => c.kind === 'price_drop')) {
    return { title: `値下がりが${list.length}件あります`, body: 'いいねしたグッズが過去最安になりました' };
  }
  return { title: `いいねした予定に動きが${list.length}件あります`, body: 'アプリで確認できます' };
}

/** プレミアムが今有効か（premium.ts の isPremiumActive と同じ判定をサーバー側に置いたもの）。
 *  'grace'（支払い猶予中）も有効に含める＝解約ではないため。 */
export function premiumActive(status: string | null, expiresAt: string | null): boolean {
  if (status !== 'active' && status !== 'grace') return false;
  if (!expiresAt) return true;
  const t = Date.parse(expiresAt);
  return Number.isNaN(t) ? true : t > Date.now();
}

/** `.in()` に渡すIDの1回あたりの件数。UUIDは1件37文字なので、1000件まとめるとURLが長すぎて
 *  PostgREST が 400 を返す（2026-09-16 実測）。エラーは data=null になるだけなので静かに0件扱いになる。 */
const IN_CHUNK = 100;
/** Supabase の1回の取得上限（既定1000行）。これを超える表は range で続きを取る。 */
const PAGE = 1000;

/** 条件に合う行を上限を超えても全部取る。`build` は毎回新しいクエリを組み立てること。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function selectAll<T>(build: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

/** 渡したユーザーのうち、今プレミアムが有効な人だけを返す。
 *  プッシュを出す経路が増えても判定が散らばらないよう、ここ1か所に置く。 */
export async function activePremiumUsers(db: Db, userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < userIds.length; i += IN_CHUNK) {
    const { data, error } = await db
      .from('user_private')
      .select('user_id, subscription_status, subscription_expires_at')
      .in('user_id', userIds.slice(i, i + IN_CHUNK));
    // 失敗を「会員0人」と区別できないと、通知が止まっても気づけない（実際に1か月気づかなかった）
    if (error) throw new Error(`user_private: ${error.message}`);
    for (const s of data ?? []) {
      if (premiumActive(s.subscription_status as string | null, s.subscription_expires_at as string | null)) out.add(s.user_id as string);
    }
  }
  return out;
}

function asIdSet(v: unknown): Set<string> {
  return new Set(Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : []);
}

/** まとめて書き、失敗したら1行ずつ書き直す。書けない行だけを飛ばして、ほかの人の分は書く。
 *  消えたアカウントの行が1つ混ざるだけで（auth.users への外部キー）文全体が失敗し、
 *  新着のまとめが 10/6〜10/11 の6日間だれにも届かなかった（2026-10-11）。
 *  `write` は渡した行を書いて、書けた行を返すこと（要らなければ select なしでよい）。 */
export async function writeSkippingBad<R, O = unknown>(
  label: string,
  rows: R[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  write: (rows: R[]) => PromiseLike<{ data: any; error: { message: string } | null }>,
): Promise<{ written: O[]; failed: number }> {
  if (!rows.length) return { written: [], failed: 0 };
  const all = await write(rows);
  if (!all.error) return { written: (all.data ?? []) as O[], failed: 0 };
  console.error(`[${label}] まとめて書けなかったので1行ずつ書き直す:`, all.error.message);
  const written: O[] = [];
  let failed = 0;
  for (let i = 0; i < rows.length; i += 20) {
    const results = await Promise.all(rows.slice(i, i + 20).map((r) => write([r])));
    for (const r of results) {
      if (r.error) failed++;
      else written.push(...((r.data ?? []) as O[]));
    }
  }
  if (failed) console.error(`[${label}] 書けなかった行: ${failed}/${rows.length}`);
  return { written, failed };
}

/** お知らせ履歴に残す。**プッシュが送れたかとは無関係に書く**
 *  （通知を切っている人・端末を持っていない人も、アプリで見返せるようにするため）。 */
export async function logNotifications(
  db: Db,
  rows: { user_id: string; kind: string; title: string; body: string; path: string; event_id: string | null }[],
): Promise<void> {
  // 履歴が書けなくても通知は送る（ここで止めると通知そのものが届かなくなる）。書けない人がいても、ほかの人の分は残す
  await writeSkippingBad('notifications', rows, (r) => db.from('notifications').insert(r));
}

/** 送る準備（読むだけ）。だれに何を送るかと宛先を決める。読み取りに失敗したら投げる（この時点では何も送っておらず、
 *  履歴も書いていない＝呼び出し元は「送る前の失敗」として次の回にやり直せる。_pricewatch.ts）。送る相手がいなければ null */
export interface PushPlan { alerts: Alert[]; perUser: Map<string, Alert[]>; tokensByUser: Map<string, string[]> }
export async function preparePush(db: Db, alerts: Alert[]): Promise<PushPlan | null> {
  if (!alerts.length) return null;

  const eventIds = [...new Set(alerts.map((c) => c.eventId))];
  // 人気の予定はいいねが1000件を超えるので、上限で切れないように全部取る
  const likes: { user_id: string; event_id: string }[] = [];
  for (let i = 0; i < eventIds.length; i += IN_CHUNK) {
    const ids = eventIds.slice(i, i + IN_CHUNK);
    likes.push(...await selectAll<{ user_id: string; event_id: string }>(
      () => db.from('likes').select('user_id, event_id').in('event_id', ids).order('user_id'),
    ));
  }
  if (!likes.length) return null;

  const userIds = [...new Set(likes.map((l) => l.user_id as string))];

  const premium = await activePremiumUsers(db, userIds);
  if (!premium.size) return null;

  const { data: states, error: stateError } = await db
    .from('user_app_state')
    .select('user_id, muted_event_ids, muted_work_ids')
    .in('user_id', [...premium]);
  // 読めないまま進むと「だれも止めていない」になり、止めた人にも送ってしまう
  if (stateError) throw new Error(`user_app_state: ${stateError.message}`);
  const mutedEvents = new Map<string, Set<string>>();
  const mutedWorks = new Map<string, Set<string>>();
  for (const s of states ?? []) {
    mutedEvents.set(s.user_id as string, asIdSet(s.muted_event_ids));
    mutedWorks.set(s.user_id as string, asIdSet(s.muted_work_ids));
  }

  // 宛先が無くても止めない。**履歴は残す**（通知を切っている人もアプリで見返せるように）
  // 読めなかったときは投げる（前は黙って宛先0になり、履歴だけ残って1通も届かなかった）
  const { data: tokenRows, error: tokenError } = await db.from('push_tokens').select('user_id, token').in('user_id', [...premium]);
  if (tokenError) throw new Error(`push_tokens: ${tokenError.message}`);
  const tokensByUser = new Map<string, string[]>();
  for (const t of tokenRows ?? []) {
    const list = tokensByUser.get(t.user_id as string) ?? [];
    list.push(t.token as string);
    tokensByUser.set(t.user_id as string, list);
  }

  /** この人にこの通知を送ってよいか（止めていなければ送る）。 */
  function wants(uid: string, c: Alert): boolean {
    if (mutedEvents.get(uid)?.has(c.eventId)) return false;
    if (c.workId && mutedWorks.get(uid)?.has(c.workId)) return false;
    return true;
  }

  const byEvent = new Map<string, Alert[]>();
  for (const c of alerts) {
    const list = byEvent.get(c.eventId) ?? [];
    list.push(c);
    byEvent.set(c.eventId, list);
  }
  const perUser = new Map<string, Alert[]>();
  for (const like of likes) {
    const uid = like.user_id as string;
    if (!premium.has(uid)) continue;
    for (const c of byEvent.get(like.event_id as string) ?? []) {
      if (!wants(uid, c)) continue;
      const list = perUser.get(uid) ?? [];
      list.push(c);
      perUser.set(uid, list);
    }
  }
  return perUser.size ? { alerts, perUser, tokensByUser } : null;
}

/** 送る（お知らせ履歴を書いてからプッシュ）。ここから先の失敗は「送り始めた後」なので、呼び出し元はやり直さない（二重に送らない）。
 *  collectRetry を付けると、一時的に送れなかったもの（宛先と文面）も返す。送り直すのは呼び出し元（_pricewatch.ts）。
 *  宛先のトークンが入るので、Cron の応答にそのまま出さないこと */
export async function deliverPush(db: Db, plan: PushPlan, opts: { collectRetry?: boolean } = {}): Promise<{ sent: number; failed: number; retry?: PushMessage[] }> {
  const { alerts, perUser, tokensByUser } = plan;
  // お知らせ履歴は**1件ずつ**残す（通知欄ではまとめて1通でも、見返すときは個別に辿りたい）
  await logNotifications(
    db,
    [...perUser].flatMap(([uid, list]) =>
      list.map((c) => {
        const text = oneMessage(c);
        return {
          user_id: uid, kind: c.kind, title: text.title, body: text.body,
          path: `/item/${c.eventId}`, event_id: c.eventId,
        };
      }),
    ),
  );

  if (!fcmConfigured()) return { sent: 0, failed: 0 };

  const messages: PushMessage[] = [];
  for (const [uid, list] of perUser) {
    const text = list.length === 1 ? oneMessage(list[0]) : manyMessage(list);
    // タップ先: 1件ならその商品、複数ならまとめのページ（値段の話でなければお知らせの一覧）
    const priceOnly = list.every((c) => c.kind === 'price_drop' || c.kind === 'restock');
    const data: Record<string, string> = list.length === 1 ? { eventId: list[0].eventId } : { path: priceOnly ? '/price-drops' : '/notices' };
    for (const token of tokensByUser.get(uid) ?? []) {
      messages.push({ token, title: text.title, body: text.body, data });
    }
  }
  if (!messages.length) return { sent: 0, failed: 0 };

  const { sent, failed, deadTokens, retry } = await sendPushes(messages);
  // 失効したトークンは残しても毎回失敗するだけなので消す
  if (deadTokens.length) await db.from('push_tokens').delete().in('token', deadTokens);
  await logPushRun(db, { kind: [...new Set(alerts.map((c) => c.kind))].join(','), users: perUser.size, sent, failed, dead: deadTokens.length });
  return opts.collectRetry ? { sent, failed, retry } : { sent, failed };
}

/** 検知したものをプッシュする（準備 → 送る）。戻り値は送信数（Cronのレスポンスに出して様子を見るため）。 */
export async function pushAlerts(db: Db, alerts: Alert[]): Promise<{ sent: number; failed: number }> {
  const plan = await preparePush(db, alerts);
  if (!plan) return { sent: 0, failed: 0 };
  const { sent, failed } = await deliverPush(db, plan);
  return { sent, failed };
}

/** 送った結果を残す（bot_state の key='push_log'・新しい順に200回ぶん）。
 *  前は pg_cron の応答（net._http_response）にしか無く、6時間ほどで消えて「9時のまとめが届いたか」を後から見られなかった（2026-12-05）。
 *  同じ瞬間に2か所から書くと片方が消えることがあるが、様子を見るためのものなので許す。失敗しても通知は止めない */
export async function logPushRun(
  db: Db,
  run: { kind: string; users: number; sent: number; failed: number; dead: number },
): Promise<void> {
  try {
    const { data } = await db.from('bot_state').select('value').eq('key', 'push_log').maybeSingle();
    const runs = Array.isArray((data?.value as { runs?: unknown[] } | null)?.runs) ? (data!.value as { runs: unknown[] }).runs : [];
    const value = { runs: [{ at: new Date().toISOString(), ...run }, ...runs].slice(0, 200) };
    await db.from('bot_state').upsert({ key: 'push_log', value, updated_at: new Date().toISOString() });
  } catch { /* 記録できなくても通知は送れている */ }
}
