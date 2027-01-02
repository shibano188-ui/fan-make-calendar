import type { CalendarEvent } from '../types';
import { deriveStatus } from '../design/tokens';
import { getLike } from './likeStore';
import { ownDatesOf } from './ownDates';
import { readTentative } from './tentative';

// 店へ行って戻った予定の「当落・支払い・お届けの日」を、1回だけ開いておく（2027-01-03）。
// 買ったかどうかは聞かない。カレンダーとリンクの一覧から行った分は、次にその予定の詳細を開いた時に開く。
// 店を見ている間に OS がアプリを終わらせることがあるので、端末に覚える

const KEY = 'fan_shop_return';
const MAX = 300;
export const SHOP_RETURN_EVENT = 'fan-shop-return';
/** これより早く戻ったのは、見ただけ */
export const AWAY_MIN_MS = 15_000;

/** 予定の id → 店へ行った時刻。0 は、もう開いた（二度と勝手に開かない） */
type Trips = Record<string, number>;

function read(): Trips {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
function write(t: Trips): void {
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(t).slice(-MAX)))); } catch { /* 開かないだけ */ }
}

/** 店を開いた。♡ していない・日がもう入っている・まだ買えない予定は数えない（1回きりなので、見るだけの時に使い切らない） */
export function noteShopOpened(e: CalendarEvent): void {
  const t = read();
  if (t[e.id] === 0 || !(getLike(e.id)?.liked ?? e.likedByMe)) return;
  const status = deriveStatus(e);
  if (status === 'soldout' || status === 'preorder_soon' || ownDatesOf(readTentative(), e.id).length) return;
  write({ ...t, [e.id]: Date.now() });
}

/** 店から戻った。その予定の行を開くなら true。
 *  later … リンクの一覧から行った。見比べている一覧が下へ押し出されるので、その場では開かず次に開いた時に回す */
export function noteShopReturned(id: string, goneMs: number, later = false): boolean {
  const { [id]: at, ...rest } = read();
  if (!at) return false;
  if (goneMs < AWAY_MIN_MS) { write(rest); return false; }
  if (!later) window.dispatchEvent(new Event(SHOP_RETURN_EVENT));
  return true;
}

/** 行を開いてよいか。true を返すのは、1つの予定に1回だけ */
export function takeShopReturn(id: string): boolean {
  const t = read();
  if (!t[id] || Date.now() - t[id] < AWAY_MIN_MS) return false;
  write({ ...t, [id]: 0 });
  return true;
}
