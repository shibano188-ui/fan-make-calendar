import type { CalendarEvent } from '../types';

// 探すの一覧を、日付が変わっても前の控えに足し引きして使うための計算だけ（2027-01-02）。
// 前は控えの鍵に期間（＝今日の日付）が入っていて、毎朝最初の1回だけ、全部（約8千件）を取り直して待っていた

/** 最近足された予定とみなす期間。発売日が過ぎていても「新着」に出る */
export const EXPLORE_RECENT_MS = 14 * 24 * 60 * 60 * 1000;
/** これより前に全部取った控えは、差分で済ませず取り直す（差分で拾えない変化が残っていても、1週間で直る） */
const FULL_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

/** 端末に残した一覧の期間・取った時刻・差分の起点（DB の updated_at）・最後に全部取った時刻・その時の直しの数 */
export type ExploreStamp = { key: string; at: number; cursor: string | null; fullAt?: number | null; edits?: EditsMark | null };
/** 一覧に重ねた直し（event_edits）の数と、いちばん新しい時刻。後から減っていれば、取り消された直しがある */
export type EditsMark = { n: number; last: string };

/** 差分で済ませてよい控えか。期間は同じか、前に進んだだけ（時計が戻った時は全部） */
export function canAdvance(stamp: ExploreStamp, key: string, now: number): boolean {
  if (!stamp.cursor) return false;
  if (stamp.fullAt && (now - stamp.fullAt > FULL_EVERY_MS || now < stamp.fullAt)) return false;
  if (stamp.key === key) return true;
  // 前の版の控え（全部取った時刻が無い）は、日付が変わった最初の1回だけ全部
  if (!stamp.fullAt) return false;
  const [from, to] = key.split('_'), [prevFrom, prevTo] = stamp.key.split('_');
  return !!prevTo && from >= prevFrom && to >= prevTo;
}

/** 前の一覧にあった予定を、今日の一覧にも残すか。
 *  ⚠️ 条件は api.ts の isExploreRow・fetchExploreEvents とそろえること（3か所）。
 *  patched: 共同編集で日付・状況を直した予定（日付では決められないので残す） */
export function keepListed(
  e: CalendarEvent, w: { from: string; to: string; today: string; now: number; labelFrom: string }, patched: boolean,
): boolean {
  if (patched) return true;
  const { from, to, today, now, labelFrom } = w;
  const start = from > today ? from : today;
  const d = e.date;
  if (!d) return false;
  if (d <= to && (e.endDate ?? d) >= start) return true;
  if (d >= start || start <= from) return false;
  if (d >= from && e.offers?.some((o) => o?.inStock === true)) return true;
  if (e.retailer?.startsWith('ブラックスター')) return true;
  if (e.preorderEnd && e.preorderEnd >= start) return true;
  if (e.dateLabel && d >= labelFrom) return true;
  // createdAt は、再入荷して14日以内の予定では再入荷した日時になっている（api.ts の restockFields）
  return !!e.createdAt && Date.parse(e.createdAt) >= now - EXPLORE_RECENT_MS;
}

/** 取り直す予定: 再入荷から14日を過ぎた物（createdAt が再入荷した日時のままなので、投稿した日時に戻す） */
export const restockEnded = (e: CalendarEvent, now: number): boolean => !!e.restockedAt && Date.parse(e.restockedAt) < now - EXPLORE_RECENT_MS;

/** 覚えた時より直しが減っているか（取り消された直しは、差分では拾えない） */
export const editsRemoved = (mark: EditsMark | null | undefined, createdAts: string[]): boolean =>
  !!mark && createdAts.filter((at) => at <= mark.last).length < mark.n;
export function markEdits(createdAts: string[]): EditsMark {
  return { n: createdAts.length, last: createdAts.reduce((a, b) => (a > b ? a : b), '') };
}
