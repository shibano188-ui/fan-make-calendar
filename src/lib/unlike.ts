import type { CalendarEvent } from '../types';
import type { useToast } from '../components/ui/Toast';
import { isNotifyOn, loadMutedEventIds, setMutedEventId, setNotifyOn } from './constants';
import type { LikeState } from './likeStore';
import { sendLike } from './likeQueue';
import { cancelForEvent, scheduleForEvent } from './notifications';
import { isPremiumCached } from './premium';

/** ♡ を外し、「元に戻す」を出す（カレンダーで左へ払った時と同じ言葉）。戻した時は、通知も外す前の形に。
 *  保存できなかった時の知らせと戻しは sendLike がする。e には回・行く日も入れて渡す（通知を組み直すため） */
export function unlikeWithUndo(e: CalendarEvent, save: (want: boolean) => Promise<LikeState | void>, toast: ReturnType<typeof useToast>): Promise<boolean> {
  const notifyWas = isNotifyOn(e.id);
  const mutedWas = loadMutedEventIds().has(e.id);
  const gone = sendLike(e, false, true, save);
  toast('カレンダーから外しました', 'success', {
    label: '元に戻す',
    onClick: async () => {
      if (!(await gone) || !(await sendLike(e, true, false, save))) return;
      // ♡ で勝手に ON になる人・ならない人がいるので、外す前の形へそろえる
      if (!mutedWas && (notifyWas || isPremiumCached())) {
        if (notifyWas) setNotifyOn(e.id, true);
        await scheduleForEvent(e).catch(() => {});
      } else {
        if (mutedWas) setMutedEventId(e.id, true);
        setNotifyOn(e.id, notifyWas);
        await cancelForEvent(e.id, e.schedules?.map((s) => s.id)).catch(() => {});
      }
      toast('カレンダーに戻しました');
    },
  });
  return gone;
}
