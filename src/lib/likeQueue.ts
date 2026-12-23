import type { CalendarEvent } from '../types';
import { getLike, setLike, type LikeState } from './likeStore';
import { syncNotifyWithLike } from './notifications';
import { noteArrival, dropArrival } from './calArrivals';

// ♡ を付ける・外す。画面はすぐ変えて、保存は裏で（2026-12-16 柴野）。
// ホームのカードは「♡ してすぐ戻す」ができるので、同じ予定への保存は前のものが終わってから送る
// （同時に送ると、外したはずの ♡ がサーバーに残る）。待っている間に逆の操作が来たら、古いほうは送らない

const chain = new Map<string, Promise<unknown>>();
const wanted = new Map<string, boolean>();

/** 保存できたら true。できなかったら画面の ♡ を元に戻して false */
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
    // 通知は ♡ にそろえる（外したら止まる）。許可を聞くことがあるので、保存とは別に進める
    const notify = syncNotifyWithLike(e, want).catch(() => {});
    try {
      const r = await save(want);
      if (r && wanted.get(e.id) === want) setLike(e.id, r);
      await notify;
      return true;
    } catch {
      // もう逆の操作が来ているなら、そちらに任せる
      if (wanted.get(e.id) !== want) return true;
      const now = getLike(e.id) ?? { liked: want, count: e.likes ?? 0 };
      setLike(e.id, { liked: !want, count: Math.max(0, now.count + (want ? -1 : 1)) });
      wanted.set(e.id, !want);
      if (want) dropArrival(e.id);
      // 入らなかった ♡ の通知は止める
      if (want) void syncNotifyWithLike(e, false).catch(() => {});
      return false;
    }
  });
  chain.set(e.id, job);
  return job;
}
