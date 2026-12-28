import type { CalendarEvent } from '../types';
import { birthdayName, upcomingBirthdays } from './birthday';
import { WORK_COLORS } from './workColors';
import { todayStr } from '../design/tokens';

// ロード画面に出す「今日の誕生日」の控え（2026-12-28 柴野）。
// 待つ間に出すものなので、通信はしない。ホームが読んだ一覧からこの先の誕生日を端末に残しておき、次の起動から使う。
// 控えが無い初回・今日の人がいない日は、何も出さない

export type BirthdayPerson = { id: string; name: string; work: string; color: string; date: string; mine: boolean };

const KEY = 'fan_birthday_memo_v1';
/** 何日先まで残すか。しばらくホームを開かなくても出せるように */
const DAYS = 45;
/** フォローしていない作品は、1日にこの人数まで（全作品ぶん残すと大きくなる） */
const OTHERS_PER_DAY = 5;

/** フォローしていない作品には色を割り当てていないので、作品ごとに決まった色を選ぶ（割り当ては増やさない） */
function colorOf(workId: string, colors: Map<string, string>): string {
  const own = colors.get(workId);
  if (own) return own;
  let h = 0;
  for (const c of workId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return WORK_COLORS[h % WORK_COLORS.length];
}

export function saveBirthdayMemo(events: CalendarEvent[], followIds: Set<string>, colors: Map<string, string>): void {
  const now = new Date();
  const until = todayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAYS));
  const others = new Map<string, number>();
  const people: BirthdayPerson[] = [];
  for (const e of upcomingBirthdays(events, todayStr(now))) {
    if (e.date! > until) break;
    if (!e.workId) continue;
    const mine = followIds.has(e.workId);
    if (!mine) {
      const n = others.get(e.date!) ?? 0;
      if (n >= OTHERS_PER_DAY) continue;
      others.set(e.date!, n + 1);
    }
    people.push({ id: e.id, name: birthdayName(e.title), work: e.workName ?? '', color: colorOf(e.workId, colors), date: e.date!, mine });
  }
  try {
    const next = JSON.stringify(people);
    if (localStorage.getItem(KEY) !== next) localStorage.setItem(KEY, next);
  } catch { /* 残せない端末では出ないだけ */ }
}

/** 今日の誕生日。フォロー中の作品の人がいればその人だけ、いなければ全作品から。
 *  起動の間に見えるのは1人なので、何人かいる日は始まりの人を毎回変える */
export function todaysBirthdayPeople(): BirthdayPerson[] {
  try {
    // アプリの外枠を使わない画面（ウィジェット・共有のページ）には出さない
    if (/^\/(widget|share|web|e)(\/|$)/.test(window.location.pathname)) return [];
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const today = todayStr();
    // 起動画面が壊れるとアプリが開かなくなるので、形が違うものは捨てる
    const all = (saved as Partial<BirthdayPerson>[]).filter((p): p is BirthdayPerson =>
      !!p && p.date === today && typeof p.name === 'string' && typeof p.work === 'string' && typeof p.color === 'string');
    const mine = all.filter((p) => p.mine);
    const list = mine.length ? mine : all;
    const at = Math.floor(Math.random() * list.length);
    return [...list.slice(at), ...list.slice(0, at)].slice(0, 5);
  } catch { return []; }
}
