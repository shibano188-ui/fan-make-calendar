import type { CalendarEvent } from '../types';
import { datePeriod, deriveItemType, deriveStatus, formatDateLabel } from '../design/tokens';
import { isBirthdayEvent } from './birthday';
import { daysBetween } from './relativeDay';

// ホームの「イベント」（2026-12-28 柴野）。フォロー中の作品のイベントを近い順に。誕生日は別のパネルに出すので外す。
// フォロー中だけで足りない分は、ほかの作品のイベントで埋める（イベントのある作品は少なく、出ない人が多かった）

/** ホームに並べる数 */
export const HOME_EVENTS = 2;

/** 終わりまでがこの日数以内なら、これから始まるものより先に出す（行ける日が残り少ない） */
const CLOSING_DAYS = 14;

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

function period(e: CalendarEvent): { start: string; end: string } {
  return e.dateLabel ? datePeriod(e.date!, e.dateLabel) : { start: e.date!, end: e.endDate && e.endDate > e.date! ? e.endDate : e.date! };
}

/** 近い順: もうすぐ終わる開催中 → 始まる日・終わる日の近いもの。
 *  何か月も続くものを先頭に固定すると、2件の枠がずっと同じ予定で埋まる */
export function nearEvents(events: CalendarEvent[], today: string): CalendarEvent[] {
  return events
    .filter((e) => {
      if (!e.date || deriveItemType(e) !== 'event' || isBirthdayEvent(e) || period(e).end < today) return false;
      const st = deriveStatus(e, today);
      return st !== 'ended' && st !== 'soldout';
    })
    .map((e) => {
      const { start, end } = period(e);
      const on = start <= today;
      const days = daysBetween(today, on ? end : start);
      return { e, days, first: on && !e.dateLabel && days <= CLOSING_DAYS };
    })
    .sort((a, b) => Number(b.first) - Number(a.first) || a.days - b.days)
    .map((x) => x.e);
}

/** ホームに出すイベント。rest は「+◯件」の数。押した先の探すはフォロー中の作品だけなので、ほかの作品の残りは数えない */
export function homeEvents(events: CalendarEvent[], followIds: Set<string>, today: string): { shown: CalendarEvent[]; rest: number } {
  const isMine = (e: CalendarEvent) => !!e.workId && followIds.has(e.workId);
  const own = nearEvents(events.filter(isMine), today);
  const others = own.length < HOME_EVENTS ? nearEvents(events.filter((e) => !!e.workId && !isMine(e)), today) : [];
  return { shown: [...own, ...others].slice(0, HOME_EVENTS), rest: Math.max(0, own.length - HOME_EVENTS) };
}

/** 行の右に出す日付。main が大きい字・sub がその下。days があれば「あと◯日」の数字を大きく出す */
export function eventWhen(e: CalendarEvent, today: string): { main: string; days?: number; sub?: string; soon?: boolean } {
  // 幅が狭いので、ほかの行と同じく年は付けない（「2027年1月上旬」→「1月上旬」）
  if (e.dateLabel) return { main: formatDateLabel(e.date, e.dateLabel).replace(/^\d{4}年/, '') };
  const { start, end } = period(e);
  if (start > today) {
    const n = daysBetween(today, start);
    return { main: n === 1 ? '明日' : `あと${n}日`, days: n === 1 ? undefined : n, sub: end > start ? `${md(start)}〜${md(end)}` : md(start) };
  }
  if (start === end) return { main: '今日', sub: e.time || md(start) };
  const left = daysBetween(today, end);
  if (left <= 3) return { main: '開催中', sub: left === 0 ? '今日まで' : left === 1 ? '明日まで' : `あと${left}日で終了`, soon: true };
  return { main: '開催中', sub: `〜${md(end)}` };
}
