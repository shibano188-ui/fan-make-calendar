// 場面ごとのヒント（components/Hints.tsx）を見たかどうかと、今日もう1つ出したか（1日に出すのは1つ・2026-12-16）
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

// 最初の案内（OnboardingTour）を終えた日。投稿の声かけ（post/PostNudge）はこの日には出さない
const TOUR_DAY_KEY = 'fan_tour_done_day';
export function markTourDoneToday(): void {
  try { localStorage.setItem(TOUR_DAY_KEY, today()); } catch { /* 覚えられなければ出す側 */ }
}
export function tourDoneToday(): boolean {
  try { return localStorage.getItem(TOUR_DAY_KEY) === today(); } catch { return false; }
}
