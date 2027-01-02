import { eventCategories, eventKind, matchesRule, type AutoAddRule } from '../../lib/autoAddMatch';
import { buildCatchUpGroup } from '../../lib/story';
import { displayImageUrls } from '../../lib/image';
import { isStockStale } from '../../lib/affiliate';
import { isBirthdayEvent } from '../../lib/birthday';
import { deriveStatus } from '../../design/tokens';
import { momentsOf, momentTime, type Moment } from '../board/boardModel';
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

/** 店の表記で予約がもう終わっているか・在庫の分かる店が全部売り切れか。朝のまとめ（api/_deadlines.ts の endedEarly）と同じ決まり。
 *  節目より前に取ったきりの在庫は使わない（画面のほかの所と同じ） */
function endedEarly(e: CalendarEvent): boolean {
  const offers = e.offers ?? [];
  if (offers.some((o) => o.stockLabel && /予約受付終了|受付終了|販売終了/.test(o.stockLabel))) return true;
  const known = offers.filter((o) => typeof o.inStock === 'boolean' && !isStockStale(e, o));
  return known.length > 0 && known.every((o) => !o.inStock);
}

/** その作品で、いちばん近い1件。締切があれば締切、無ければ発売・開催。日と言葉はカレンダーの行と同じ（board/boardModel）。
 *  作品選びの下に出す物と、カードの1枚目を、この1つで決める */
export function nearestInWork(pool: CalendarEvent[], workId: string, today: string): Moment | null {
  const now = new Date().toTimeString().slice(0, 5);
  const ms = pool.filter((e) => {
    if (e.workId !== workId || isBirthdayEvent(e) || endedEarly(e)) return false;
    const st = deriveStatus(e, today);
    return st !== 'ended' && st !== 'soldout';
  }).flatMap((e) => {
    const closed = deriveStatus(e, today) === 'preorder_ended';
    return momentsOf(e).filter((m) => m.day >= today && !(m.mark === '〆' && (closed || (m.day === today && (momentTime(m) ?? '99') <= now))));
  });
  const first = (marks: string) => ms.filter((m) => marks.includes(m.mark))
    .sort((a, b) => a.day.localeCompare(b.day) || (momentTime(a) ?? '99').localeCompare(momentTime(b) ?? '99'))[0];
  return first('〆') ?? first('発イ') ?? null;
}

/** 選んだ作品の今ある予定を、作品も種類も片寄らない順に並べる。
 *  作品を1つずつ回り、その作品の中では、まだ出していない種類・画像のある物・日付の近い物を先に。
 *  works は選んだ順。1枚目は top（無ければ、いちばん先に選んだ作品） */
export function buildTourDeck(pool: CalendarEvent[], works: { id: string }[], liked: Set<string>, today: string, top?: CalendarEvent): CalendarEvent[] {
  const none = () => false;
  let lists = works.map((w) => buildCatchUpGroup(pool, new Set([w.id]), liked, none).pages.map((p) => p.event));
  // 日付の決まった予定が1つも無ければ、日付未定と誕生日も使う
  if (!lists.some((l) => l.length)) lists = works.map((w) => eventsInWorks(pool, blankDraft({ works: [w.id] }), today).filter((e) => !liked.has(e.id)));
  const used = new Map<string, number>();
  const main = (e: CalendarEvent) => kindsOf(e)[0] ?? eventKind(e);
  const rank = (e: CalendarEvent) => (used.get(main(e)) ?? 0) * 2 + (displayImageUrls(e.imageUrl, e.authorId).length ? 0 : 1);
  const out: CalendarEvent[] = top ? [top] : [];
  if (top) { used.set(main(top), 1); lists = lists.map((l) => l.filter((e) => e !== top)); }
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
 *  filled は埋めたか */
export function buildRuleDeck(pool: CalendarEvent[], works: { id: string }[], rule: AutoAddRule | undefined, liked: Set<string>, today: string): { list: CalendarEvent[]; filled: boolean } {
  const hits = rule ? pool.filter((e) => matchesRule(rule, e, today)) : [];
  // 作品選びの下で最後に見せた1件から始める（条件に合う物の中で）
  const top = [...works].reverse().map((w) => nearestInWork(pool, w.id, today)?.e).find((e) => e && hits.includes(e) && !liked.has(e.id));
  const first = buildTourDeck(hits, works, liked, today, top);
  if (first.length >= FEW) return { list: first, filled: false };
  const rest = buildTourDeck(pool.filter((e) => !first.includes(e)), works, liked, today);
  return { list: [...first, ...rest].slice(0, DECK_MAX), filled: rest.length > 0 };
}
