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

/** 条件が無い人のおまかせに出す、出来上がった条件の1つ（押すまで保存しない）。
 *  ほかの画面が渡した条件 → よく ♡ する組み合わせ → ♡ の一番多い作品の「予定ぜんぶ」（同じ数なら、今ある予定の多い作品・フォローの並びの先） */
export function firstRule({ works, liked, upcoming, given }: {
  works: { id: string }[];
  /** ♡ した予定 */
  liked: CalendarEvent[];
  /** おまかせの対象になる、これからの予定 */
  upcoming: CalendarEvent[];
  given?: AutoAddRule | null;
}): AutoAddRule | null {
  if (!works.length) return null;
  const followed = new Set(works.map((w) => w.id));
  if (given && (!given.workId || followed.has(given.workId))) return given;
  const often = suggestRules(liked, { works: followed })[0];
  if (often) return often.rule;
  const count = (list: CalendarEvent[], id: string) => list.filter((e) => e.workId === id).length;
  const [first] = works.map((w) => ({ id: w.id, liked: count(liked, w.id), upcoming: count(upcoming, w.id) }))
    .sort((a, b) => b.liked - a.liked || b.upcoming - a.upcoming);
  return { ...EMPTY_RULE, workId: first.id };
}
