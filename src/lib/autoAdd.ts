import { canSave, supabase } from './supabase';
import { authHeaders } from './apiAuth';
import { eventFromRow } from './api';
import { setLike } from './likeStore';
import { noteLikes, peekLikedIds } from './mineCache';
import { restorePassed } from './passed';
import { requestDeviceCalendarSync } from './deviceCalendar';
import { requestGoogleSync } from './googleLink';
import { cleanRule, ruleFromRow, AUTO_ADD_GOODS_CATEGORIES, AUTO_ADD_EVENT_CATEGORIES, type AutoAddRule } from './autoAddMatch';
import { isListed, ruleWithout, type AskDir, type LearnEntry } from './autoAddLearn';
import { OMA_EVENT } from './omaFresh';
import { PREFECTURES } from './prefectures';
import type { CalendarEvent } from '../types';

// おまかせ登録（/auto-add・2026-12-16 柴野）の、条件の読み書き。
// 条件に合う新しい予定を入れるのはボット（api/_autoadd.ts）。ここは条件を保存するだけで、
// プレミアムかどうかはサーバーが見る（無料のまま保存しても、ボットは入れない）。
// 無料の人は条件を1つだけ持てて、合う予定は「候補」として画面に並ぶ（自分で ♡ する。pages/AutoAdd.tsx）。
// 無料の条件も mode='add' で保存する（プレミアムに入った時点から、そのまま自動で入り始める）
// 表がまだ無い環境（sql/2026-12-16-auto-add-rules.sql 未適用）では、一覧は空・保存は失敗になるだけ

/** 入れ方。add＝自動でカレンダーに入れる／suggest＝候補として知らせるだけ（2026-12-17。sql/2026-12-16-auto-add-rules.sql の mode） */
export type AutoAddMode = 'add' | 'suggest';
export type SavedRule = {
  id: string; enabled: boolean; rule: AutoAddRule; mode: AutoAddMode;
  /** 直した・オンにし直した時刻（サーバーの時計） */
  updatedAt?: string;
};

/** 無料の人が持てる条件の数（2026-12-17 柴野）。画面で守る。DB は1人20件まで（直接足しても、無料の人の画面は1つ目しか使わず、ボットは入れない） */
export const AUTO_ADD_FREE_RULES = 1;

export const EMPTY_RULE: AutoAddRule = { workId: null, kind: null, categories: [], keywords: [], preorderOnly: false, prefectures: [] };

const HAS_KEY = 'fan_auto_add_has';
/** 条件を持っているか（最後に読んだときの控え。案内を出すかどうかだけに使う） */
export const hasAutoAddRules = (): boolean => { try { return localStorage.getItem(HAS_KEY) === '1'; } catch { return false; } };
/** 条件が無いと分かっているか（まだ読んでいない端末では false。持っている人にすすめない） */
export const noAutoAddRules = (): boolean => { try { return localStorage.getItem(HAS_KEY) === '0'; } catch { return false; } };

const RULES_KEY = 'fan_auto_add_rules_v1';
/** 最後に読んだ条件の控え（下のバーの受け皿だけが見る。lib/omaFresh.ts）。まだ読んでいなければ null */
export function peekAutoAddRules(userId: string): SavedRule[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(RULES_KEY) ?? 'null') as { uid?: string; rules?: SavedRule[] } | null;
    return v?.uid === userId && Array.isArray(v.rules) ? v.rules : null;
  } catch { return null; }
}
/** 画面を控えから始める時の材料（2027-01-02）。rules は控えが0件なら null（ほかの端末で作った条件があるかもしれないので、届くまで「無い」と言わない）。
 *  控えで描いている間は、条件を作らせない・保存させない（無料の1つの枠が二重になる） */
export function peekAutoAdd(userId: string): { rules: SavedRule[] | null; likedIds: Set<string> | null } {
  const rules = peekAutoAddRules(userId);
  return { rules: rules?.length ? rules : null, likedIds: peekLikedIds(userId) };
}
function keepRules(uid: string, rules: SavedRule[]): void {
  try {
    const v = JSON.stringify({ uid, rules });
    if (localStorage.getItem(RULES_KEY) === v) return;
    localStorage.setItem(RULES_KEY, v);
    window.dispatchEvent(new Event(OMA_EVENT));
  } catch { /* 次に読んだ時に直る */ }
}
/** 変えた分を控えにも当てる。控えが無ければ、次に読んだ時に書く（一部だけの控えを作らない） */
function patchRules(fn: (rules: SavedRule[]) => SavedRule[]): void {
  try {
    const v = JSON.parse(localStorage.getItem(RULES_KEY) ?? 'null') as { uid: string; rules: SavedRule[] } | null;
    if (v) keepRules(v.uid, fn(v.rules));
  } catch { /* 次に読んだ時に直る */ }
}
const putRule = (r: SavedRule) => (rules: SavedRule[]) => (rules.some((x) => x.id === r.id) ? rules.map((x) => (x.id === r.id ? r : x)) : [...rules, r]);

// 除外の列（exclude_categories / exclude_keywords。sql/2026-12-28-autoadd-exclude.sql）があるか。条件を読んだときに分かる。
// 流れる前の DB では false のままで、「ぜんぶ」の条件から外すこと（＝列が要ること）は聞かない
let excludeColumns = false;
export const canExclude = (): boolean => excludeColumns;
/** 列が無くて書けなかった（42703 は DB、PGRST204 は PostgREST の返し方） */
const noColumn = (error: { code?: string } | null) => error?.code === '42703' || error?.code === 'PGRST204';
const excludeRow = (r: AutoAddRule) => ({ exclude_categories: r.excludeCategories ?? [], exclude_keywords: r.excludeKeywords ?? [] });

let asked = '';
/** この起動で、条件をもう読んだ（読んでいる途中も）か。受け皿が二重に読まないため */
export const askedAutoAddRules = (userId: string): boolean => asked === userId;

/** 読めなければ最後に読んだ控えを返し、控えも無ければ投げる（「条件が無い」と取り違えると、2つ目の条件を作らせてしまう） */
export async function listAutoAddRules(userId: string): Promise<SavedRule[]> {
  asked = userId;
  // 列は名指ししない（除外の列がまだ無い DB でも読めるように）
  const { data, error } = await supabase.from('auto_add_rules')
    .select('*')
    .eq('user_id', userId).order('created_at', { ascending: true });
  if (error) {
    asked = '';
    const kept = peekAutoAddRules(userId);
    if (kept) return kept;
    if (error.code === '42P01' || error.code === 'PGRST205') return [];   // 表がまだ無い
    throw error;
  }
  try { localStorage.setItem(HAS_KEY, data?.length ? '1' : '0'); } catch { /* noop */ }
  if (data?.length) excludeColumns = 'exclude_categories' in data[0] && 'exclude_keywords' in data[0];
  const rules = (data ?? []).map((r): SavedRule => ({
    id: r.id as string, enabled: r.enabled === true, rule: ruleFromRow(r as Record<string, unknown>), mode: r.mode === 'suggest' ? 'suggest' : 'add',
    updatedAt: (r.updated_at as string | null) ?? undefined,
  }));
  keepRules(userId, rules);
  return rules;
}

/** 条件を保存する（id があれば直す）。保存した時刻より後に投稿された予定から効く */
// updated_at は送っているが、DB のトリガー（auto_add_rules_guard）がサーバーの時刻で上書きする（端末の時計がずれていても効くように）。
// 1人20件を超える行も、そこで弾かれる
export async function saveAutoAddRule(userId: string, rule: AutoAddRule, mode: AutoAddMode, id?: string): Promise<SavedRule | null> {
  if (!(await canSave())) return null;
  const r = cleanRule(rule);
  const row = {
    user_id: userId, work_id: r.workId, kind: r.kind, categories: r.categories, keywords: r.keywords,
    preorder_only: r.preorderOnly, prefectures: r.prefectures, mode, enabled: true, updated_at: new Date().toISOString(),
  };
  const write = (row: Record<string, unknown>) => (id ? supabase.from('auto_add_rules').update(row).eq('id', id) : supabase.from('auto_add_rules').insert(row))
    .select('id, updated_at').maybeSingle();
  // 除外は、外した物があるときと、前からある条件（戻したら空で上書きする）だけ書く。列がまだ無ければ、除外なしで書き直す
  const withExclude = !!r.excludeCategories || !!r.excludeKeywords || (!!id && excludeColumns);
  let { data, error } = await write(withExclude ? { ...row, ...excludeRow(r) } : row);
  if (withExclude && noColumn(error)) { excludeColumns = false; ({ data, error } = await write(row)); }
  if (error || !data) return null;
  try { localStorage.setItem(HAS_KEY, '1'); } catch { /* noop */ }
  const saved: SavedRule = { id: data.id as string, enabled: true, rule: r, mode, updatedAt: (data.updated_at as string | null) ?? undefined };
  if (peekAutoAddRules(userId)) patchRules(putRule(saved));
  return saved;
}

/** 「入れない」。その向きを条件から外す。書くのは変わる列だけ。
 *  並べている中の最後の1つなら、抜くと「ぜんぶ」になってしまうので、条件をオフにする */
export async function excludeFromRule(saved: SavedRule, dir: AskDir): Promise<SavedRule | null> {
  if (!(await canSave())) return null;
  const next = ruleWithout(saved.rule, dir);
  if (!next) return (await setAutoAddRuleEnabled(saved.id, false)) ? { ...saved, enabled: false } : null;
  const write = (row: Record<string, unknown>) => supabase.from('auto_add_rules').update(row).eq('id', saved.id).select('id, updated_at').maybeSingle();
  const lists = { categories: next.categories, keywords: next.keywords, updated_at: new Date().toISOString() };
  let { data, error } = await write(excludeColumns ? { ...lists, ...excludeRow(next) } : lists);
  // 並べた中から抜くだけなら、除外の列が無くても足りる
  if (excludeColumns && noColumn(error) && isListed(saved.rule, dir)) { excludeColumns = false; ({ data, error } = await write(lists)); }
  if (error || !data) return null;
  const done: SavedRule = { ...saved, rule: next, updatedAt: (data.updated_at as string | null) ?? undefined };
  patchRules((rs) => rs.map((x) => (x.id === done.id ? done : x)));
  return done;
}

/** おまかせで入った予定と、いまカレンダーに残っているか（新しい順）。続けて外したかを見る（autoAddLearn.ts）。
 *  片方でも読めなければ空（読めないだけの予定を「外した」と数えない） */
export async function listAutoAddHistory(userId: string): Promise<LearnEntry[]> {
  const { data, error } = await supabase.from('auto_add_log')
    .select('event_id, rule_id, added_at, mode, events(title, category, work_id, pool, works(name))')
    .eq('user_id', userId).eq('mode', 'add').order('added_at', { ascending: false }).limit(200);
  if (error || !data?.length) return [];
  const liked = new Set<string>();
  const ids = data.map((r) => r.event_id as string);
  for (let i = 0; i < ids.length; i += 100) {
    const { data: likes, error: likeError } = await supabase.from('likes').select('event_id').eq('user_id', userId).in('event_id', ids.slice(i, i + 100));
    if (likeError) return [];
    for (const l of likes ?? []) liked.add(l.event_id as string);
  }
  return data.flatMap((r) => {
    const e = (r as Record<string, unknown>).events as Record<string, unknown> | null;
    // 取り下げられた予定は数えない（本人が外したとは限らない）
    if (!e || e.pool !== 0 || !r.rule_id || r.mode === 'suggest') return [];
    return [{
      id: r.event_id as string, ruleId: r.rule_id as string, at: r.added_at as string, kept: liked.has(r.event_id as string),
      title: String(e.title ?? ''), category: (e.category as string | null) ?? null,
      workId: (e.work_id as string | null) ?? null, workName: (e.works as { name?: string } | null)?.name ?? '',
    }];
  });
}

export async function setAutoAddRuleEnabled(id: string, enabled: boolean): Promise<boolean> {
  if (!(await canSave())) return false;
  const { error } = await supabase.from('auto_add_rules').update({ enabled, updated_at: new Date().toISOString() }).eq('id', id);
  if (!error) patchRules((rs) => rs.map((x) => (x.id === id ? { ...x, enabled } : x)));
  return !error;
}

export async function deleteAutoAddRule(id: string): Promise<boolean> {
  if (!(await canSave())) return false;
  const { error } = await supabase.from('auto_add_rules').delete().eq('id', id);
  if (!error) patchRules((rs) => rs.filter((x) => x.id !== id));
  return !error;
}

/** 1回の読みで返る上限（Supabase の既定）。ちょうど届いた時は、続きが切れているかもしれない */
const MAX_ROWS = 1000;

/** おまかせで入った予定（新しい順）。本人があとで ♡ を外したもの・候補として知らせただけのものは出さない。
 *  likes … 同時に読んでいる ♡ の一覧。渡すと1往復で済む（会員が初めて開いた時、この2往復目を待っていた） */
export async function listAutoAdded(userId: string, likes?: Promise<Set<string>>, limit = 30): Promise<CalendarEvent[]> {
  const [{ data, error }, known] = await Promise.all([
    supabase.from('auto_add_log')
      .select('event_id, added_at, mode, events(*, works(name))')
      .eq('user_id', userId).order('added_at', { ascending: false }).limit(limit),
    likes?.catch(() => null),
  ]);
  if (error && error.code !== '42P01' && error.code !== 'PGRST205') throw error;
  if (!data?.length) return [];
  let liked = known;
  if (!liked || liked.size >= MAX_ROWS) {
    const { data: rows, error: likeError } = await supabase.from('likes').select('event_id').eq('user_id', userId).in('event_id', data.map((r) => r.event_id as string));
    if (likeError) throw likeError;
    liked = new Set((rows ?? []).map((l) => l.event_id as string));
  }
  const out: CalendarEvent[] = [];
  for (const r of data) {
    const e = (r as Record<string, unknown>).events as Record<string, unknown> | null;
    if (!e || e.pool !== 0 || r.mode === 'suggest' || !liked.has(r.event_id as string)) continue;
    out.push({ ...eventFromRow(e), workName: (e.works as { name?: string } | null)?.name ?? '', likedByMe: true });
  }
  return out;
}

/** 条件を保存するときの「今ある◯件も入れる」。まだ ♡ していない予定にだけ ♡ を入れ、入れた数を返す。
 *  1件ずつ toggleLike を呼ぶと予定の数だけ往復が増えるので、まとめて書く */
export async function likeMany(userId: string, eventIds: string[], ruleId: string | null): Promise<number> {
  const ids = [...new Set(eventIds)].slice(0, 100);
  if (!ids.length || !(await canSave())) return 0;
  const { data: had, error: hadError } = await supabase.from('likes').select('event_id').eq('user_id', userId).in('event_id', ids);
  if (hadError) return 0;
  const liked = new Set((had ?? []).map((l) => l.event_id as string));
  const fresh = ids.filter((id) => !liked.has(id));
  if (!fresh.length) return 0;
  const { error } = await supabase.from('likes').insert(fresh.map((event_id) => ({ event_id, user_id: userId })));
  if (error) return 0;
  noteLikes(userId, fresh, true);
  fresh.forEach(restorePassed);   // 見送った予定も入る。印を残さない（likeQueue.ts と同じ）
  // おまかせで入った予定の一覧に出す。自分で入れた分なので通知は要らない（notified_at を入れておく）
  const now = new Date().toISOString();
  await supabase.from('auto_add_log')
    .upsert(fresh.map((event_id) => ({ user_id: userId, event_id, rule_id: ruleId, notified_at: now })), { onConflict: 'user_id,event_id', ignoreDuplicates: true });
  for (let i = 0; i < fresh.length; i += 5) {
    await Promise.all(fresh.slice(i, i + 5).map(async (id) => {
      const { data } = await supabase.rpc('sync_like_count', { p_event_id: id });
      setLike(id, { liked: true, count: typeof data === 'number' ? data : 1 });
    }));
  }
  requestDeviceCalendarSync(userId);
  requestGoogleSync();
  return fresh.length;
}

const KNOWN_CATEGORIES = new Set([...AUTO_ADD_GOODS_CATEGORIES, ...AUTO_ADD_EVENT_CATEGORIES]);

/** 「アクスタと缶バッジだけ」のような文を、条件の形に直す（サーバーの AI。api/parse-event.ts の autoAddText）。
 *  そのまま保存はしない。返した条件は選ぶ画面に入れて、人が確かめる。読めなければ null、混んでいれば 'busy' */
export async function ruleFromText(text: string, works: { id: string; name: string }[]): Promise<AutoAddRule | 'busy' | null> {
  const apiBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
  const res = await fetch(`${apiBase}/api/parse-event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ autoAddText: text, autoAddWorks: works.map((w) => w.name) }),
  });
  if (res.status === 429) return 'busy';
  if (!res.ok) return null;
  const j = (await res.json().catch(() => null)) as { rule?: Record<string, unknown> } | null;
  if (!j?.rule) return null;
  const rule = cleanRule({ ...j.rule, workId: works.find((w) => w.name === j.rule!.work)?.id ?? null });
  rule.categories = rule.categories.filter((c) => KNOWN_CATEGORIES.has(c));
  rule.prefectures = rule.prefectures.filter((p) => (PREFECTURES as readonly string[]).includes(p));
  const empty = !rule.workId && !rule.kind && !rule.categories.length && !rule.keywords.length && !rule.preorderOnly && !rule.prefectures.length;
  return empty ? null : rule;
}

const DRAFT_KEY = 'fan_auto_add_draft';
/** 作りかけの条件（入れ方も）。無料の人が保存を押してプレミアムの案内へ行っても、戻ったときに続きから保存できるように覚えておく */
export function loadAutoAddDraft(): { rule: AutoAddRule; mode: AutoAddMode } | null {
  try {
    const v = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
    return v ? { rule: cleanRule(v), mode: v.mode === 'suggest' ? 'suggest' : 'add' } : null;
  } catch { return null; }
}
export function saveAutoAddDraft(rule: AutoAddRule | null, mode: AutoAddMode = 'add'): void {
  try { if (rule) localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...rule, mode })); else localStorage.removeItem(DRAFT_KEY); } catch { /* noop */ }
}

/** 探すの絞り込み（作品・グッズ／イベント・カテゴリ・地域）を、おまかせ登録の条件に写す。
 *  写せるのは条件で言えるものだけ。写すと意味が変わるとき（選んだカテゴリが条件に無い・作品を2つ以上残している）と、
 *  作品もカテゴリも決まっていないときは null（入口を出さない）。状態は写さない（今の状態で、これから出る予定には当たらない） */
export function ruleFromFilters(f: {
  /** 1つに絞った作品。絞っていなければ null */
  workId: string | null;
  /** 作品を外しているが、1つには決まっていない */
  worksPartial: boolean;
  kind: 'goods' | 'event';
  categories: string[];
  prefectures: string[];
}): AutoAddRule | null {
  if (f.worksPartial) return null;
  const allowed: readonly string[] = f.kind === 'goods' ? AUTO_ADD_GOODS_CATEGORIES : AUTO_ADD_EVENT_CATEGORIES;
  const rule = cleanRule({ workId: f.workId, kind: f.kind, categories: f.categories, prefectures: f.kind === 'event' ? f.prefectures : [] });
  if (rule.categories.some((c) => !allowed.includes(c))) return null;
  rule.prefectures = rule.prefectures.filter((p) => (PREFECTURES as readonly string[]).includes(p));
  return rule.workId || rule.categories.length ? rule : null;
}
