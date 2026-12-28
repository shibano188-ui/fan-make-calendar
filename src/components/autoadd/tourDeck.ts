import { eventCategories, eventKind, matchesRule, type AutoAddRule } from '../../lib/autoAddMatch';
import { buildCatchUpGroup } from '../../lib/story';
import { displayImageUrls } from '../../lib/image';
import { blankDraft, eventsInWorks, EVENT_CHOICES, GOODS_CHOICES } from './ruleDraft';
import type { CalendarEvent } from '../../types';

// 最初の案内のカード（OnboardingCards）を並べる順（2026-12-28）。画面は触らない

/** 並べるカードの上限。♡ を3つで次へ進むので、選り好みしても足りて、全部払っても長くない数 */
export const DECK_MAX = 12;
/** ♡ がこの数になったら次へ */
export const LIKES_GOAL = 3;

/** 種類（細かいほう）。「グッズ」「イベント」は広いので、ほかに無いときだけ */
function kindsOf(e: CalendarEvent): string[] {
  const known = eventCategories(e.category).filter((c) => GOODS_CHOICES.includes(c) || EVENT_CHOICES.includes(c));
  const fine = known.filter((c) => c !== 'イベント');
  return fine.length ? fine : known;
}

/** 選んだ作品の今ある予定を、作品も種類も片寄らない順に並べる。
 *  作品を1つずつ回り、その作品の中では、まだ出していない種類・画像のある物・日付の近い物を先に。
 *  works は選んだ順。1枚目がいちばん先に選んだ作品になる */
export function buildTourDeck(pool: CalendarEvent[], works: { id: string }[], liked: Set<string>, today: string): CalendarEvent[] {
  const none = () => false;
  let lists = works.map((w) => buildCatchUpGroup(pool, new Set([w.id]), liked, none).pages.map((p) => p.event));
  // 日付の決まった予定が1つも無ければ、日付未定と誕生日も使う
  if (!lists.some((l) => l.length)) lists = works.map((w) => eventsInWorks(pool, blankDraft({ works: [w.id] }), today).filter((e) => !liked.has(e.id)));
  const used = new Map<string, number>();
  const main = (e: CalendarEvent) => kindsOf(e)[0] ?? eventKind(e);
  const rank = (e: CalendarEvent) => (used.get(main(e)) ?? 0) * 2 + (displayImageUrls(e.imageUrl, e.authorId).length ? 0 : 1);
  const out: CalendarEvent[] = [];
  while (out.length < DECK_MAX && lists.some((l) => l.length)) {
    for (const l of lists) {
      if (!l.length || out.length >= DECK_MAX) continue;
      let best = 0;
      for (let i = 1; i < l.length; i++) if (rank(l[i]) < rank(l[best])) best = i;
      const [e] = l.splice(best, 1);
      used.set(main(e), (used.get(main(e)) ?? 0) + 1);
      out.push(e);
    }
  }
  return out;
}

/** 条件に合う予定がこれより少なければ、選んだ作品のほかの予定も足す */
const FEW = 3;

/** 決めた条件に合う今ある予定を並べる。少なければ、選んだ作品のほかの予定で埋める（1〜2枚で終わって、がっかりさせない）。
 *  filled は埋めたか、matched は条件に合う予定の数（条件のページの「今ある予定」と同じ数え方） */
export function buildRuleDeck(pool: CalendarEvent[], works: { id: string }[], rule: AutoAddRule | undefined, liked: Set<string>, today: string): { list: CalendarEvent[]; matched: number; filled: boolean } {
  const hits = rule ? pool.filter((e) => matchesRule(rule, e, today)) : [];
  const first = buildTourDeck(hits, works, liked, today);
  if (first.length >= FEW) return { list: first, matched: hits.length, filled: false };
  const rest = buildTourDeck(pool.filter((e) => !first.includes(e)), works, liked, today);
  return { list: [...first, ...rest].slice(0, DECK_MAX), matched: hits.length, filled: rest.length > 0 };
}
