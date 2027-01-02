import { useSyncExternalStore } from 'react';

// 「起動して最初に見た画面から、ほかのタブへ移ったか」を知る1か所（2027-01-02）。
// 今日の予定を見に来た人を止めない。更新の知らせ・アンケート・ホームの自動のプレミアムの案内は、ここが「移った」になってから、
// カレンダー以外のタブで出す。1回の起動にかぶせる物は、合わせて1つまで

type Overlay = 'news' | 'update' | 'survey' | 'paywall';

export const CALENDAR = '/saved';
const TABS = ['/', '/auto-add', '/explore', '/mypage'];

let first: string | null = null;
let left = false;
let overlay: Overlay | null = null;
let fromNotice = false;
const listeners = new Set<() => void>();
const setLeft = (v: boolean) => { if (left !== v) { left = v; listeners.forEach((f) => f()); } };

/** 画面が替わるたびに App.tsx から呼ぶ。
 *  起動の絵が出ている間の移動と、置き換え（通知の行き先へ送る・?story= を消すなど）は、人が移ったのではないので、最初の画面を付け替えるだけ。
 *  予定の詳細などを見て戻っただけ・カレンダーへ来ただけも、移ったと数えない（締切を確かめている途中） */
export function noteScreen(pathname: string, replaced: boolean): void {
  if (left || pathname === first) return;
  if (first === null || replaced || pathname === CALENDAR || document.querySelector('[data-launch-splash]')) { first = pathname; return; }
  if (!TABS.includes(pathname)) return;
  setLeft(true);
  fromNotice = false;
}

/** 通知を押した時に、行き先へ移る前に呼ぶ。起動し直したのと同じに扱う（アプリを開いたまま押した時も） */
export function noteNotice(path: string): void {
  first = path.split('?')[0];
  fromNotice = true;
  setLeft(false);
}

export const leftFirstScreen = (): boolean => left;
/** まだ最初の画面にいるか（そこから移っていない） */
export const onFirstScreen = (pathname: string): boolean => !left && pathname === first;

/** 通知で開いてから初めて出るカレンダーか（起動した時と同じ、週の帯から始める）。見せたら clear を呼ぶ */
export const calendarFromNotice = (): boolean => fromNotice;
export const clearCalendarFromNotice = (): void => { fromNotice = false; };

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useLeftFirstScreen = (): boolean => useSyncExternalStore(subscribe, leftFirstScreen, () => false);

/** この起動でかぶせる1つを取る。もう取られていれば false（次の起動へ回す） */
export function takeOverlay(who: Overlay): boolean {
  if (overlay) return false;
  overlay = who;
  return true;
}
