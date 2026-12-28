// イベントの詳細に出す、宿を探すリンク（楽天トラベル・2026-12-28）。
// 楽天のアフィリエイトIDはサーバーの環境変数にしか無いので、行き先と包み方は api/search-product の ?stay= が決める（api/_stay.ts）。
import type { CalendarEvent, EventVisit } from '../types';
import { deriveItemType, deriveStatus, todayStr } from '../design/tokens';
import { isBirthdayEvent } from './birthday';
import { PREFECTURES } from './prefectures';

/** 宿を探すリンク。これからの（開催中を含む）イベントで、都道府県が分かるときだけ。出さないときは null。
 *  泊まる日は、本人が選んだ行く日 → 開催の初日。もう始まっている・日付が曖昧なら付けない */
export function stayLink(e: CalendarEvent, visits: EventVisit[] = [], today = todayStr()): string | null {
  if (!e.prefecture || !(PREFECTURES as readonly string[]).includes(e.prefecture)) return null;
  if (deriveItemType(e) !== 'event' || isBirthdayEvent(e) || deriveStatus(e, today) === 'ended') return null;
  const visit = visits.map((v) => v.start).filter((d) => d >= today).sort()[0];
  const day = visit ?? (!e.dateLabel && e.date && e.date >= today ? e.date : null);
  // 外のブラウザで開くので、住所は必ず https から（iOS は VITE_API_BASE、Web・Android は今のページ）
  const base = (import.meta.env?.VITE_API_BASE as string | undefined) || window.location.origin;
  return `${base}/api/search-product?stay=${encodeURIComponent(e.prefecture)}${day ? `&in=${day}` : ''}`;
}
