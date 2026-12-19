import type { CalendarEvent } from '../../types';
import { formatDateLabel } from '../../design/tokens';

/** 「締切まであと2日」の相手の日。券の半券に出す。行く日（自分で選んだ日）と、日が決められないものは null（券は日付のまま） */
export function countFace(e: CalendarEvent, text: string | null): { word: string; day: string | null; rough?: string; time?: string } | null {
  if (!text || text.includes('行く日')) return null;
  if (text.includes('受付開始')) return e.preorderStart ? { word: '受付開始', day: e.preorderStart, time: e.preorderStartTime } : null;
  if (text.includes('締切')) return e.preorderEnd ? { word: '締切', day: e.preorderEnd, time: e.preorderEndTime } : null;
  if (text.startsWith('終了') || text === '本日まで') return e.endDate ? { word: '終了', day: e.endDate, time: e.endTime } : null;
  const word = text.includes('開催') ? '開催' : text.includes('発売') ? '発売' : null;
  if (!word || !e.date) return null;
  return e.dateLabel ? { word, day: null, rough: formatDateLabel(e.date, e.dateLabel) } : { word, day: e.date, time: e.time };
}
