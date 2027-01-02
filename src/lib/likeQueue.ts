import type { CalendarEvent } from '../types';
import { getLike, setLike, type LikeState } from './likeStore';
import { syncNotifyWithLike } from './notifications';
import { noteArrival, dropArrival } from './calArrivals';
import { restorePassed } from './passed';

// ♡ を付ける・外す。画面はすぐ変えて、保存は裏で（2026-12-16 柴野）。
// ホームのカードは「♡ してすぐ戻す」ができるので、同じ予定への保存は前のものが終わってから送る
// （同時に送ると、外したはずの ♡ がサーバーに残る）。待っている間にまた押されたら、古いほうは送らない

const chain = new Map<string, Promise<unknown>>();
/** その予定で、いちばん後に押した回 */
const turn = new Map<string, number>();
/** まだ終わっていない保存の数 */
const pending = new Map<string, number>();
/** サーバーに入っていると分かっている向き。保存できなかった時は、ここへ戻す */
const sure = new Map<string, boolean>();

/** 保存できなかった時の合図（detail: { want, id }）。知らせは components/LikeFailToast.tsx の1か所から出す */
export const LIKE_FAIL_EVENT = 'fan-like-fail';

/** この予定の ♡ を保存できなかったら stop を呼ぶ（カレンダーに入った動きを止めるため。動きが終わる ms まで待つ） */
export function onLikeFail(eventId: string, ms: number, stop: () => void): void {
  const on = (e: Event) => {
    const d = (e as CustomEvent<{ want: boolean; id: string }>).detail;
    if (d.want && d.id === eventId) stop();
  };
  window.addEventListener(LIKE_FAIL_EVENT, on);
  setTimeout(() => window.removeEventListener(LIKE_FAIL_EVENT, on), ms);
}

/** 保存できたら true。できなかったら画面の ♡ を元に戻して知らせ、false */
export function sendLike(
  e: CalendarEvent, want: boolean, likedNow: boolean,
  save: (want: boolean) => Promise<LikeState | void>,
): Promise<boolean> {
  const id = e.id;
  const cur = getLike(id) ?? { liked: likedNow, count: e.likes ?? 0 };
  if (!pending.get(id)) sure.set(id, cur.liked);
  if (cur.liked !== want) setLike(id, { liked: want, count: Math.max(0, cur.count + (want ? 1 : -1)) });
  const n = (turn.get(id) ?? 0) + 1;
  turn.set(id, n);
  pending.set(id, (pending.get(id) ?? 0) + 1);
  const latest = () => turn.get(id) === n;
  // カレンダーを開いたときに、この予定の日の点を落とす（components/board/SavedBoard.tsx）
  if (want) noteArrival(id); else dropArrival(id);
  const job = (chain.get(id) ?? Promise.resolve()).then(async () => {
    if (!latest()) return true;
    // 通知は ♡ にそろえる。付ける時は許可を聞くことがあるので、保存とは別に進める。
    // 外す時は保存できてから止める（先に止めると、外せずに ♡ が戻っても、締切の通知だけ消えている）
    const notify = want ? syncNotifyWithLike(e, true).catch(() => {}) : null;
    const stopNotify = () => syncNotifyWithLike(e, false).catch(() => {});
    try {
      const r = await save(want);
      sure.set(id, want);
      if (r && latest()) setLike(id, r);
      // ♡ した予定に見送りの印を残さない（「スキップした予定」に並び、次に外した時も候補に戻らない）
      if (want && latest()) restorePassed(id);
      if (want) await notify;
      else if (latest()) await stopNotify();
      return true;
    } catch {
      // もうまた押されているなら、そちらに任せる
      if (!latest()) return true;
      // 付けるのに失敗した後で外した等、もうその向きになっている
      if (sure.get(id) === want) { if (!want) await stopNotify(); return true; }
      const now = getLike(id) ?? { liked: want, count: e.likes ?? 0 };
      setLike(id, { liked: !want, count: Math.max(0, now.count + (want ? -1 : 1)) });
      if (want) dropArrival(id);
      // 入らなかった ♡ の通知は止める（許可を聞き終えて入れた後に。その間にまた押していたら触らない）
      if (want) void notify?.then(() => (latest() ? stopNotify() : undefined));
      window.dispatchEvent(new CustomEvent(LIKE_FAIL_EVENT, { detail: { want, id } }));
      return false;
    }
  }).finally(() => { pending.set(id, (pending.get(id) ?? 1) - 1); });
  chain.set(id, job);
  return job;
}
