import type { CalendarEvent } from '../types';
import { getLike, type LikeState } from './likeStore';
import { sendLike } from './likeQueue';
import { cancelForEvent, scheduleForEvent } from './notifications';
import { isNotifyActive, isNotifyOn, loadMutedEventIds, setMutedEventId, setNotifyOn } from './constants';
import { isPremiumCached } from './premium';
import { passEvent, restorePassed } from './passed';
import { updateSaved } from './savedStore';

type Save = (want: boolean) => Promise<LikeState | void>;
type Toast = (message: string, type?: 'success' | 'error', action?: { label: string; onClick: () => void }) => void;

/** 外した予定が戻った時の合図（detail: 戻った予定）。開いているカレンダー（pages/Saved.tsx）が行を戻す */
export const LIKE_BACK_EVENT = 'fan-like-back';

/** 「元に戻す」が出ている長さ（ui/Toast.tsx） */
const UNDO_MS = 4500;
/** 外したばかりの予定と、外す前の形への戻し方 */
const undos = new Map<string, { at: number; back: () => void }>();

/** 外したばかりか。外す保存の途中で読んだ一覧に、まだ残っていることがある */
export function justUnliked(id: string): boolean {
  const u = undos.get(id);
  // カードやおまかせで、もう付け直していることがある
  return !!u && Date.now() - u.at < UNDO_MS && !getLike(id)?.liked;
}

/** ♡ を外して（＝カレンダーから外して）「元に戻す」を出す。カレンダーの行・予定の詳細・カードで同じ（2027-01-02）。
 *  保存は sendLike に任せるので、失敗の知らせと戻しもそちらが出す。外せたら true。
 *  e には回・行く日も入れて渡す（戻した時に通知を組み直すため）。
 *  userId … カレンダーの控えにも映す。pass … おまかせの候補やホームのカードで、もう一度聞かない（探す・詳細には出る） */
export function unlikeWithUndo(e: CalendarEvent, save: Save, toast: Toast, { userId, pass = false }: { userId?: string; pass?: boolean } = {}): Promise<boolean> {
  // ♡ を外すと通知の印も消えるので、戻す時のために覚えておく
  const bell = isNotifyOn(e.id), muted = loadMutedEventIds().has(e.id);
  const passing = pass && !e.personal;
  const putBack = () => {
    undos.delete(e.id);
    if (passing) restorePassed(e.id);
    const row: CalendarEvent = { ...e, likedByMe: true, likes: getLike(e.id)?.count ?? e.likes };
    if (userId) updateSaved(userId, (list) => (list.some((x) => x.id === e.id) ? list : [...list, row]));
    window.dispatchEvent(new CustomEvent(LIKE_BACK_EVENT, { detail: row }));
  };
  const back = () => {
    // ♡ で勝手に ON になる人・ならない人がいるので、印を外す前の形へそろえてから、ベルと同じ決め方で組み直す
    if (isNotifyOn(e.id) !== bell) setNotifyOn(e.id, bell);
    setMutedEventId(e.id, muted);
    void (isNotifyActive(e.id, isPremiumCached()) ? scheduleForEvent(e) : cancelForEvent(e.id, e.schedules?.map((s) => s.id))).catch(() => {});
    putBack();
  };
  undos.set(e.id, { at: Date.now(), back });
  if (passing) passEvent(e.id);
  if (userId) updateSaved(userId, (list) => list.filter((x) => x.id !== e.id));
  const off = sendLike(e, false, true, save).then((ok) => { if (!ok) putBack(); return ok; });
  toast('カレンダーから外しました', 'success', {
    label: '元に戻す',
    onClick: async () => {
      if (!(await off) || !(await sendLike(e, true, false, save))) return;
      back();
      toast('カレンダーに戻しました');
    },
  });
  return off;
}

/** ♡ を付ける。外したばかりの予定なら「元に戻す」と同じ（出ている知らせも消す）。保存できたら true */
export function likeAgain(e: CalendarEvent, save: Save, toast: Toast): Promise<boolean> {
  const u = justUnliked(e.id) ? undos.get(e.id) : undefined;
  if (u) toast('');
  return sendLike(e, true, false, save).then((ok) => { if (ok) u?.back(); return ok; });
}
