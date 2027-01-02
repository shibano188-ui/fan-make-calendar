import { firstRuleFor } from './autoAddSuggest';
import type { AutoAddRule } from './autoAddMatch';

// 新着を見終えた所（components/story/SwipeSummary.tsx）の「つぎの1つ」を決める材料（2027-01-02）

/** 条件を決める材料（ホームが、この回の ♡ も入れて作る） */
export type RuleSource = Omit<Parameters<typeof firstRuleFor>[0], 'works' | 'given'> & { works: { id: string; name: string }[] };

/** おまかせの条件がまだ無い人に見せる、最初の条件。決め方はおまかせの画面の箱と同じ（押した先に同じ条件が出るように）。
 *  workName が null なら「フォロー中の作品」ぜんぶの条件 */
export function starterRule({ works, ...rest }: RuleSource): { rule: AutoAddRule; workName: string | null } | null {
  const rule = firstRuleFor({ works, ...rest });
  if (!rule) return null;
  const workName = rule.workId ? works.find((w) => w.id === rule.workId)?.name : null;
  return workName === undefined ? null : { rule, workName };
}

/** 推しカードを1枚でも作ったか。lib/card/cards.ts と同じ所を、カードの部品を読み込まないようじかに見る */
export const hasOshiCards = (): boolean => {
  try { return ((JSON.parse(localStorage.getItem('fan_oshi_cards_v1') ?? '{}') as { cards?: unknown[] }).cards?.length ?? 0) > 0; } catch { return false; }
};
