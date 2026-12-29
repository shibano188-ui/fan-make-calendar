// 投稿の案内（components/post/PostGuide）を見たか・声かけ（components/post/PostNudge）を何回出したかの覚え書き。
// ヒント（Hints.tsx・起動で読む）も見るので、画面の部品を巻き込まないようにここだけ分けてある
import { ONBOARDING_KEY } from './constants';
import { tourDoneToday } from './hintsSeen';

const GUIDE_KEY = 'fan_post_guide_seen';
export function postGuideSeen(): boolean {
  try { return localStorage.getItem(GUIDE_KEY) === '1'; } catch { return true; }
}
export function markPostGuideSeen(): void {
  try { localStorage.setItem(GUIDE_KEY, '1'); } catch { /* 覚えられなければ次も出る */ }
}

const STATE_KEY = 'fan_post_nudge';
export const POST_NUDGE_MAX = 2;

type NudgeState = { n: number; next: number };
export function loadPostNudge(): NudgeState {
  try {
    const v = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null') as NudgeState | null;
    if (v && typeof v.n === 'number' && typeof v.next === 'number') return v;
  } catch { /* 初めて */ }
  return { n: 0, next: 0 };
}
export function savePostNudge(s: NudgeState): void {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* この起動の間だけ */ }
}

/** 今日、声をかける番か。この間は、急がないヒント（Hints.tsx）が待つ。
 *  最初の案内を終えた日だけ待つ。ほかは日を待たない（2026-12-29 柴野「何回も開いてくれるかは分からない。すぐ表示」） */
export function postNudgeDue(): boolean {
  let onboarded = false;
  try { onboarded = localStorage.getItem(ONBOARDING_KEY) === '1'; } catch { /* 出さない */ }
  const s = loadPostNudge();
  return onboarded && !postGuideSeen() && s.n < POST_NUDGE_MAX && Date.now() >= s.next && !tourDoneToday();
}
