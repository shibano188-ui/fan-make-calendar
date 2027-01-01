import type { CalendarEvent } from '../types';
import { getLike, setLike, type LikeState } from './likeStore';
import { syncNotifyWithLike } from './notifications';
import { noteArrival, dropArrival } from './calArrivals';

// ♡ を付ける・外す。画面はすぐ変えて、保存は裏で（2026-12-16 柴野）。
// ホームのカードは「♡ してすぐ戻す」ができるので、同じ予定への保存は前のものが終わってから送る
// （同時に送ると、外したはずの ♡ がサーバーに残る）。待っている間に逆の操作が来たら、古いほうは送らない

const chain = new Map<string, Promise<unknown>>();
const wanted = new Map<string, boolean>();

/** 保存できなかった時の合図（detail: { want }）。知らせは components/LikeFailToast.tsx の1か所から出す */
export const LIKE_FAIL_EVENT = 'fan-like-fail';

/** 保存できたら true。できなかったら画面の ♡ を元に戻して知らせ、false */
export function sendLike(
  e: CalendarEvent, want: boolean, likedNow: boolean,
  save: (want: boolean) => Promise<LikeState | void>,
): Promise<boolean> {
  const cur = getLike(e.id) ?? { liked: likedNow, count: e.likes ?? 0 };
  if (cur.liked !== want) setLike(e.id, { liked: want, count: Math.max(0, cur.count + (want ? 1 : -1)) });
  wanted.set(e.id, want);
  // カレンダーを開いたときに、この予定の日の点を落とす（components/board/SavedBoard.tsx）
  if (want) noteArrival(e.id); else dropArrival(e.id);
  const job = (chain.get(e.id) ?? Promise.resolve()).then(async () => {
    if (wanted.get(e.id) !== want) return true;
    // 通知は ♡ にそろえる。付ける時は許可を聞くことがあるので、保存とは別に進める。
    // 外す時は保存できてから止める（先に止めると、外せずに ♡ が戻っても、締切の通知だけ消えている）
    const notify = want ? syncNotifyWithLike(e, true).catch(() => {}) : null;
    try {
      const r = await save(want);
      if (r && wanted.get(e.id) === want) setLike(e.id, r);
      if (want) await notify;
      else if (wanted.get(e.id) === want) await syncNotifyWithLike(e, false).catch(() => {});
      return true;
    } catch {
      // もう逆の操作が来ているなら、そちらに任せる
      if (wanted.get(e.id) !== want) return true;
      const now = getLike(e.id) ?? { liked: want, count: e.likes ?? 0 };
      setLike(e.id, { liked: !want, count: Math.max(0, now.count + (want ? -1 : 1)) });
      wanted.set(e.id, !want);
      if (want) dropArrival(e.id);
      // 入らなかった ♡ の通知は止める（許可を聞き終えて入れた後に。その間に付け直していたら触らない）
      if (want) void notify?.then(() => (wanted.get(e.id) === want ? undefined : syncNotifyWithLike(e, false))).catch(() => {});
      window.dispatchEvent(new CustomEvent(LIKE_FAIL_EVENT, { detail: { want } }));
      return false;
    }
  });
  chain.set(e.id, job);
  return job;
}
