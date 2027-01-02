import type { CalendarEvent } from '../types';
import { peekIndexed } from './api';
import { getLike } from './likeStore';
import { peekLikedIds } from './mineCache';
import { peekSaved } from './savedStore';
import { EXPLORE_EVENTS_KEY, getCached, loadCachedLarge } from './swrCache';

// 予定を1件、端末にある物から引く。詳細を、通信を待たずに描き始めるため（2027-01-02）。
// 返る物は、みんなの直しを重ねた後の前回の中身。画面は、届いたら getEventById（raw）の物に必ず差し替える

/** カレンダー → ホーム・探すの一覧 → この起動で開いた予定、の順に探す。どこにも無ければ null。
 *  自分の予定（personal: true）も返る（詳細の画面は無いので、呼ぶ側で /personal/<id> へ） */
export function peekEvent(id: string, userId?: string): CalendarEvent | null {
  const byId = (e: CalendarEvent) => e.id === id;
  const e = (userId ? peekSaved(userId)?.find(byId) : undefined)
    ?? getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY)?.find(byId)
    ?? peekIndexed(id);
  if (!e || e.personal) return e ?? null;
  // 一覧の控えは誰の ♡ も付いていないので、自分の ♡ を付け直す
  const liked = getLike(id)?.liked ?? (userId ? peekLikedIds(userId)?.has(id) : undefined) ?? !!e.likedByMe;
  return { ...e, likedByMe: liked };
}

/** peekEvent に、端末の大きい控え（IndexedDB。起動してまだ一覧を読んでいない時）も足した物。通知から開いた時に使う */
export async function findEvent(id: string, userId?: string): Promise<CalendarEvent | null> {
  const now = peekEvent(id, userId);
  if (now) return now;
  await loadCachedLarge<CalendarEvent[]>(EXPLORE_EVENTS_KEY);
  return peekEvent(id, userId);
}
