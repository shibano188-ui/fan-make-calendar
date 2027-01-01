import type { CalendarEvent } from '../types';
import { todayStr } from '../design/tokens';
import { leftFirstScreen } from './firstScreen';
import { peekSaved } from './savedStore';

/** 今日が締切か受付開始の予定があるか。見方はカレンダーの行（board/boardModel の momentsOf の 〆・受）と同じ
 *  （あちらは起動で読む束に入れたくないので、ここに小さく持つ） */
function dueToday(events: CalendarEvent[], today: string): boolean {
  return events.some((e) => {
    // 自分の予定は、当日と同じ日の締切・受付を分けて出さない
    if (e.personal) return e.date !== today && (e.preorderStart === today || e.preorderEnd === today);
    const pre = (e.schedules ?? []).filter((s) => s.kind === 'preorder');
    return pre.length ? pre.some((s) => s.start === today || s.end === today) : e.preorderStart === today || e.preorderEnd === today;
  });
}

/** 起動して最初のカレンダーで、今日に締切か受付開始がある日か。下に浮く帯（ヒント・投稿の声かけ）は、その行に重なるので出さない。
 *  ほかの画面、または一度移って戻ったカレンダーでは、その日のうちに出る */
export const coversDueToday = (pathname: string, userId: string): boolean =>
  !leftFirstScreen() && pathname === '/saved' && dueToday(peekSaved(userId) ?? [], todayStr());
