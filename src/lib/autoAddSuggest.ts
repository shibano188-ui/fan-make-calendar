import { EMPTY_RULE } from './autoAdd';
import { eventCategories, AUTO_ADD_GOODS_CATEGORIES, AUTO_ADD_EVENT_CATEGORIES, type AutoAddRule } from './autoAddMatch';
import type { CalendarEvent } from '../types';

// ♡ した予定から「作品×種類」の条件を作る（2026-12-16 大型アップデート）。
// 条件を自分で組み立てるのは面倒で、どんな機能かも伝わらなかった（柴野）。
// 「放課後オービットのアクスタ」のように出来上がった条件を見せて、押すだけにする

export type RuleSuggestion = { rule: AutoAddRule; workId: string; workName: string; category: string; events: CalendarEvent[] };

/** 同じ作品の同じ種類を min 件以上 ♡ していたら、その条件を多い順に返す。もう条件に入っているものは除く */
export function suggestRules(liked: CalendarEvent[], opts: { min?: number; works?: Set<string>; have?: AutoAddRule[]; goodsOnly?: boolean }): RuleSuggestion[] {
  const cats = new Set<string>(opts.goodsOnly ? AUTO_ADD_GOODS_CATEGORIES : [...AUTO_ADD_GOODS_CATEGORIES, ...AUTO_ADD_EVENT_CATEGORIES]);
  const groups = new Map<string, RuleSuggestion>();
  for (const e of liked) {
    if (!e.workId || !e.workName || e.personal || (opts.works && !opts.works.has(e.workId))) continue;
    for (const c of eventCategories(e.category)) {
      if (!cats.has(c)) continue;
      const key = `${e.workId}|${c}`;
      const g = groups.get(key) ?? { rule: { ...EMPTY_RULE, workId: e.workId, categories: [c] }, workId: e.workId, workName: e.workName, category: c, events: [] };
      g.events.push(e);
      groups.set(key, g);
    }
  }
  return [...groups.values()]
    .filter((g) => g.events.length >= (opts.min ?? 2) && !opts.have?.some((r) => (!r.workId || r.workId === g.workId) && (!r.categories.length || r.categories.includes(g.category))))
    .sort((a, b) => b.events.length - a.events.length);
}
