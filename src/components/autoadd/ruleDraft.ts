import { AUTO_ADD_EVENT_CATEGORIES, AUTO_ADD_GOODS_CATEGORIES, eventCategories, eventKind, matchesRule, normText, type AutoAddRule } from '../../lib/autoAddMatch';
import { birthdayName, isBirthdayEvent } from '../../lib/birthday';
import { stripWorkName } from '../../lib/stripWorkName';
import { loadHiddenWorkIds, loadMutedWorkIds } from '../../lib/constants';
import type { AutoAddMode } from '../../lib/autoAdd';
import type { CalendarEvent } from '../../types';

// 条件を追加（RuleEditor）で選んでいる途中の形と、条件（AutoAddRule）との行き来。画面は触らない

export type RuleDraft = {
  /** 直している条件。新しく作るときは無い */
  id?: string;
  /** フォロー中すべて */
  allWorks: boolean;
  /** 選んだ作品。いくつも選べるのは、プレミアムの「ほかの作品の ◯◯」から来たときだけ（作品ごとに1つの条件になる） */
  works: string[];
  /** 種類を絞らない: ぜんぶ・グッズぜんぶ・イベントぜんぶ。絞っているとき・まだ選んでいないときは null */
  whole: 'all' | 'goods' | 'event' | null;
  categories: string[];
  /** 前からある条件の「グッズだけ」「イベントだけ」。種類と合わなくなったら外す（toRules） */
  kind: 'goods' | 'event' | null;
  preorderOnly: boolean;
  keywords: string[];
  prefectures: string[];
  /** 次から入れない種類・名前（NextTimeAsk で外した物） */
  excludeCategories?: string[];
  excludeKeywords?: string[];
  mode: AutoAddMode;
};

export type EditorPage = 'work' | 'what' | 'who' | 'where' | 'how' | 'done';

/** 種類「イベント」。条件の札には無かったが、照らす側（api/_autoaddMatch.ts も同じ）は予定のカテゴリの名前をそのまま比べるので、そのまま効く */
const EVENT_ITSELF = 'イベント';
export const EVENT_CHOICES = [EVENT_ITSELF, ...AUTO_ADD_EVENT_CATEGORIES.filter((c) => c !== 'グルメ')];
export const GOODS_CHOICES = AUTO_ADD_GOODS_CATEGORIES;
const ORDER = [...GOODS_CHOICES, ...EVENT_CHOICES];

export const blankDraft = (patch: Partial<RuleDraft> = {}): RuleDraft => ({
  allWorks: false, works: [], whole: null, categories: [], kind: null, preorderOnly: false, keywords: [], prefectures: [], mode: 'add', ...patch,
});

export function draftFromRule(rule: AutoAddRule, mode: AutoAddMode, id?: string): RuleDraft {
  return {
    id, mode, allWorks: !rule.workId, works: rule.workId ? [rule.workId] : [],
    whole: rule.categories.length ? null : rule.kind ?? 'all',
    categories: rule.categories, kind: rule.categories.length ? rule.kind : null,
    preorderOnly: rule.preorderOnly, keywords: rule.keywords, prefectures: rule.prefectures,
    excludeCategories: rule.excludeCategories, excludeKeywords: rule.excludeKeywords,
  };
}

export const hasWork = (d: RuleDraft) => d.allWorks || d.works.length > 0;
export const hasWhat = (d: RuleDraft) => d.whole !== null || d.categories.length > 0;

/** 「だれの」を聞くか。グッズを含むとき（言葉・外した名前が入っている条件では、いつでも直せるように出す） */
const asksWho = (d: RuleDraft) => d.whole === 'all' || d.whole === 'goods' || d.categories.some((c) => GOODS_CHOICES.includes(c)) || d.keywords.length > 0 || !!d.excludeKeywords?.length;
/** 「どこで」を聞くか。イベントを含むとき */
const asksWhere = (d: RuleDraft) => d.whole === 'all' || d.whole === 'event' || d.categories.some((c) => EVENT_CHOICES.includes(c) && c !== '誕生日')
  || (d.prefectures.length > 0 && d.categories.some((c) => EVENT_CHOICES.includes(c) || c === 'グルメ'));

/** いまの選び方で通るページ */
export function pagesOf(d: RuleDraft): EditorPage[] {
  return ['work', 'what', ...(asksWho(d) ? ['who' as const] : []), ...(asksWhere(d) ? ['where' as const] : []), 'how'];
}

/** 選んだ内容を条件にする（作品ごとに1つ）。まだ選んでいない所は「絞らない」になる */
export function toRules(d: RuleDraft): AutoAddRule[] {
  const fits = d.kind && d.categories.length > 0 && d.categories.every((c) => (d.kind === 'goods' ? GOODS_CHOICES : AUTO_ADD_EVENT_CATEGORIES).includes(c));
  const base = {
    kind: d.whole === 'goods' || d.whole === 'event' ? d.whole : fits ? d.kind : null,
    categories: d.whole ? [] : [...d.categories].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)),
    keywords: d.keywords, preorderOnly: d.preorderOnly, prefectures: asksWhere(d) ? d.prefectures : [],
    ...(d.excludeCategories?.length ? { excludeCategories: d.excludeCategories } : {}),
    ...(d.excludeKeywords?.length ? { excludeKeywords: d.excludeKeywords } : {}),
  };
  return (d.allWorks ? [null] : d.works.length ? d.works : [null]).map((workId) => ({ workId, ...base }));
}

/** 今ある予定のうち、おまかせの対象になりうるもの（ボットと同じ: フォロー中・非表示やミュートでない・自分の投稿でない） */
export function poolOf(events: CalendarEvent[], works: { id: string }[], userId: string | undefined, isHidden: (e: CalendarEvent) => boolean): CalendarEvent[] {
  const followed = new Set(works.map((w) => w.id));
  const hidden = loadHiddenWorkIds(), muted = loadMutedWorkIds();
  return events.filter((e) => e.workId && followed.has(e.workId) && !hidden.has(e.workId) && !muted.has(e.workId)
    && !e.pending && !e.personal && e.authorId !== userId && !isHidden(e));
}

/** 選んだ作品の、これからの予定（種類・名前・地域の横に出す数のもと） */
export function eventsInWorks(pool: CalendarEvent[], d: RuleDraft, today: string): CalendarEvent[] {
  const rule: AutoAddRule = { workId: null, kind: null, categories: [], keywords: [], preorderOnly: false, prefectures: [] };
  const works = new Set(d.works);
  return pool.filter((e) => (d.allWorks || !works.size || works.has(e.workId ?? '')) && matchesRule(rule, e, today));
}

/** 種類ごとの、いまある予定の数。グルメはグッズにもイベントにもなるので、多いほうの並びに置く */
export function countKinds(events: CalendarEvent[]): { count: Map<string, number>; goods: number; event: number; gourmetIsEvent: boolean } {
  const count = new Map<string, number>();
  let goods = 0, event = 0, gourmet = 0;
  for (const e of events) {
    const isEvent = eventKind(e) === 'event';
    if (isEvent) event++; else goods++;
    for (const c of eventCategories(e.category)) {
      count.set(c, (count.get(c) ?? 0) + 1);
      if (c === 'グルメ') gourmet += isEvent ? 1 : -1;
    }
  }
  return { count, goods, event, gourmetIsEvent: gourmet > 0 };
}

const MAX_NAMES = 30;
/** 「だれの」に並べる名前。キャラの誕生日の予定から名前を取り、いまの予定の題に出てくる物だけを多い順に */
export function namesFor(all: CalendarEvent[], hits: { title: string; category?: string | null }[], d: RuleDraft): { name: string; count: number }[] {
  const works = new Set(d.works);
  const titles = hits.map((e) => ({ title: normText(e.title), birthday: isBirthdayEvent({ category: e.category ?? undefined }) }));
  const seen = new Map<string, { name: string; count: number }>();
  for (const e of all) {
    if (!isBirthdayEvent(e) || !e.workId || (!d.allWorks && !works.has(e.workId))) continue;
    const name = birthdayName(stripWorkName(e.title, e.workName)).trim();
    const key = normText(name);
    if (key.length < 2 || name.length > 20 || seen.has(key)) continue;
    const at = titles.filter((t) => t.title.includes(key));
    // 誕生日の予定そのものしか当たらない名前は出さない（全員が1件ずつ並んでしまう）
    if (at.some((t) => !t.birthday)) seen.set(key, { name, count: at.length });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count).slice(0, MAX_NAMES);
}
