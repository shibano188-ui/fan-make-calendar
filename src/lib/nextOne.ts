import type { CalendarEvent } from '../types';
import { deriveStatus, todayStr } from '../design/tokens';
import { EMPTY_RULE } from './autoAdd';
import { suggestRules } from './autoAddSuggest';
import type { AutoAddRule } from './autoAddMatch';

// 新着を見終えた所（components/story/SwipeSummary.tsx）の「つぎの1つ」を決める材料（2027-01-02）

/** おまかせの条件がまだ無い人に見せる、最初の条件。よく ♡ する作品×種類、無ければ作品1つの予定ぜんぶ */
export function starterRule(
  items: CalendarEvent[], follows: { id: string; name: string }[], likedIds: Set<string>, isHidden: (e: CalendarEvent) => boolean,
): { rule: AutoAddRule; workName: string } | null {
  if (!follows.length) return null;
  const liked = items.filter((e) => likedIds.has(e.id));
  // おまかせの画面のすすめ（pages/AutoAdd.tsx の ideas）と同じ呼び方。違う条件をすすめないように
  const best = suggestRules(liked, { works: new Set(follows.map((w) => w.id)) })[0];
  if (best) return { rule: best.rule, workName: best.workName };
  // ♡ が一番多い作品。♡ が無ければ、これからの予定が一番多い作品（同じ数ならフォローの並び順）
  const most = (list: CalendarEvent[]) => {
    const n = new Map<string, number>();
    for (const e of list) if (e.workId) n.set(e.workId, (n.get(e.workId) ?? 0) + 1);
    return follows.reduce((a, w) => ((n.get(w.id) ?? 0) > (n.get(a.id) ?? 0) ? w : a));
  };
  const today = todayStr();
  const followed = new Set(follows.map((w) => w.id));
  const mine = liked.filter((e) => e.workId && followed.has(e.workId));
  const work = most(mine.length ? mine : items.filter((e) => !isHidden(e) && deriveStatus(e, today) !== 'ended'));
  return { rule: { ...EMPTY_RULE, workId: work.id }, workName: work.name };
}

/** 推しカードを1枚でも作ったか。Hints.tsx と同じ所を読む（カードの部品を読み込まないよう、じかに見る） */
export const hasOshiCards = (): boolean => {
  try { return ((JSON.parse(localStorage.getItem('fan_oshi_cards_v1') ?? '{}') as { cards?: unknown[] }).cards?.length ?? 0) > 0; } catch { return false; }
};
