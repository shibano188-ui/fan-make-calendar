import { TOUR_CARDS_KEY } from './constants';

// 最初の案内のカード（components/OnboardingCards）の覚え書き。並べる順や条件の作り方は components/autoadd/tourDeck.ts
// （案内の親は起動のたびに読むので、重い物を巻き込まないようにここだけ分けてある）

/** カードの途中の覚え書き。アプリを閉じても、同じカードの続きから */
export type TourCards = {
  /** 選んだ作品（選んだ順）と、並べたカード */
  works: string[]; ids: string[] | null;
  /** もう決めたカードと、そのうち ♡ した物 */
  done: string[]; likes: string[];
  /** 人が1回でも触ったか（指の動きの手本をもう出さない） */
  touched?: boolean;
  /** 「あとで」で抜けたか */
  later?: boolean;
};
const EMPTY: TourCards = { works: [], ids: null, done: [], likes: [] };

export function loadTourCards(): TourCards {
  try { return { ...EMPTY, ...(JSON.parse(localStorage.getItem(TOUR_CARDS_KEY) ?? 'null') as Partial<TourCards> | null) }; } catch { return EMPTY; }
}
export function patchTourCards(patch: Partial<TourCards>): TourCards {
  const next = { ...loadTourCards(), ...patch };
  try { localStorage.setItem(TOUR_CARDS_KEY, JSON.stringify(next)); } catch { /* 残せなくても、この起動の間は続けられる */ }
  return next;
}

/** 覚えてある選んだ順に作品を並べる（読み直した一覧は、最後に見た順で返ってくる） */
export function inPickOrder<T extends { id: string }>(works: T[], order: string[]): T[] {
  const at = (w: T) => { const i = order.indexOf(w.id); return i < 0 ? order.length : i; };
  return [...works].sort((a, b) => at(a) - at(b));
}
