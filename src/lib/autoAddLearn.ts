import { AUTO_ADD_EVENT_CATEGORIES, AUTO_ADD_GOODS_CATEGORIES, AUTO_ADD_MAX_EXCLUDE_KEYWORDS, eventCategories, normText, specificCategories, type AutoAddRule } from './autoAddMatch';
import type { CalendarEvent } from '../types';

// おまかせで入った予定を同じ向きで続けて外したら、「次から入れない？」と聞く（2026-12-28 柴野）。
// 向きは2つ: 種類（缶バッジ）と、だれの（題に入っている名前）。聞く行は components/autoadd/NextTimeAsk.tsx。
// 無料の人には自動で入る予定が無いので、候補のカードのスキップを端末で数えて、同じ向きをプレミアムの案内にする。
// ここは条件と予定の並びから決めるだけで、DB も画面も触らない（端末の覚え書きだけ持つ）

/** その向きで続けて外したら聞く回数 */
export const ASK_AFTER = 3;

export type AskDir = { kind: 'category' | 'name'; value: string };
/** 入った（無料なら候補に出た）予定と、残したか。at が新しいほど最近 */
export type LearnEntry = {
  id: string; ruleId: string; at: string; kept: boolean;
  title: string; category: string | null; workId: string | null; workName: string;
};

const KNOWN = new Set([...AUTO_ADD_GOODS_CATEGORIES, ...AUTO_ADD_EVENT_CATEGORIES, 'イベント']);

export const dirKey = (d: AskDir) => `${d.kind}:${normText(d.value)}`;

/** 条件が並べて持っている物か（種類・言葉の一覧から抜けば足りる） */
export const isListed = (rule: AutoAddRule, d: AskDir) => (d.kind === 'category' ? rule.categories : rule.keywords).length > 0;

function hits(rule: AutoAddRule, d: AskDir, e: LearnEntry): boolean {
  if (d.kind === 'name') return normText(e.title).includes(normText(d.value));
  return (rule.categories.length ? eventCategories(e.category) : specificCategories(e.category)).includes(d.value);
}

/** その向きの予定を、直近から何件続けて外しているか。同時に入った中に残した物があれば、そこで切れる（どれが先か分からないため） */
export function streakOf(rule: AutoAddRule, d: AskDir, entries: LearnEntry[]): number {
  const mine = entries.filter((e) => hits(rule, d, e))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || Number(b.kept) - Number(a.kept));
  const stop = mine.findIndex((e) => e.kept);
  return stop < 0 ? mine.length : stop;
}

/** その向きを抜いた条件。並べている最後の1つなら null（抜くと「ぜんぶ」になってしまう） */
export function ruleWithout(rule: AutoAddRule, d: AskDir): AutoAddRule | null {
  const list = d.kind === 'category' ? rule.categories : rule.keywords;
  const rest = list.filter((x) => x !== d.value);
  if (list.length && !rest.length) return null;
  // 並べた中から抜いたときも外した物として覚える（条件を直す画面に出して、戻せるように）
  const add = (xs: string[] | undefined) => [...(xs ?? []).filter((x) => x !== d.value), d.value].slice(-AUTO_ADD_MAX_EXCLUDE_KEYWORDS);
  return d.kind === 'category'
    ? { ...rule, categories: rest, excludeCategories: add(rule.excludeCategories) }
    : { ...rule, keywords: rest, excludeKeywords: add(rule.excludeKeywords) };
}

/** 聞く向きを1つ選ぶ。無ければ null */
export function findAsk(rule: AutoAddRule, all: LearnEntry[], opts: {
  /** 「だれでも」の条件で数える名前（キャラの誕生日から取った物） */
  names: string[];
  /** 除外の列があるか。無ければ、並べている物を抜く向きだけ */
  canExclude: boolean;
  /** 条件ごとオフになる向きも聞くか */
  allowOff: boolean;
  /** もう聞いた向き（dirKey）と、これより後に入った物だけを数える時刻 */
  asked: string[]; since: (string | undefined)[];
}): AskDir | null {
  const from = Math.max(0, ...opts.since.map((s) => (s ? Date.parse(s) : 0)).filter((t) => !Number.isNaN(t)));
  const entries = all.filter((e) => Date.parse(e.at) > from);
  if (entries.length < ASK_AFTER) return null;
  const cats = rule.categories.length ? rule.categories
    : [...new Set(entries.flatMap((e) => specificCategories(e.category)))].filter((c) => KNOWN.has(c) && !rule.excludeCategories?.includes(c));
  const names = rule.keywords.length ? rule.keywords : opts.names.filter((n) => !rule.excludeKeywords?.includes(n));
  const dirs: AskDir[] = [...cats.map((value) => ({ kind: 'category' as const, value })), ...names.map((value) => ({ kind: 'name' as const, value }))];
  return dirs
    .filter((d) => (opts.canExclude || isListed(rule, d)) && !opts.asked.includes(dirKey(d)))
    .map((d) => ({ d, n: streakOf(rule, d, entries), off: !ruleWithout(rule, d) }))
    .filter((x) => x.n >= ASK_AFTER && (opts.allowOff || !x.off))
    // 条件ごと止まる物はあと回し。同じ数なら種類が先（sort は並びを保つ）
    .sort((a, b) => Number(a.off) - Number(b.off) || b.n - a.n)[0]?.d ?? null;
}

// ─── 端末の覚え書き ───
// もう聞いた向き（ask＝「このまま」と答えた／skip＝無料の人に1度見せた）。条件ごとに持つ。
// after … 答えたときの、いちばん新しい予定の時刻。同じ予定で、別の向き（缶バッジの次に、だれの）を続けて聞かない

type Asked = Record<string, { dirs: string[]; after?: string }>;
const ASKED_KEY = { ask: 'fan_auto_add_asked', skip: 'fan_auto_add_skip_asked' };
function read<T>(key: string, empty: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? empty; } catch { return empty; }
}
function write(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* noop */ }
}

export const askedOf = (kind: 'ask' | 'skip', ruleId: string) => read<Asked>(ASKED_KEY[kind], {})[ruleId] ?? { dirs: [] };
export function markAsked(kind: 'ask' | 'skip', ruleId: string, d: AskDir, entries: LearnEntry[]): void {
  const all = read<Asked>(ASKED_KEY[kind], {});
  const after = entries.map((e) => e.at).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  write(ASKED_KEY[kind], { ...all, [ruleId]: { dirs: [...new Set([...(all[ruleId]?.dirs ?? []), dirKey(d)])], after } });
}

// 無料の人が候補のカードで決めた順（♡ も残す。間に ♡ があれば数え直し）。
// スキップした予定そのもの（lib/passed.ts）はホームのカードの分も混ざり、♡ との前後も分からないので、別に持つ
const DECIDED_KEY = 'fan_auto_add_decided';
const DECIDED_MAX = 60;
export const listDecided = (): LearnEntry[] => { const v = read<LearnEntry[]>(DECIDED_KEY, []); return Array.isArray(v) ? v : []; };
export function noteDecided(e: CalendarEvent, liked: boolean): void {
  const list = listDecided().filter((x) => x.id !== e.id);
  const at = new Date(Math.max(Date.now(), Date.parse(list[list.length - 1]?.at ?? '') + 1 || 0)).toISOString();
  write(DECIDED_KEY, [...list, { id: e.id, ruleId: '', at, kept: liked, title: e.title, category: e.category ?? null, workId: e.workId ?? null, workName: e.workName ?? '' }].slice(-DECIDED_MAX));
}
export function dropDecided(id: string): void {
  write(DECIDED_KEY, listDecided().filter((x) => x.id !== id));
}
