import type { CalendarEvent } from '../types';
import { getLike } from './likeStore';
import { onLikeFail } from './likeQueue';
import { updateSaved } from './savedStore';

/** 見終えた所からカレンダーへ移る前に、♡ した予定をカレンダーの控えに足す（取り直しが届くまで、入れた予定が並ばなかった。2027-01-02）。
 *  保存できなかった分は入れない。まだ保存の途中で、後から失敗した分は外す。控えが無い端末では何もしない */
export function keepLiked(userId: string, events: CalendarEvent[]): void {
  const liked = events.filter((e) => getLike(e.id)?.liked);
  updateSaved(userId, (list) => {
    const add = liked.filter((e) => !list.some((x) => x.id === e.id));
    for (const e of add) onLikeFail(e.id, 60_000, () => updateSaved(userId, (l) => l.filter((x) => x.id !== e.id)));
    return [...list, ...add.map((e) => ({ ...e, likedByMe: true }))];
  });
}
