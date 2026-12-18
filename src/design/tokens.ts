// ピボット後デザインシステムの中核トークン。
// 調査（メルカリ=清潔/高密度・四角画像、Airbnb=しぼり込み、Duolingo=達成演出、Fantastical=日時）を反映。
import type { CalendarEvent } from '../types';
import { parseCategories, isGoodsSubcategory } from '../lib/constants';
import { stockHint, isStockStale } from '../lib/affiliate';
import { isBirthdayEvent } from '../lib/birthday';

export type ItemType = 'event' | 'goods';

// カテゴリ→種別の親分類（既存データの判定に使う）
const GOODS_PARENT = ['グッズ', 'グルメ', '書籍'];
const EVENT_PARENT = ['イベント', 'アニメ・映画', '誕生日', 'キャンペーン'];

/** グッズ/イベントの判定。既存データは type 列が無い/既定なのでカテゴリから導出。
 *  イベント系カテゴリを優先（POP UP等はグッズ種別が付いていてもイベント扱いで混ざりを防ぐ）。
 *  グルメで期間がある（〇日〜〇日）ものは、コラボカフェなど「行く」ものなのでイベント（2026-11-07 柴野）。
 *  期間の無いグルメ（食べ物のグッズ）はグッズのまま。日付を渡さない呼び出し（投稿画面の読み取りなど）は今までどおり */
export function deriveItemType(e: Pick<CalendarEvent, 'type' | 'category'> & Partial<Pick<CalendarEvent, 'date' | 'endDate'>>): ItemType {
  const cats = parseCategories(e.category);
  if (cats.some((c) => EVENT_PARENT.includes(c))) return 'event';
  if (cats.includes('グルメ') && e.date && e.endDate && e.endDate > e.date) return 'event';
  if (cats.some((c) => GOODS_PARENT.includes(c) || isGoodsSubcategory(c))) return 'goods';
  return e.type === 'goods' ? 'goods' : 'event';
}

export type ItemStatus =
  | 'preorder_soon'  // もうすぐ予約・受注開始 🔵
  | 'preorder'       // 予約受付中 🟠
  | 'preorder_ended' // 受付終了 ⚪
  | 'sale_soon'      // 発売前 🟣
  | 'onsale'         // 発売中・開催中 🟢
  | 'ended'          // 終了（イベント期間後）・グッズは発売日を過ぎて在庫が分からないもの ⚪
  | 'soldout';       // 売り切れ（グッズだけ。どの店も売り切れ・＋αで売り切れ）⚪
// soldout は画面で出すだけで、DB（events.sale_status）には入れない。＋αの「売り切れ」は ended として保存する
// （古い iOS の画面は soldout を知らないので、保存すると壊れる）

type StatusMeta = { color: string; goodsLabel: string; eventLabel: string };

export const STATUS: Record<ItemStatus, StatusMeta> = {
  // 呼び方は詳細の段階（stageFlow）と揃える。「締切」は締め切られる日のことなので、状態には使わない
  preorder_soon:  { color: 'var(--status-info)',     goodsLabel: '予約開始前',       eventLabel: '受付開始前' },
  preorder:       { color: 'var(--status-preorder)', goodsLabel: '予約受付中',       eventLabel: '受付中' },
  preorder_ended: { color: 'var(--status-ended)',    goodsLabel: '予約終了',         eventLabel: '受付終了' },
  sale_soon:      { color: 'var(--status-upcoming)', goodsLabel: '発売前',           eventLabel: '開催前' },
  onsale:         { color: 'var(--status-onsale)',   goodsLabel: '発売中',           eventLabel: '開催中' },
  ended:          { color: 'var(--status-ended)',    goodsLabel: '発売済み',         eventLabel: '終了' },
  soldout:        { color: 'var(--status-ended)',    goodsLabel: '売り切れ',         eventLabel: '終了' },
};

export function statusLabel(status: ItemStatus, type: ItemType = 'event'): string {
  const m = STATUS[status];
  return type === 'goods' ? m.goodsLabel : m.eventLabel;
}

export function todayStr(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 現在の状態を導出。イベントは期間後「終了」、グッズは期間後「発売済み」（ラベルで出し分け）、
 *  受注は受付後「受付終了」。受付終了日が無い場合は発売日を暗黙の締切とみなす。YYYY-MM-DD の文字列比較。 */
/** 確定していない発売日（上旬・中旬・下旬・月のみ・季節）の時期の始まりと終わり。確定した日付ならその日。
 *  代表日（上旬=5日・月のみ=末日など）は並び替え用の仮の日なので、状態や締切の判定には使わない
 *  （「10月中」の予定が10/31まで予約受付中に見えていた。本人指摘・2026-09-28） */
export function datePeriod(date: string, dateLabel?: string | null): { start: string; end: string } {
  if (!dateLabel) return { start: date, end: date };
  const y = Number(date.slice(0, 4));
  const m = date.slice(5, 7);
  const last = (yy: number, mm: string) => `${yy}-${mm}-${String(new Date(yy, Number(mm), 0).getDate()).padStart(2, '0')}`;
  switch (dateLabel) {
    case '上旬': return { start: `${y}-${m}-01`, end: `${y}-${m}-10` };
    case '中旬': return { start: `${y}-${m}-11`, end: `${y}-${m}-20` };
    case '下旬': return { start: `${y}-${m}-21`, end: last(y, m) };
    case '春頃': return { start: `${y}-03-01`, end: `${y}-05-31` };
    case '夏頃': return { start: `${y}-06-01`, end: `${y}-08-31` };
    case '秋頃': return { start: `${y}-09-01`, end: `${y}-11-30` };
    case '冬頃': return { start: `${y - 1}-12-01`, end: last(y, '02') };
    default: return { start: `${y}-${m}-01`, end: last(y, m) }; // 中（月のみ）
  }
}

type StatusFields = Pick<CalendarEvent, 'date' | 'endDate' | 'preorderStart' | 'preorderEnd' | 'type' | 'category'>
  & Partial<Pick<CalendarEvent, 'dateLabel' | 'time' | 'preorderStartTime' | 'preorderEndTime' | 'isOrderMade' | 'offers' | 'saleStatus'>>;

/** 日付だけで決める状態 */
function dateStatus(e: StatusFields, today: string): ItemStatus {
  const { date, endDate, preorderStart, preorderEnd } = e;
  const period = date ? datePeriod(date, e.dateLabel) : null;

  // 受注・予約の受付ウィンドウ。終了日未入力の受注が永遠に「受付中」にならないよう、
  // 終了日が無ければ発売（時期の始まり）を暗黙の受付締切とみなす（発売からは発売状態を優先）
  // 予約ありで予約期間の日付が空（アニメイトの商品ページに書かれていないことが多い）なら、発売の時期までは受付中とみなす
  if (preorderStart || preorderEnd || e.isOrderMade) {
    if (preorderStart && today < preorderStart) return 'preorder_soon';
    const inWindow = preorderEnd ? today <= preorderEnd : (!period || today < period.start);
    if (inWindow) return 'preorder';
    // 受付終了後: 発売・開催が始まっていればその状態へ、まだ先なら「予約終了」
    if (!period || today < period.start) return 'preorder_ended';
  }

  if (period) {
    const end = endDate && !e.dateLabel ? endDate : period.end;
    if (today < period.start) return 'sale_soon';
    if (today <= end) return 'onsale';
    return 'ended'; // 期間終了後（グッズはラベル「発売済み」）
  }

  return 'sale_soon'; // 日付未定は予定扱い
}

/** 状態。日付で決めたうえで、店がはっきり書いている在庫の表記（stockHint）があればそちらを優先する。
 *  「在庫あり」なのに発売前・予約受付中、「予約受付中」なのに発売前、と出ていた（本人指摘・2026-09-28） */
/** 店の在庫: どこかで買える／どの店も売り切れ／分からない。節目より前に取ったきりの在庫は使わない */
function stockState(e: StatusFields): 'in' | 'out' | null {
  const known = (e.offers ?? []).filter((o) => typeof o.inStock === 'boolean' && !isStockStale(e, o));
  if (!known.length) return null;
  return known.some((o) => o.inStock) ? 'in' : 'out';
}

export function deriveStatus(e: StatusFields, today = todayStr()): ItemStatus {
  const base = dateStatus(e, today);
  const goods = deriveItemType(e) === 'goods';
  // 発売日を過ぎたグッズは在庫で分ける（2026-10-02）。買える→発売中・どこも売り切れ→売り切れ・分からない→発売済み。
  // 前は日付だけで「発売済み」にしていて、今も買える在庫品（ジャンプショップなど）まで発売済みと出ていた
  if (base === 'ended') {
    if (!goods) return base;
    if (e.saleStatus === 'ended') return 'soldout';
    if (e.saleStatus === 'onsale') return 'onsale';
    const st = stockState(e);
    return st === 'in' ? 'onsale' : st === 'out' ? 'soldout' : 'ended';
  }
  // ＋αで選ばれた発売状況（ボットが確かめてから反映したもの）は、日付や店の在庫表記より優先する
  if (e.saleStatus) return goods && e.saleStatus === 'ended' ? 'soldout' : e.saleStatus;
  if (goods && base === 'onsale' && stockState(e) === 'out') return 'soldout';
  const hint = stockHint(e);
  if (hint === 'instock') return 'onsale';
  if (hint === 'preorder' && base !== 'onsale') return 'preorder';
  if (hint === 'before') return e.isOrderMade || e.preorderStart || e.preorderEnd ? 'preorder_soon' : 'sale_soon';
  return base;
}

/** 今年以外の日付には年を付ける（去年の10/5発売の在庫品が、これから発売に見えていた。2026-09-28） */
const yearPrefix = (d: string) => (d.slice(0, 4) !== todayStr().slice(0, 4) ? `${d.slice(0, 4)}/` : '');

function md(d?: string): string {
  if (!d) return '';
  const parts = d.split('-');
  return parts.length === 3 ? `${yearPrefix(d)}${Number(parts[1])}/${Number(parts[2])}` : d;
}

const SEASON_LABELS = ['春頃', '夏頃', '秋頃', '冬頃'];
/** 曖昧日付(dateLabel)を表示用に整形。上旬→"4月上旬" / 中(月のみ)→"4月" / 春頃→"春頃" */
export function formatDateLabel(date: string | undefined | null, dateLabel: string): string {
  const m = date ? Number(date.slice(5, 7)) : 0;
  const y = date && date.slice(0, 4) !== todayStr().slice(0, 4) ? `${date.slice(0, 4)}年` : '';
  if (SEASON_LABELS.includes(dateLabel)) return `${y}${dateLabel}`;
  if (dateLabel === '中') return m ? `${y}${m}月` : '月内';
  return m ? `${y}${m}月${dateLabel}` : dateLabel;
}

/** タイル/詳細に出す日付ラベルを状態に応じて出し分ける。 */
export function formatItemDate(
  e: Pick<CalendarEvent, 'date' | 'endDate' | 'time' | 'preorderStart' | 'preorderEnd' | 'type' | 'dateLabel'>,
  status: ItemStatus,
): string {
  if (status === 'preorder' || status === 'preorder_soon') {
    if (e.preorderStart && e.preorderEnd) return `受付 ${md(e.preorderStart)}〜${md(e.preorderEnd)}`;
    if (e.preorderEnd) return `受付〜${md(e.preorderEnd)}`;
    if (e.preorderStart) return `受付 ${md(e.preorderStart)}〜`;
  }
  // 曖昧日付は具体日(並び替え用)より dateLabel を優先表示
  if (e.dateLabel) {
    const prefix = e.type === 'goods' ? '発売 ' : '';
    return `${prefix}${formatDateLabel(e.date, e.dateLabel)}`;
  }
  if (e.date) {
    const period = e.endDate && e.endDate !== e.date ? `${md(e.date)}〜${md(e.endDate)}` : md(e.date);
    const prefix = e.type === 'goods' ? '発売 ' : '';
    const time = e.time ? ` ${e.time}` : '';
    return `${prefix}${period}${time}`;
  }
  return '日付未定';
}

/** 日付/時間を最大2行で返す（予約・受注＋発売・開催が両方あれば両方）。
 *  予約・受注＝「予約・受注 …」、イベント＝「開催 …」、グッズの発売＝ラベルなしで日付のみ。 */
export function itemDateLines(
  e: Pick<CalendarEvent, 'date' | 'endDate' | 'time' | 'endTime' | 'preorderStart' | 'preorderEnd' | 'preorderStartTime' | 'preorderEndTime' | 'type' | 'category' | 'dateLabel' | 'isOrderMade'>,
): string[] {
  const type = deriveItemType(e);
  const lines: string[] = [];
  // 予約・受注
  if (e.preorderStart || e.preorderEnd) {
    if (e.preorderStart && e.preorderEnd) lines.push(`予約・受注 ${md(e.preorderStart)}〜${md(e.preorderEnd)}`);
    else if (e.preorderEnd) lines.push(`予約・受注 〜${md(e.preorderEnd)}`);
    else if (e.preorderStart) lines.push(`予約・受注 ${md(e.preorderStart)}〜`);
  }
  // 発売（グッズ）・開催（イベント）・誕生日。曖昧日付は dateLabel を優先表示
  // キャラの誕生日は「開催」ではなく「誕生日」（詳細の日付の表 dateRows と同じ呼び方）
  const main = type === 'goods' ? '発売' : isBirthdayEvent(e) ? '誕生日' : '開催';
  if (e.dateLabel) {
    lines.push(`${main} ${formatDateLabel(e.date, e.dateLabel)}`);
  } else if (e.date) {
    const period = e.endDate && e.endDate !== e.date ? `${md(e.date)}〜${md(e.endDate)}` : md(e.date);
    const time = e.time ? ` ${e.time}` : '';
    lines.push(`${main} ${period}${time}`);
  }
  if (lines.length === 0) lines.push('日付未定');
  return lines;
}

// レイアウト規約（メルカリ流: 詰め・画像は四角・角丸はボタンのみ）
export const RADIUS = {
  none: '0px', // 画像は四角
  button: '10px',
  chip: '999px',
  sheet: '20px',
} as const;

export const SPACE = {
  gridGap: 8, // カード間（詰め気味）
  pagePad: 12,
} as const;

/** 予定の段階の流れ（詳細ページで横に並べ、今いる段階に色を付ける）。
 *  予約・受付のある予定は5段、無い予定は3段。グッズとイベントで呼び方を変える */
export function stageFlow(
  e: StatusFields,
  today = todayStr(),
): { steps: string[]; current: number } {
  const goods = deriveItemType(e) === 'goods';
  // 予約ありなら、予約期間の日付が空でも（アニメイトは商品ページに書かれていないことが多い）予約の段階を出す
  const hasPreorder = !!(e.preorderStart || e.preorderEnd || e.isOrderMade);
  const s = deriveStatus(e, today);
  if (hasPreorder) {
    const steps = goods
      ? ['予約開始前', '予約受付中', '予約終了', '発売中', '発売済み']
      : ['受付開始前', '受付中', '受付終了', '開催中', '終了'];
    if (s === 'soldout') steps[4] = '売り切れ';
    const at: Record<ItemStatus, number> = { preorder_soon: 0, preorder: 1, preorder_ended: 2, sale_soon: 2, onsale: 3, ended: 4, soldout: 4 };
    return { steps, current: at[s] };
  }
  const steps = goods ? ['発売前', '発売中', s === 'soldout' ? '売り切れ' : '発売済み'] : ['開催前', '開催中', '終了'];
  const at: Record<ItemStatus, number> = { preorder_soon: 0, preorder: 0, preorder_ended: 0, sale_soon: 0, onsale: 1, ended: 2, soldout: 2 };
  return { steps, current: at[s] };
}

/** 日付がまだ確かでない（未定・「9月下旬」「春頃」のような曖昧な日付）。
 *  ソース（情報源）の仕組みができたら、ソースの数・公式かどうかで判定し直す */
export function isDateUncertain(e: Pick<CalendarEvent, 'date' | 'dateLabel'>): boolean {
  return !e.date || !!e.dateLabel;
}
