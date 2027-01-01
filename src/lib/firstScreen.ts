import { useSyncExternalStore } from 'react';

// 「起動して最初に見た画面から、ほかの画面へ移ったか」を知る1か所（2027-01-02）。
// 起動して最初のカレンダーには、何もかぶせない（今日の予定を見に来た人を止めない）。更新の知らせ・アンケート・
// ホームの自動のプレミアムの案内は、ここが「移った」になってから出す。1回の起動にかぶせる物は、合わせて1つまで

type Overlay = 'news' | 'update' | 'survey' | 'paywall';

let first: string | null = null;
let left = false;
let overlay: Overlay | null = null;
const listeners = new Set<() => void>();

/** 画面が替わるたびに App.tsx から呼ぶ。
 *  起動の絵が出ている間の移動と、置き換え（通知の行き先へ送る・?story= を消すなど）は、人が移ったのではないので、最初の画面を付け替えるだけ */
export function noteScreen(pathname: string, replaced: boolean): void {
  if (left || pathname === first) return;
  if (first === null || replaced || document.querySelector('[data-launch-splash]')) { first = pathname; return; }
  left = true;
  const fs = [...listeners];
  listeners.clear();
  fs.forEach((f) => f());
}

export const leftFirstScreen = (): boolean => left;

/** 移った時に1回呼ぶ。もう移っていればすぐ呼ぶ。戻り値で外す */
export function onLeftFirstScreen(f: () => void): () => void {
  if (left) { f(); return () => {}; }
  listeners.add(f);
  return () => { listeners.delete(f); };
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useLeftFirstScreen = (): boolean => useSyncExternalStore(subscribe, leftFirstScreen, () => false);

/** この起動でかぶせる1つを取る。もう取られていれば false（次の起動へ回す） */
export function takeOverlay(who: Overlay): boolean {
  if (overlay) return false;
  overlay = who;
  return true;
}
