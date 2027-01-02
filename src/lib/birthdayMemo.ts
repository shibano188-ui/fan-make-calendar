import type { CalendarEvent } from '../types';
import { BIRTHDAY_OTHERS_MAX, birthdayName, pickBirthday, upcomingBirthdays } from './birthday';
import { workColorOf } from './workColors';
import { todayStr } from '../design/tokens';

// ロード画面に出す誕生日の控え（2026-12-28 柴野）。
// 待つ間に出すものなので、通信はしない。アプリが読んだ一覧からこの先の誕生日を端末に残しておき、次の起動から使う。
// 作るのは、アプリを開いた後に1日1回（AppShell の BirthdayMemoKeeper）と、ホームを開いた時。控えが無い初回は何も出さない

export type BirthdayPerson = { id: string; name: string; work: string; color: string; date: string; mine: boolean };

const KEY = 'fan_birthday_memo_v1';
const STAMP_KEY = 'fan_birthday_memo_at';
/** 何日先まで残すか。しばらくアプリを開かなくても出せるように */
const DAYS = 45;

const stampOf = (followIds: Iterable<string>) => `${todayStr()}|${[...followIds].sort().join()}`;
/** 今日、このフォローの作品で、もう作ってあるか */
export function birthdayMemoFresh(followIds: Iterable<string>): boolean {
  try { return localStorage.getItem(STAMP_KEY) === stampOf(followIds); } catch { return true; }
}

export function saveBirthdayMemo(events: CalendarEvent[], followIds: Set<string>, colors: Map<string, string>): void {
  const now = new Date();
  const until = todayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAYS));
  const others = new Map<string, number>();
  const people: BirthdayPerson[] = [];
  let mineLater = false, othersLater = false;
  for (const e of upcomingBirthdays(events, todayStr(now))) {
    if (!e.workId) continue;
    const mine = followIds.has(e.workId);
    if (e.date! > until) {
      // その先は「次の誕生日」に使う1人ずつだけ
      if (mine ? mineLater : othersLater) continue;
      if (mine) mineLater = true; else othersLater = true;
    } else if (!mine) {
      const n = others.get(e.date!) ?? 0;
      if (n >= BIRTHDAY_OTHERS_MAX) continue;
      others.set(e.date!, n + 1);
    }
    people.push({ id: e.id, name: birthdayName(e.title), work: e.workName ?? '', color: workColorOf(colors, e.workId), date: e.date!, mine });
  }
  try {
    const next = JSON.stringify(people);
    if (localStorage.getItem(KEY) !== next) localStorage.setItem(KEY, next);
    localStorage.setItem(STAMP_KEY, stampOf(followIds));
  } catch { /* 残せない端末では出ないだけ */ }
}

/** ロード画面に出す人（ホームのパネルと同じ決まり。lib/birthday の pickBirthday）。
 *  起動の間に見えるのは1人なので、今日が何人かいる日は始まりの人を毎回変える */
export function splashBirthdayPeople(): BirthdayPerson[] {
  try {
    // アプリの外枠を使わない画面（ウィジェット・共有のページ）には出さない
    if (/^\/(widget|share|web|e)(\/|$)/.test(window.location.pathname)) return [];
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const today = todayStr();
    // 起動画面が壊れるとアプリが開かなくなるので、形が違うものは捨てる
    const all = (saved as Partial<BirthdayPerson>[]).filter((p): p is BirthdayPerson =>
      !!p && typeof p.date === 'string' && p.date >= today && typeof p.name === 'string' && typeof p.work === 'string' && typeof p.color === 'string');
    const list = pickBirthday(all, (p) => !!p.mine, today).people;
    const at = Math.floor(Math.random() * list.length);
    return [...list.slice(at), ...list.slice(0, at)].slice(0, 5);
  } catch { return []; }
}
