import { firstRuleFor } from './autoAddSuggest';
import type { AutoAddRule } from './autoAddMatch';

// 新着を見終えた所（components/story/SwipeSummary.tsx）の「つぎの1つ」を決める材料（2027-01-02）

/** 条件を決める材料（ホームが、この回の ♡ も入れて作る） */
export type RuleSource = Omit<Parameters<typeof firstRuleFor>[0], 'works' | 'given'> & { works: { id: string; name: string }[] };

/** おまかせの条件がまだ無い人に見せる、最初の条件。決め方はおまかせの画面の箱と同じ（押した先に同じ条件が出るように） */
export function starterRule({ works, ...rest }: RuleSource): { rule: AutoAddRule; workName: string } | null {
  const rule = firstRuleFor({ works, ...rest });
  const work = works.find((w) => w.id === rule?.workId);
  return rule && work ? { rule, workName: work.name } : null;
}

/** 推しカードを1枚でも作ったか。lib/card/cards.ts と同じ所を、カードの部品を読み込まないようじかに見る */
export const hasOshiCards = (): boolean => {
  try { return ((JSON.parse(localStorage.getItem('fan_oshi_cards_v1') ?? '{}') as { cards?: unknown[] }).cards?.length ?? 0) > 0; } catch { return false; }
};
