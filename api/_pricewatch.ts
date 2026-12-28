// 値下げ・再入荷の見張り（2026-12-17）。判定・記録・ためて送る・♡したグッズの取り直しをここに集める。
// 前は判定が毎日の更新（refresh-offers）の中にしか無く、10分おきの手直し（_enrich.ts）や節目の取り直し（_boundary.ts）が
// 値段・在庫を上書きしても記録しなかった＝変化が黙って消えていた。今はどの経路も recordChanges を通す。
//
// 記録（price_changes）と送る（プッシュ）は分ける:
//   - 見つけたら price_changes に積むだけ。送るのは flushPriceAlerts（5分おきの notify-preorder-starts と毎朝の refresh-offers）
//   - 夜中（日本時間 22:00〜8:00）は送らずにためて朝に送る。値下げは 12時台・19時台の1日2回にまとめる。再入荷は昼間ならすぐ
//   - どこまで送ったかは bot_state（key='price_alerts'）に持つ。表は足さない
// api/ の関数の数に数えないよう `_` で始めている。
import type { SupabaseClient } from '@supabase/supabase-js';
import { isAff, isSearchPage, representativePrice, type OfferRow } from './_offers.js';
import { lookupByUrl, unwrapProductUrl, isSetTitle, type UrlLookup } from './_product-search.js';
import { preparePush, deliverPush, selectAll, premiumActive, type Alert, type PushPlan } from './_alerts.js';
import { sendPushes, type PushMessage } from './_fcm.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const IN_CHUNK = 100;

/** 前に見たのがこれより前（または見た時刻が無い）販路は、その回は基準にするだけで変化と呼ばない。
 *  直した直後に、何か月も前の値段との差が「値下げ」として一度に届くのを防ぐ */
export const STALE_MS = 4 * DAY;
/** 同じ変化（同じ予定・同じ種類・同じ値段）は、この間に2回記録しない・送らない（2つの経路が同時に見つけたとき） */
const DEDUPE_MS = DAY;

/** これからのグッズの線（発売から30日以内まで。日付なしも含む）。_enrich.ts の autoEnrich と同じ考え方 */
export function upcomingCutoff(now = Date.now()): string {
  return new Date(now + 9 * HOUR - 30 * DAY).toISOString().slice(0, 10);
}

/** 日本時間の日付（offsetDays 日ずらす） */
function jstDate(now: number, offsetDays = 0): string {
  return new Date(now + 9 * HOUR + offsetDays * DAY).toISOString().slice(0, 10);
}

/** 締切か発売が近い（今日から days 日以内）か。予定の日付（'YYYY-MM-DD'）で見る */
export function isNear(dates: (string | null | undefined)[], now: number, days: number): boolean {
  const today = jstDate(now), until = jstDate(now, days);
  return dates.some((d) => !!d && d >= today && d <= until);
}

/** 取り消したリンクを予定ごとにまとめる（event_edits の removedOfferUrls） */
function removedMap(edits: { event_id: unknown; patch: unknown }[] | null | undefined): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const e of edits ?? []) {
    const set = out.get(e.event_id as string) ?? new Set<string>();
    for (const u of ((e.patch as { removedOfferUrls?: string[] } | null)?.removedOfferUrls ?? [])) set.add(u);
    out.set(e.event_id as string, set);
  }
  return out;
}

// ── 判定（純関数。通知の信頼そのものなので、DBを使わずに確かめられるようにしておく）──

/** 比べるために控える「更新前」の値。refresh-offers などは販路の中身を直接書き換えるので、先に写しておく */
export type Snap = Pick<OfferRow, 'url' | 'price' | 'inStock' | 'isSet' | 'fetchedAt' | 'stockAt' | 'shop'>;
export const snapshot = (list: OfferRow[]): Snap[] =>
  list.map((o) => ({ url: o.url, price: o.price, inStock: o.inStock, isSet: o.isSet, fetchedAt: o.fetchedAt, stockAt: o.stockAt, shop: o.shop }));

/** 在庫を見た一番新しい時刻（値段と一緒に見た fetchedAt か、在庫だけ見た stockAt） */
const stockSeenAt = (o: Pick<OfferRow, 'fetchedAt' | 'stockAt'>): string | undefined =>
  !o.stockAt ? o.fetchedAt : !o.fetchedAt ? o.stockAt : Date.parse(o.stockAt) > Date.parse(o.fetchedAt) ? o.stockAt : o.fetchedAt;

/** 買える販路か（在庫なし・セット・検索や一覧のページ・値段なしは外す） */
function buyable(o: Pick<OfferRow, 'url' | 'price' | 'inStock' | 'isSet'>): boolean {
  return o.inStock !== false && !o.isSet && !isSearchPage(o.url) && typeof o.price === 'number' && o.price > 0;
}

/** 「今そのグッズを買える一番安い値段」。値下げの基準はこれ ＝ **最安値の更新だけを値下げと呼ぶ**。
 *  高いほうの販路が少し下がっても買う人には関係がないので数えない（本人指摘・2026-07-26）。
 *  除外するもの: 在庫なし（買えない）／セット（単品と値段の桁が違う）／検索・一覧ページ（商品が特定できない）。 */
export function cheapestAvailable(list: Pick<OfferRow, 'url' | 'price' | 'inStock' | 'isSet'>[]): number | null {
  const prices = list.filter(buyable).map((o) => o.price as number);
  return prices.length ? Math.min(...prices) : null;
}

/** 「値下がり」と呼ぶか。前より下がっていて、かつ過去最安の更新（またはタイ）のときだけ。
 *  金額のしきい値は置かない（1円でも過去最安なら知らせる価値がある・本人判断 2026-07-26）。
 *  前日比だけで判定すると 2000→1800→2000→1800 の揺れで毎日「値下がり」になってしまうので、
 *  過去最安を `event_price_lows` に持って、そこを更新したときだけにする。 */
export function isDrop(beforeMin: number | null, afterMin: number | null, recordLow: number | null): boolean {
  if (!beforeMin || !afterMin) return false;      // 初めて価格が取れた場合は値下げにしない
  if (afterMin >= beforeMin) return false;         // 前より下がっていない
  return recordLow === null || afterMin <= recordLow; // 過去最安を更新（かタイ）
}

/** 前に見た時刻が新しいか（STALE_MS 以内） */
export function isFresh(fetchedAt: string | undefined, now: number): boolean {
  if (!fetchedAt) return false;
  const t = Date.parse(fetchedAt);
  return !Number.isNaN(t) && now - t <= STALE_MS;
}

export interface Detected {
  drop: { oldPrice: number; newPrice: number } | null;
  restock: { newPrice: number | null } | null;
  /** 過去最安を書き換える値（変化と呼ばない回でも基準は進める） */
  newLow: number | null;
}

/** 更新前（before）と更新後（after。取り消したリンクは除いたもの）を比べて、値下げ・再入荷を見つける。
 *  前後の対応は**URL**で取る（添字だと、リンクの追加・並び替えでずれる）。refresh-offers は検索の結果で
 *  URL を張り替えるので、renamed（新URL → 旧URL）を渡す。張り替えた先が別の店なら、前から見ていた販路とはみなさない。
 *   - 値下げ: 最安が下がって過去最安の更新（かタイ）で、しかもその最安が「前から見ていた販路の値段が下がった」もの。
 *     新しく見つけた安い店・追加されたリンクで最安が下がっただけなら呼ばない
 *   - 再入荷: 在庫なしと**分かっていた**販路が在庫ありに戻ったとき。不明（未取得・掲載が消えていた）からは数えない
 *   - どちらも、前に見たのが STALE_MS より前の販路は比べない（その回は基準にするだけ）。
 *     値段は fetchedAt、在庫は fetchedAt と stockAt（在庫だけ見た時刻）の新しいほうで見る */
export function detectChanges(
  before: Snap[], after: OfferRow[], recordLow: number | null, now: number,
  renamed?: ReadonlyMap<string, string>,
): Detected {
  const byUrl = new Map(before.map((b) => [b.url, b]));
  const prev = (a: OfferRow): Snap | undefined => {
    const same = byUrl.get(a.url);
    if (same) return same;
    const old = renamed?.get(a.url);
    const b = old ? byUrl.get(old) : undefined;
    return b && b.shop && b.shop === a.shop ? b : undefined;
  };
  const afterMin = cheapestAvailable(after);
  const newLow = afterMin && (recordLow === null || afterMin < recordLow) ? afterMin : null;
  // 前の最安は、新しく見ていた販路だけで出す（古い値段は今も正しいか分からない）
  const beforeMin = cheapestAvailable(before.filter((b) => isFresh(b.fetchedAt, now)));

  let drop: Detected['drop'] = null;
  if (afterMin && isDrop(beforeMin, afterMin, recordLow)) {
    const byOld = after.some((a) => {
      if (!buyable(a) || a.price !== afterMin) return false;
      const b = prev(a);
      return !!b && isFresh(b.fetchedAt, now) && !b.isSet && typeof b.price === 'number' && b.price > 0 && (a.price as number) < b.price;
    });
    if (byOld) drop = { oldPrice: beforeMin as number, newPrice: afterMin };
  }
  const restocked = after.some((a) => {
    const b = prev(a);
    return !!b && isFresh(stockSeenAt(b), now) && b.inStock === false && a.inStock === true;
  });
  return { drop, restock: restocked ? { newPrice: afterMin } : null, newLow };
}

/** URLで取り直した結果を販路に入れる。在庫が読めなかった（undefined）ときは前の在庫を残す。
 *  ページの形が変わって在庫の欄だけ読めなかったときに、分かっていた「在庫なし」を消すと再入荷が分からなくなるため */
export function applyLookup(o: OfferRow, hit: UrlLookup, stamp: string): void {
  o.price = hit.price;
  if (hit.shop) o.shop = hit.shop;
  o.official = hit.official;
  if (hit.title) o.isSet = isSetTitle(hit.title);
  if (hit.inStock !== undefined) { o.inStock = hit.inStock; o.stockLabel = hit.stockLabel; }
  // 人が貼った楽天の商品ページは素のURLのままなので、アフィリエイトのURLを添える（url は変えない＝取り消しや二重登録の照合に使う）
  if (hit.affiliateUrl && !isAff(o)) { o.affiliateUrl = hit.affiliateUrl; o.hasAffiliate = true; }
  o.fetchedAt = stamp;
}

/** 見た時刻だけのために書き直す間隔 */
const STAMP_EVERY_MS = DAY;

/** 取り直した結果を予定に書くか。値段・在庫などが何か変わったとき、または前に見た時刻が1日より前の販路があるとき。
 *  events はどんな書き込みでも updated_at が進み、アプリは「前回から変わった予定」を丸ごと取り直す（src/lib/api.ts の fetchExploreDiff）。
 *  値段が同じなのに見るたび書くと、♡されたグッズ全部を全員の端末が何度も取り直し、Supabase の転送量（無料枠は月5GB）を使う（2026-12-17）。
 *  書かない回も「見た」ことは bot_state の seen に残るので、見る順番は変わらない。1日は STALE_MS（4日）より十分短いので、値下げの判定にも響かない */
export function worthWriting(before: OfferRow[], after: OfferRow[], now: number): boolean {
  const visible = (list: OfferRow[]) => JSON.stringify(list.map(({ fetchedAt: _f, ...rest }) => rest));
  if (visible(before) !== visible(after)) return true;
  return after.some((a, i) => {
    if (a.fetchedAt === before[i].fetchedAt) return false;
    const t = Date.parse(before[i].fetchedAt ?? '');
    return Number.isNaN(t) || now - t >= STAMP_EVERY_MS;
  });
}

// ── 記録 ──

/** 予定を読んでから書くまでに、ほかの経路（毎日の更新・10分おきのボット・節目の取り直し）が書き換えていないか。
 *  書き換えていたら、その経路がもう変化を記録しているので、こちらは書かずに飛ばす（同じ変化を2回記録しない） */
export async function offersUnchanged(db: Db, eventId: string, original: string): Promise<boolean> {
  const { data, error } = await db.from('events').select('offers').eq('id', eventId).maybeSingle();
  if (error || !data) return false;
  return JSON.stringify(data.offers ?? null) === original;
}

/** 変化を price_changes に積み、過去最安（event_price_lows）を進める。積んだ種類を返す。
 *  before は取り消したリンクを除いた更新前、after は取り消したリンクを除いた更新後。
 *  過去最安はここで毎回その予定の分を読む（前は全部を1回で読んでいて、1,000件で切れていた）。
 *  同じ変化が24時間以内にもう積まれていたら積まない（2つの経路が同時に見つけたとき） */
export async function recordChanges(
  db: Db, eventId: string, before: Snap[], after: OfferRow[],
  opts: { renamed?: ReadonlyMap<string, string>; now?: number } = {},
): Promise<('price_drop' | 'restock')[]> {
  const now = opts.now ?? Date.now();
  const { data: lowRow, error: lowErr } = await db.from('event_price_lows').select('low_price').eq('event_id', eventId).maybeSingle();
  // 過去最安が読めないまま進むと「過去最安なし」＝どんな値下げも通ってしまう
  if (lowErr) return [];
  const recordLow = (lowRow?.low_price as number | null | undefined) ?? null;
  const d = detectChanges(before, after, recordLow, now, opts.renamed);
  if (d.newLow) {
    await db.from('event_price_lows').upsert({ event_id: eventId, low_price: d.newLow, updated_at: new Date(now).toISOString() }, { onConflict: 'event_id' });
  }
  const rows: { event_id: string; kind: 'price_drop' | 'restock'; old_price: number | null; new_price: number | null }[] = [];
  if (d.drop) rows.push({ event_id: eventId, kind: 'price_drop', old_price: d.drop.oldPrice, new_price: d.drop.newPrice });
  if (d.restock) rows.push({ event_id: eventId, kind: 'restock', old_price: null, new_price: d.restock.newPrice });
  const out: ('price_drop' | 'restock')[] = [];
  for (const r of rows) {
    let q = db.from('price_changes').select('id').eq('event_id', eventId).eq('kind', r.kind)
      .gte('created_at', new Date(now - DEDUPE_MS).toISOString());
    // 再入荷は値段に関係なく1日1回（在庫の表示が揺れる店で何度も積まない）。値下げは同じ値段なら1回
    if (r.kind === 'price_drop') q = q.eq('new_price', r.new_price as number);
    const { data: dup, error: dupErr } = await q.limit(1);
    if (dupErr || dup?.length) continue;
    const { error } = await db.from('price_changes').insert(r);
    if (!error) out.push(r.kind);
  }
  return out;
}

/** 店が「再入荷」と出している商品を、再入荷として積む（ちいかわマーケット・ジャンプショップの再入荷の一覧。_crawl.ts）。
 *  前はその場で送ろうとしていたが、ボット（GitHub Actions）はプッシュの鍵を持たないので履歴しか残らず、
 *  ♡の見張りが同じ再入荷を見つけると別の経路で2通目になりえた。ここで price_changes に積めば、送るのは flushPriceAlerts だけ
 *  （同じ予定の再入荷は24時間に1回）。送る前の確かめ（在庫ありか）が通るよう、その商品のリンクを在庫ありにする。
 *  取り消されたリンクなら何もしない。積んだら true */
export async function queueRestock(db: Db, eventId: string, url: string, now = Date.now()): Promise<boolean> {
  const { data: row, error } = await db.from('events').select('id, offers').eq('id', eventId).maybeSingle();
  if (error || !row) return false;
  const { data: edits, error: editErr } = await db.from('event_edits').select('event_id, patch').eq('event_id', eventId).not('patch->removedOfferUrls', 'is', null);
  if (editErr) return false;
  const removed = removedMap(edits).get(eventId) ?? new Set<string>();
  if (removed.has(url)) return false;
  const original = JSON.stringify(row.offers ?? null);
  const stamp = new Date(now).toISOString();
  const offers = (Array.isArray(row.offers) ? (row.offers as OfferRow[]) : []).map((o) => (o.url === url ? { ...o, inStock: true, stockAt: stamp } : o));
  if (!offers.some((o) => o.url === url)) return false;
  if (JSON.stringify(offers) !== original) {
    if (!(await offersUnchanged(db, eventId, original))) return false;
    const { error: upErr } = await db.from('events').update({ offers }).eq('id', eventId);
    if (upErr) return false;
  }
  const { data: dup, error: dupErr } = await db.from('price_changes').select('id').eq('event_id', eventId).eq('kind', 'restock')
    .gte('created_at', new Date(now - DEDUPE_MS).toISOString()).limit(1);
  if (dupErr || dup?.length) return false;
  const live = offers.filter((o) => !removed.has(o.url));
  const { error: insErr } = await db.from('price_changes').insert({ event_id: eventId, kind: 'restock', old_price: null, new_price: cheapestAvailable(live) });
  return !insErr;
}

// ── ためて送る ──

const ALERT_KEY = 'price_alerts';
/** 書き込みが確定するのを待つ幅。created_at はDBの now() なので、この幅より新しい行は次の回に回す */
const SETTLE_MS = 2 * MIN;
/** 一時的に送れなかった端末へ送り直す回数と、送り直す期限 */
const RETRY_MAX = 3;
const RETRY_WITHIN = 2 * HOUR;

interface RetryItem { m: PushMessage; tries: number; at: string }
interface AlertStats { day: string; alerts: number; sent: number; failed: number; retried: number; stale: number; lastSentAt?: string; lastRunAt?: string }

export interface AlertState {
  /** 送った印を書くたびに1つ増やす。同時に2か所から送ろうとしたとき、先に書けた方だけが送る */
  rev: number;
  /** ここ（created_at）まで送った（再入荷・値下げ） */
  restockUntil: string;
  dropUntil: string;
  /** 値下げを最後にまとめて送った枠（'YYYY-MM-DDT12' など。日本時間） */
  dropSlot: string | null;
  /** 最近送ったもの（キー → 送った時刻）。同じ変化を2回送らない */
  recent: Record<string, string>;
  /** 一時的に送れなかった端末（その端末にだけ送り直す） */
  retry?: RetryItem[];
  stats?: AlertStats;
}

/** 夜中（日本時間 22:00〜8:00）は送らない */
export function isQuietHours(now: number): boolean {
  const hour = new Date(now + 9 * HOUR).getUTCHours();
  return hour >= 22 || hour < 8;
}

/** 今より前で一番新しい、値下げをまとめて送る枠（日本時間の12時・19時） */
export function latestDropSlot(now: number): string {
  const hour = new Date(now + 9 * HOUR).getUTCHours();
  if (hour >= 19) return `${jstDate(now)}T19`;
  if (hour >= 12) return `${jstDate(now)}T12`;
  return `${jstDate(now, -1)}T19`;
}

/** この回に送るものの種類。値下げは枠が変わったときだけ（枠の時間に回らなかったら、次の昼間の回で送る） */
export function planFlush(state: Pick<AlertState, 'dropSlot'>, now: number): { restock: boolean; drop: boolean; slot: string } {
  const slot = latestDropSlot(now);
  if (isQuietHours(now)) return { restock: false, drop: false, slot };
  return { restock: true, drop: state.dropSlot !== slot, slot };
}

export interface ChangeRow { event_id: string; kind: 'price_drop' | 'restock'; old_price: number | null; new_price: number | null; created_at: string }
export interface Pending { eventId: string; kind: 'price_drop' | 'restock'; oldPrice: number | null; newPrice: number | null; key: string }

const sentKey = (eventId: string, kind: string, newPrice: number | null) =>
  kind === 'restock' ? `${eventId}:restock` : `${eventId}:price_drop:${newPrice ?? ''}`;

/** ためた行から送るものを選ぶ。同じ予定・同じ種類は1つにまとめる（値下げは最初の前の値段 → 最後の値段）。
 *  最近（DEDUPE_MS 以内に）送ったものは外す。rows は古い順 */
export function pickPending(rows: ChangeRow[], recent: Record<string, string>, now: number): Pending[] {
  const merged = new Map<string, Pending>();
  for (const r of rows) {
    const k = `${r.event_id}:${r.kind}`;
    const had = merged.get(k);
    merged.set(k, {
      eventId: r.event_id, kind: r.kind,
      oldPrice: had ? had.oldPrice : r.old_price,
      newPrice: r.new_price,
      key: sentKey(r.event_id, r.kind, r.new_price),
    });
  }
  return [...merged.values()].filter((p) => {
    const at = recent[p.key] ? Date.parse(recent[p.key]) : NaN;
    return Number.isNaN(at) || now - at >= DEDUPE_MS;
  });
}

/** 送る直前の確かめ。保存済みの今の値（取り消したリンクを除く）で、まだその値段・在庫か */
export function stillTrue(p: Pick<Pending, 'kind' | 'newPrice'>, live: OfferRow[]): boolean {
  if (p.kind === 'price_drop') return p.newPrice !== null && cheapestAvailable(live) === p.newPrice;
  return live.some((o) => o.inStock === true);
}

/** 送り直しの残り。回数と期限を過ぎたものは捨てる */
export function keepRetry(list: RetryItem[], now: number): RetryItem[] {
  return list.filter((r) => r.tries < RETRY_MAX && now - Date.parse(r.at) < RETRY_WITHIN);
}

/** ためた値下げ・再入荷を、送ってよい時間なら送る。5分おきの notify-preorder-starts と毎朝の refresh-offers から呼ぶ
 *  （プッシュの鍵は Vercel にしか無いので、GitHub Actions のボットからは呼ばない）。
 *  順番: ①読むだけの準備（送る相手・宛先まで決める）→ ②送った印を書く → ③送る。
 *  ①で失敗したら（likes・user_private などの一時的な読み取り失敗）何も書かずに終わる＝次の回でそのまま送り直す。
 *  ③が始まった後に落ちたら、印はもう書いてあるので、同じ人に2回は送らない（そのときは届かないままになる。2回届くよりよい）。
 *  一時的に送れなかった端末だけ、次の回から送り直す。送り先の決まりは preparePush（_alerts.ts）のまま */
export async function flushPriceAlerts(db: Db, now = Date.now()): Promise<Record<string, unknown>> {
  const { data: st, error: stErr } = await db.from('bot_state').select('value').eq('key', ALERT_KEY).maybeSingle();
  if (stErr) throw new Error(`bot_state(${ALERT_KEY}): ${stErr.message}`);
  const raw = (st?.value ?? null) as Partial<AlertState> | null;
  const at = new Date(now).toISOString();
  if (!raw || typeof raw.rev !== 'number' || !raw.restockUntil || !raw.dropUntil) {
    // 初めて: 今より前の分は送らない（直す前の古い記録を一度に配らない）。同時に2か所で作っても、後の方が失敗するだけ
    const init: AlertState = { rev: 0, restockUntil: at, dropUntil: at, dropSlot: latestDropSlot(now), recent: {} };
    if (raw) await db.from('bot_state').update({ value: init, updated_at: at }).eq('key', ALERT_KEY);
    else await db.from('bot_state').insert({ key: ALERT_KEY, value: init, updated_at: at });
    return { init: true };
  }
  const state: AlertState = {
    rev: raw.rev, restockUntil: raw.restockUntil, dropUntil: raw.dropUntil, dropSlot: raw.dropSlot ?? null,
    recent: raw.recent ?? {}, retry: raw.retry ?? [], stats: raw.stats,
  };
  const plan = planFlush(state, now);
  if (!plan.restock && !plan.drop) return { quiet: true };

  const cutoff = new Date(now - SETTLE_MS).toISOString();
  const read = (kind: 'price_drop' | 'restock', after: string) => (Date.parse(after) >= Date.parse(cutoff)
    ? Promise.resolve([] as ChangeRow[])
    : selectAll<ChangeRow>(() => db.from('price_changes')
      .select('event_id, kind, old_price, new_price, created_at').eq('kind', kind)
      .gt('created_at', after).lte('created_at', cutoff).order('created_at').order('id')));
  const rows = [
    ...(plan.restock ? await read('restock', state.restockUntil) : []),
    ...(plan.drop ? await read('price_drop', state.dropUntil) : []),
  ].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const retryNow = keepRetry(state.retry ?? [], now);
  // 送るものも、送り直すものも、値下げの枠の切り替えも無ければ何も書かない
  if (!rows.length && !retryNow.length && !plan.drop) return { rows: 0 };
  const pending = pickPending(rows, state.recent, now);

  // 送る直前に、保存済みの値でまだそうか確かめる（取り消したリンクは除く）
  const ids = [...new Set(pending.map((p) => p.eventId))];
  const events = new Map<string, { title: string; workId: string | null; workName: string; offers: OfferRow[] }>();
  const removed = new Map<string, Set<string>>();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const { data, error } = await db.from('events').select('id, title, work_id, offers, works(name)').in('id', chunk);
    if (error) throw new Error(`events: ${error.message}`);
    for (const e of data ?? []) {
      events.set(e.id as string, {
        title: ((e.title as string) || '').trim(), workId: (e.work_id as string | null) ?? null,
        workName: ((e.works as { name?: string } | null)?.name) ?? '',
        offers: Array.isArray(e.offers) ? (e.offers as OfferRow[]) : [],
      });
    }
    const { data: edits, error: editErr } = await db.from('event_edits').select('event_id, patch').in('event_id', chunk).not('patch->removedOfferUrls', 'is', null);
    // 取り消しが読めないまま確かめると、取り消したリンクの値段で「まだ安い」と判断してしまう
    if (editErr) throw new Error(`event_edits: ${editErr.message}`);
    for (const [id, set] of removedMap(edits)) removed.set(id, set);
  }
  const alerts: Alert[] = [];
  const sentKeys: string[] = [];
  let stale = 0;
  for (const p of pending) {
    const e = events.get(p.eventId);
    if (!e) continue; // 消された予定
    const rm = removed.get(p.eventId);
    const live = rm?.size ? e.offers.filter((o) => !rm.has(o.url)) : e.offers;
    if (!stillTrue(p, live)) { stale++; continue; }
    alerts.push({ eventId: p.eventId, workId: e.workId, title: e.title, workName: e.workName, kind: p.kind, oldPrice: p.oldPrice, newPrice: p.newPrice });
    sentKeys.push(p.key);
  }

  // ① 送る準備（読むだけ）。ここで投げたら、印を書く前なので次の回にやり直せる
  const pushPlan: PushPlan | null = alerts.length ? await preparePush(db, alerts) : null;

  // ② 送った印を書く。rev が読んだときのままのときだけ書ける＝同時に送ろうとした別の回とは、片方しか通らない
  const recent = Object.fromEntries(Object.entries(state.recent).filter(([, t]) => now - Date.parse(t) < 2 * DEDUPE_MS));
  for (const k of sentKeys) recent[k] = at;
  const today = jstDate(now);
  const stats: AlertStats = state.stats?.day === today ? { ...state.stats } : { day: today, alerts: 0, sent: 0, failed: 0, retried: 0, stale: 0 };
  stats.lastRunAt = at;
  const next: AlertState = {
    rev: state.rev + 1,
    restockUntil: plan.restock && cutoff > state.restockUntil ? cutoff : state.restockUntil,
    dropUntil: plan.drop && cutoff > state.dropUntil ? cutoff : state.dropUntil,
    dropSlot: plan.drop ? plan.slot : state.dropSlot,
    recent,
    retry: [], // 送り直す分はこの回が持っていく
    stats,
  };
  const { data: claimed, error: claimErr } = await db.from('bot_state').update({ value: next, updated_at: at })
    .eq('key', ALERT_KEY).eq('value->>rev', String(state.rev)).select('key');
  if (claimErr) throw new Error(`bot_state(${ALERT_KEY}): ${claimErr.message}`);
  if (!claimed?.length) return { skipped: 'ほかの回が送った' };

  // ③ 送る。ここから先の失敗はやり直さない（履歴を書いた・何人かに届いたかもしれない）
  let push: { sent: number; failed: number; retry?: PushMessage[] } = { sent: 0, failed: 0 };
  let pushError: string | null = null;
  if (pushPlan) {
    try { push = await deliverPush(db, pushPlan, { collectRetry: true }); } catch (e) { pushError = String(e); }
  }
  // 前の回に送れなかった端末へ送り直す（送れた人には送らない）。投げたら全部送れなかったものとして残す
  const none = { sent: 0, failed: 0, deadTokens: [] as string[], retry: [] as PushMessage[] };
  const again = retryNow.length
    ? await sendPushes(retryNow.map((r) => r.m)).catch(() => ({ ...none, failed: retryNow.length, retry: retryNow.map((r) => r.m) }))
    : none;
  const againFailed = new Set<PushMessage>(again.retry ?? []);
  const leftover: RetryItem[] = [
    ...retryNow.filter((r) => againFailed.has(r.m)).map((r) => ({ ...r, tries: r.tries + 1 })),
    ...(push.retry ?? []).map((m) => ({ m, tries: 1, at })),
  ];
  if (again.deadTokens.length) await db.from('push_tokens').delete().in('token', again.deadTokens);

  // 結果を残す（管理画面に出す）。送り直しの残りもここで持たせる。ほかの回が間に入っていたら、送り直しはあきらめる
  stats.alerts += alerts.length;
  stats.sent += push.sent + again.sent;
  stats.failed += push.failed;
  stats.retried += retryNow.length;
  stats.stale += stale;
  if (push.sent + again.sent > 0) stats.lastSentAt = at;
  await db.from('bot_state').update({ value: { ...next, rev: next.rev + 1, retry: keepRetry(leftover, now), stats }, updated_at: new Date().toISOString() })
    .eq('key', ALERT_KEY).eq('value->>rev', String(next.rev));
  return {
    restock: plan.restock, drop: plan.drop, rows: rows.length, alerts: alerts.length, stale,
    sent: push.sent, failed: push.failed, resent: again.sent, retryLeft: leftover.length, ...(pushError ? { error: pushError } : {}),
  };
}

// ── ♡したグッズの取り直し（10分おきのボット）──
//
// 毎回、プレミアムの人の♡を先に、前に見てから一番時間がたったもの（締切・発売が近いもの・在庫なしは早めに）から見る。
// 何件まで見られるかは店の決まりで決まる（楽天は約1件/秒・ほかの店も続けざまに読まない・アニメイトはボットから読まない）。
// 件数が増えると、1つのグッズを見る間隔が延びる（一番短くても下の GAP）。

const WATCH_KEY = 'price_watch';
/** プレミアムでない人の♡の一覧を作り直す間隔（全部の♡を読むので重い。プレミアムの人の分は毎回読む） */
const OTHERS_TTL = 3 * HOUR;
/** 同じグッズを見る間隔の下限（これより短くは見ない） */
const GAP = {
  premiumUrgent: 20 * MIN, // 締切・発売が3日以内・在庫なし（再入荷待ち）
  premium: 30 * MIN,
  othersUrgent: 3 * HOUR,
  others: 12 * HOUR,
} as const;
/** 締切・発売が近いとみなす日数 */
const NEAR_DAYS = 3;
/** 1回に見る予定の数の上限（時間の枠のほうが先に効く） */
const MAX_EVENTS = 20;
/** 店ごとの間隔（同じ店を続けざまに読まない）。楽天は API が約1件/秒。AMNIBUS は robots.txt の Crawl-delay: 15 */
const HOST_GAP: Record<string, number> = { 'item.rakuten.co.jp': 1100, 'amnibus.com': 15_000, 'www.amnibus.com': 15_000 };
const DEFAULT_HOST_GAP = 1500;

export interface WatchItem { id: string; premium: boolean; near: boolean }
interface Seen { t: string; so?: 1 }
interface WatchStats {
  day: string;
  /** 店（ホスト）ごとの、取れた数・取れなかった数（今日） */
  shops: Record<string, { ok: number; fail: number }>;
  events: number; changes: number;
  lastRunAt?: string; lastSuccessAt?: string;
  premium?: number; others?: number;
  /** プレミアムの人の♡で、前に見てから一番時間がたったもの（分）＝一周にかかっている時間の目安。まだ一度も見ていないものの数 */
  premiumOldestMin?: number | null; premiumNever?: number;
  error?: string;
}
interface WatchState {
  others?: { id: string; near: boolean }[];
  othersAt?: string;
  seen?: Record<string, Seen>;
  stats?: WatchStats;
}

/** 見る順番。間隔を過ぎたものだけを、プレミアムの人の♡を先に、（前に見てからの時間 ÷ 間隔）の大きい順に並べる。
 *  締切・発売が近いもの・在庫なし（再入荷待ち）は間隔が短いので先に回る。一度も見ていないものが一番先 */
export function watchOrder(items: WatchItem[], seen: Record<string, Seen>, now: number): WatchItem[] {
  const scored = items.map((it) => {
    const s = seen[it.id];
    const urgent = it.near || s?.so === 1;
    const gap = it.premium ? (urgent ? GAP.premiumUrgent : GAP.premium) : (urgent ? GAP.othersUrgent : GAP.others);
    const age = s ? now - Date.parse(s.t) : Infinity;
    return { it, due: !(age < gap), score: age / gap };
  }).filter((x) => x.due);
  return scored.sort((a, b) => Number(b.it.premium) - Number(a.it.premium) || b.score - a.score || (a.it.id < b.it.id ? -1 : 1)).map((x) => x.it);
}

/** URLで値段の取れる販路か（検索ページ・アニメイト〈ボットからは読まない。_pace.ts〉は外す） */
function watchable(o: OfferRow): boolean {
  return !!o.url && !isSearchPage(o.url) && !/animate-onlineshop\.jp/.test(unwrapProductUrl(o.url));
}
const hostKey = (u: string) => { try { return new URL(unwrapProductUrl(u)).host.toLowerCase(); } catch { return ''; } };

/** プレミアムの人の♡（毎回）と、それ以外の人の♡（OTHERS_TTL ごと）から、見るグッズの一覧を作る */
async function watchItems(db: Db, state: WatchState, now: number): Promise<WatchItem[]> {
  const subs = await selectAll<{ user_id: string; subscription_status: string | null; subscription_expires_at: string | null }>(
    () => db.from('user_private').select('user_id, subscription_status, subscription_expires_at').in('subscription_status', ['active', 'grace']).order('user_id'),
  );
  const premiumUsers = subs.filter((s) => premiumActive(s.subscription_status, s.subscription_expires_at)).map((s) => s.user_id);
  const premiumLiked = new Set<string>();
  for (let i = 0; i < premiumUsers.length; i += IN_CHUNK) {
    const ids = premiumUsers.slice(i, i + IN_CHUNK);
    for (const l of await selectAll<{ event_id: string }>(() => db.from('likes').select('event_id').in('user_id', ids).order('id'))) premiumLiked.add(l.event_id);
  }
  const cutoff = upcomingCutoff(now);
  const meta = async (ids: string[]) => {
    const out: { id: string; near: boolean }[] = [];
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      const { data, error } = await db.from('events').select('id, event_date, preorder_end_date').in('id', ids.slice(i, i + IN_CHUNK))
        .eq('type', 'goods').eq('pool', 0).or(`event_date.is.null,event_date.gte.${cutoff}`);
      if (error) throw new Error(`events: ${error.message}`);
      for (const e of data ?? []) out.push({ id: e.id as string, near: isNear([e.event_date as string | null, e.preorder_end_date as string | null], now, NEAR_DAYS) });
    }
    return out;
  };
  const premium = await meta([...premiumLiked]);
  if (!state.others || !state.othersAt || now - Date.parse(state.othersAt) >= OTHERS_TTL) {
    const all = await selectAll<{ event_id: string }>(() => db.from('likes').select('event_id').order('id'));
    state.others = await meta([...new Set(all.map((l) => l.event_id))]);
    state.othersAt = new Date(now).toISOString();
  }
  const p = new Set(premium.map((x) => x.id));
  return [
    ...premium.map((x) => ({ ...x, premium: true })),
    ...state.others.filter((x) => !p.has(x.id)).map((x) => ({ ...x, premium: false })),
  ];
}

/** ボットの1回ぶん（api/_bot.ts から10分おき）。♡されたこれからのグッズの値段・在庫を、URLで取り直す
 *  （商品名で別の商品に張り替えることはしない）。budgetMs まで。どこまで見たかと様子は bot_state（key='price_watch'）に持つ */
export async function watchLiked(db: Db, budgetMs: number): Promise<Record<string, unknown>> {
  const started = Date.now();
  if (budgetMs <= 0) return { skipped: '時間なし' };
  const { data: st } = await db.from('bot_state').select('value').eq('key', WATCH_KEY).maybeSingle();
  const state = (st?.value ?? {}) as WatchState;
  const seen = state.seen ?? {};
  const today = jstDate(started);
  const stats: WatchStats = state.stats?.day === today ? { ...state.stats, shops: { ...state.stats.shops } } : { day: today, shops: {}, events: 0, changes: 0 };
  stats.lastRunAt = new Date(started).toISOString();

  let items: WatchItem[];
  try { items = await watchItems(db, state, started); } catch (e) {
    stats.error = String(e);
    await db.from('bot_state').upsert({ key: WATCH_KEY, value: { ...state, stats }, updated_at: new Date().toISOString() });
    return { error: String(e) };
  }
  const order = watchOrder(items, seen, started).slice(0, MAX_EVENTS);
  const lastAt: Record<string, number> = {};
  let checked = 0, written = 0, same = 0, found = 0, ok = 0, fail = 0;

  for (let i = 0; i < order.length; i += 5) {
    if (Date.now() - started >= budgetMs) break;
    const chunk = order.slice(i, i + 5).map((x) => x.id);
    const { data: rows, error } = await db.from('events').select('id, price, offers').in('id', chunk);
    if (error) { stats.error = `events: ${error.message}`; break; }
    const { data: edits, error: editErr } = await db.from('event_edits').select('event_id, patch').in('event_id', chunk).not('patch->removedOfferUrls', 'is', null);
    if (editErr) { stats.error = `event_edits: ${editErr.message}`; break; }
    const removedBy = removedMap(edits);
    const byId = new Map((rows ?? []).map((r) => [r.id as string, r as Record<string, unknown>]));
    for (const id of chunk) {
      if (Date.now() - started >= budgetMs) break;
      const row = byId.get(id);
      if (!row) continue;
      const removed = removedBy.get(id) ?? new Set<string>();
      const original = JSON.stringify(row.offers ?? null);
      const offers: OfferRow[] = (Array.isArray(row.offers) ? (row.offers as OfferRow[]) : []).map((o) => ({ ...o }));
      const live = () => offers.filter((o) => !removed.has(o.url));
      const targets = live().filter(watchable);
      checked++;
      const now = Date.now();
      seen[id] = { t: new Date(now).toISOString(), ...(seen[id]?.so ? { so: 1 as const } : {}) };
      if (!targets.length) continue;
      const before = snapshot(live());
      const stamp = new Date(now).toISOString();
      let hits = 0;
      for (const o of targets) {
        const host = hostKey(o.url);
        const wait = (lastAt[host] ?? 0) + (HOST_GAP[host] ?? DEFAULT_HOST_GAP) - Date.now();
        if (wait > 0) await delay(wait);
        lastAt[host] = Date.now();
        // 取れなかった（429・タイムアウト・ページの形が変わった・対応していない店）ときは null。
        // 「在庫なし」「値下げなし」とは扱わず、前の値をそのまま残す（見た時刻も進めない）
        const hit = await lookupByUrl(o.url).catch(() => null);
        const s = (stats.shops[host] ??= { ok: 0, fail: 0 });
        if (!hit) { s.fail++; fail++; continue; }
        s.ok++; ok++;
        applyLookup(o, hit, stamp);
        hits++;
      }
      // 在庫の分かる販路が全部「在庫なし」なら、再入荷待ちとして早めに見る
      const known = live().filter((o) => watchable(o) && o.inStock !== undefined);
      seen[id] = { t: new Date(now).toISOString(), ...(known.length && known.every((o) => o.inStock === false) ? { so: 1 as const } : {}) };
      if (!hits) continue;
      const price = representativePrice(live(), (row.price as number | null) ?? null, removed.size > 0);
      const old = (Array.isArray(row.offers) ? row.offers : []) as OfferRow[];
      if (price === ((row.price as number | null) ?? null) && !worthWriting(old, offers, now)) { same++; continue; }
      if (!(await offersUnchanged(db, id, original))) continue; // ほかの経路が先に書いた
      const { error: upErr } = await db.from('events').update({ offers, price }).eq('id', id);
      if (upErr) continue;
      written++;
      found += (await recordChanges(db, id, before, live()).catch(() => [])).length;
    }
  }

  // 一覧から外れたもの（♡を外した・発売から30日たった）の印は捨てる
  const ids = new Set(items.map((x) => x.id));
  state.seen = Object.fromEntries(Object.entries(seen).filter(([id]) => ids.has(id)));
  const premiumAges = items.filter((x) => x.premium).map((x) => (state.seen![x.id] ? Date.now() - Date.parse(state.seen![x.id].t) : null));
  const agesKnown = premiumAges.filter((a): a is number => a !== null);
  stats.events += checked;
  stats.changes += found;
  stats.premium = premiumAges.length;
  stats.others = items.length - premiumAges.length;
  stats.premiumOldestMin = agesKnown.length ? Math.round(Math.max(...agesKnown) / MIN) : null;
  stats.premiumNever = premiumAges.length - agesKnown.length;
  if (ok > 0 || (checked > 0 && fail === 0)) stats.lastSuccessAt = new Date().toISOString();
  delete stats.error;
  state.stats = stats;
  await db.from('bot_state').upsert({ key: WATCH_KEY, value: state, updated_at: new Date().toISOString() });
  return { items: items.length, due: order.length, checked, written, same, found, ok, fail, tookMs: Date.now() - started };
}

/** 管理画面に出す様子（api/metrics.ts）。読めなければ null */
export async function priceWatchStatus(db: Db): Promise<{ watch: WatchStats | null; alerts: AlertStats | null; pendingRetry: number } | null> {
  const { data, error } = await db.from('bot_state').select('key, value').in('key', [WATCH_KEY, ALERT_KEY]);
  if (error) return null;
  const by = new Map((data ?? []).map((r) => [r.key as string, r.value as Record<string, unknown>]));
  return {
    watch: ((by.get(WATCH_KEY) as WatchState | undefined)?.stats) ?? null,
    alerts: ((by.get(ALERT_KEY) as Partial<AlertState> | undefined)?.stats) ?? null,
    pendingRetry: ((by.get(ALERT_KEY) as Partial<AlertState> | undefined)?.retry ?? []).length,
  };
}
