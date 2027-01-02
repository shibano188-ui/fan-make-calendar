import type { CalendarEvent } from '../types';
import type { LikeState } from './likeStore';
import { sendLike } from './likeQueue';
import { cancelForEvent, scheduleForEvent } from './notifications';
import { isNotifyActive, isNotifyOn, loadMutedEventIds, setMutedEventId, setNotifyOn } from './constants';
import { isPremiumCached } from './premium';

/** ♡ を外して（＝カレンダーから外して）「元に戻す」を出す。字はカレンダーの行（pages/Saved.tsx の onRemove）と同じ（2027-01-02）。
 *  保存は sendLike に任せるので、失敗の知らせと戻しもそちらが出す。外せたら true。
 *  e には回・行く日も入れて渡す（戻した時に通知を組み直すため） */
export function unlikeWithUndo(
  e: CalendarEvent, save: (want: boolean) => Promise<LikeState | void>,
  toast: (message: string, type?: 'success' | 'error', action?: { label: string; onClick: () => void }) => void,
): Promise<boolean> {
  // ♡ を外すと通知の印も消えるので、戻す時のために覚えておく
  const bell = isNotifyOn(e.id), muted = loadMutedEventIds().has(e.id);
  const off = sendLike(e, false, true, save);
  toast('カレンダーから外しました', 'success', {
    label: '元に戻す',
    onClick: async () => {
      if (!(await off) || !(await sendLike(e, true, false, save))) return;
      // ♡ で勝手に ON になる人・ならない人がいるので、印を外す前の形へそろえてから、ベルと同じ決め方で組み直す
      if (isNotifyOn(e.id) !== bell) setNotifyOn(e.id, bell);
      setMutedEventId(e.id, muted);
      void (isNotifyActive(e.id, isPremiumCached()) ? scheduleForEvent(e) : cancelForEvent(e.id, e.schedules?.map((s) => s.id))).catch(() => {});
      toast('カレンダーに戻しました');
    },
  });
  return off;
}
