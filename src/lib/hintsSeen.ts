// 場面ごとのヒント（components/Hints.tsx）を見たかどうかと、今日もう1つ出したか（1日に出すのは1つ・2026-12-16）
import { ONBOARDING_KEY } from './constants';

const SEEN_KEY = 'fan_hints_seen';

export function loadHintsSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}

export function markHintsSeen(...ids: string[]): void {
  const s = loadHintsSeen();
  ids.forEach((id) => s.add(id));
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s])); } catch { /* この起動の間だけ覚える */ }
}

const DAY_KEY = 'fan_hint_day';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

/** 今日はもうヒントを出したか */
export function hintShownToday(): boolean {
  try { return localStorage.getItem(DAY_KEY) === today(); } catch { return true; }
}

export function markHintShownToday(): void {
  try { localStorage.setItem(DAY_KEY, today()); } catch { /* 覚えられなければ出さない側に倒してある */ }
}

// 下のバーの「探す」が「おまかせ」に替わる（2026-12-28）前から使っている人か。「探すのは、ここから」はこの人たちにだけ出す。
// 替わった版を初めて開いたときに、最初の案内を終えていればその時刻、まだなら 0 を1回だけ書く。
// 替わって最初の起動から数える（2026-12-29。前は最初の起動だけ 0 を返し、その日のホームで「探すのは、ここから」が出なかった）
const BEFORE_KEY = 'fan_before_omakase';
const before = ((): number => {
  try {
    let v = localStorage.getItem(BEFORE_KEY);
    if (v === null) localStorage.setItem(BEFORE_KEY, v = localStorage.getItem(ONBOARDING_KEY) ? String(Date.now()) : '0');
    return Number(v) || 0;
  } catch { return 0; }
})();
export const usedBeforeOmakase = (): boolean => before > 0;
/** 替わった版を初めて開いてから、日付がいくつ変わったか（その日は 0）。替わる前からの人だけが使う */
export const daysSinceOmakase = (): number => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(before).setHours(0, 0, 0, 0)) / 86400000);

// 最初の案内（OnboardingTour）を終えた日と、更新の知らせ（AppNews）を出した日。投稿の声かけ（post/PostNudge）はこの日には出さない
const TOUR_DAY_KEY = 'fan_tour_done_day';
export function markTourDoneToday(): void {
  try { localStorage.setItem(TOUR_DAY_KEY, today()); } catch { /* 覚えられなければ出す側 */ }
}
export function tourDoneToday(): boolean {
  try { return localStorage.getItem(TOUR_DAY_KEY) === today(); } catch { return false; }
}
const NEWS_DAY_KEY = 'fan_news_day';
export function markNewsShownToday(): void {
  try { localStorage.setItem(NEWS_DAY_KEY, today()); } catch { /* 覚えられなければ出す側 */ }
}
export function newsShownToday(): boolean {
  try { return localStorage.getItem(NEWS_DAY_KEY) === today(); } catch { return false; }
}
