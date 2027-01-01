import type { Work } from './api';
import { getCached, setCached } from './swrCache';

// 自分の ♡ の id と、フォロー中の作品の控え。画面を開いた瞬間に「入れてあるか・フォローしているか」を出すため（2027-01-02）。
// 書くのは api.ts（読めた所・書けた所）だけ。画面は peek で読む。null は「まだ分からない」で、「無い」ではない

const followsKey = (userId: string) => `follows:${userId}`;
const likedKey = (userId: string) => `liked:${userId}`;

/** この起動でフォロー・解除した分。控えの一覧は作品の名前が要るので、読み直すまではこちらで答える */
const turned = new Map<string, boolean>();
const turnKey = (userId: string, workId: string) => `${userId} ${workId}`;

/** フォロー中の作品（前に読めた時の物） */
export function peekFollows(userId: string): Work[] | null {
  return getCached<Work[]>(followsKey(userId)) ?? null;
}

/** この作品をフォローしているか */
export function peekFollowing(userId: string, workId: string): boolean | null {
  return turned.get(turnKey(userId, workId)) ?? peekFollows(userId)?.some((w) => w.id === workId) ?? null;
}

/** ♡ した予定の id（前に読めた時の物に、その後押した分を足し引きした物） */
export function peekLikedIds(userId: string): Set<string> | null {
  const ids = getCached<string[]>(likedKey(userId));
  return ids ? new Set(ids) : null;
}

export function keepFollows(userId: string, works: Work[]): void {
  for (const k of [...turned.keys()]) if (k.startsWith(`${userId} `)) turned.delete(k);
  setCached(followsKey(userId), works);
}

export function keepLikedIds(userId: string, ids: Iterable<string>): void {
  setCached(likedKey(userId), [...ids]);
}

export function noteFollow(userId: string, workId: string, on: boolean): void {
  turned.set(turnKey(userId, workId), on);
  const works = peekFollows(userId);
  if (!on && works?.some((w) => w.id === workId)) setCached(followsKey(userId), works.filter((w) => w.id !== workId));
}

/** 控えが無ければ何もしない（一部だけの控えを作らない） */
export function noteLikes(userId: string, eventIds: string[], on: boolean): void {
  const ids = peekLikedIds(userId);
  if (!ids || eventIds.every((id) => ids.has(id) === on)) return;
  for (const id of eventIds) { if (on) ids.add(id); else ids.delete(id); }
  keepLikedIds(userId, ids);
}
