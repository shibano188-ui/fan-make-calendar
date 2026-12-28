import { eventCategories, eventKind } from '../../lib/autoAddMatch';
import { buildCatchUpGroup } from '../../lib/story';
import { displayImageUrls } from '../../lib/image';
import { blankDraft, eventsInWorks, EVENT_CHOICES, GOODS_CHOICES, type RuleDraft } from './ruleDraft';
import type { CalendarEvent } from '../../types';

// 最初の案内のカード（OnboardingCards）と、そのあとの条件の提案（OnboardingRule）の中身（2026-12-28）。
// カードを並べる順と、♡ から条件を作る所。画面は触らない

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

/** ♡ した予定から条件を1つ作る。作品は ♡ がいちばん多い作品（同じなら先に ♡ した方）、種類はその作品で ♡ した種類。
 *  ♡ が無ければ、1つ目に選んだ作品の「ぜんぶ」 */
export function draftFromLikes(likes: CalendarEvent[], works: { id: string }[]): RuleDraft {
  const count = new Map<string, number>();
  for (const e of likes) if (e.workId && works.some((w) => w.id === e.workId)) count.set(e.workId, (count.get(e.workId) ?? 0) + 1);
  let id = works[0]?.id;
  let most = 0;
  for (const [w, n] of count) if (n > most) { id = w; most = n; }
  const mine = likes.filter((e) => e.workId === id);
  const base = { works: id ? [id] : [], allWorks: !id };
  if (!mine.length) return blankDraft({ ...base, whole: 'all' });
  const categories = [...new Set(mine.flatMap(kindsOf))];
  if (categories.length) return blankDraft({ ...base, categories });
  const goods = mine.filter((e) => eventKind(e) === 'goods').length;
  return blankDraft({ ...base, whole: goods === mine.length ? 'goods' : goods === 0 ? 'event' : 'all' });
}
