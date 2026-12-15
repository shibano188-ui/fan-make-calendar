import type { CalendarEvent } from '../types';
import { deriveItemType, deriveStatus, todayStr } from '../design/tokens';
import { isPreorderSoon } from './premium';
import { parseCategories } from './constants';

// ヒントを「その機能が要る・無料だと不便だと感じる瞬間」に出すための数（2026-12-17 柴野）。
// 端末にだけ覚える。数えるのは、♡ の数・使った日数・探すでどこまで見たか・検索の回数・同じ作品×種類の ♡ など。
// ヒントの側（components/Hints.tsx）がこれを読んで、出すかどうかを決める。

const KEY = 'fan_moments';

export type Moments = {
  /** 使った日数（日付が変わって初めて開いた回で1つ増える）と、最後に数えた日 */
  days: number;
  lastDay: string | null;
  /** この端末で付けた ♡ の数（外しても減らさない） */
  likes: number;
  /** 予定の月（YYYY-MM）ごとの ♡ の数 */
  byMonth: Record<string, number>;
  /** 作品×種類ごとの ♡ の数（`workId|category`） */
  byWorkCat: Record<string, number>;
  /** 一度きりのきっかけと、それが起きた時刻（ms） */
  flags: Record<string, number>;
  /** 違う言葉で検索した回数（同じ言葉は数えない） */
  searches: string[];
  /** 無料の人の、9時の締めより後に入った新着の数（ホームを開いたときに数え直す） */
  lateNew: { n: number; day: string; when: '今日' | '明日' } | null;
};

const EMPTY: Moments = { days: 0, lastDay: null, likes: 0, byMonth: {}, byWorkCat: {}, flags: {}, searches: [], lateNew: null };

export function loadMoments(): Moments {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Moments> | null;
    return { ...EMPTY, ...(v ?? {}) };
  } catch { return { ...EMPTY }; }
}

function update(fn: (m: Moments) => void): void {
  const m = loadMoments();
  fn(m);
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* 覚えられなければヒントが出ないだけ */ }
}

const flag = (m: Moments, name: string) => { m.flags[name] = Date.now(); };

/** 開いた日を数える（同じ日は1回） */
export function noteAppDay(): void {
  const day = todayStr();
  update((m) => { if (m.lastDay !== day) { m.days += 1; m.lastDay = day; } });
}

/** ♡ を付けた（外したときは呼ばない）。予定が分からなければ数だけ増やす */
export function noteLiked(e: CalendarEvent | null): void {
  update((m) => {
    m.likes += 1;
    if (!e) return;
    const today = todayStr();
    const month = (e.date ?? e.preorderEnd ?? '').slice(0, 7);
    if (month) m.byMonth[month] = (m.byMonth[month] ?? 0) + 1;
    const cat = parseCategories(e.category)[0];
    if (e.workId && cat) {
      const k = `${e.workId}|${cat}`;
      m.byWorkCat[k] = (m.byWorkCat[k] ?? 0) + 1;
      if (m.byWorkCat[k] === 3) flag(m, 'sameKind');
    }
    if (isPreorderSoon({ type: e.type, preorderStart: e.preorderStart }, today)) flag(m, 'preorderSoon');
    if (deriveStatus(e, today) === 'soldout') flag(m, 'soldout');
    // 会期のあるイベント（行く日を選べる）
    if (deriveItemType(e) === 'event' && !!e.date && !!e.endDate && e.endDate > e.date) flag(m, 'span');
  });
}

/** 予定の詳細を開いた（売り切れを見たら再入荷の通知のきっかけ） */
export function noteViewed(e: CalendarEvent): void {
  if (deriveStatus(e) === 'soldout') update((m) => flag(m, 'soldout'));
}

/** ベルを ON にした */
export function noteBellOn(): void {
  update((m) => { if (!m.flags.bellOn) flag(m, 'bellOn'); });
}

/** 探すで検索した（2文字以上・違う言葉だけ数える。覚えるのは直近10個） */
export function noteSearch(q: string): void {
  const w = q.trim().toLowerCase();
  if (w.length < 2) return;
  update((m) => { if (!m.searches.includes(w)) m.searches = [...m.searches, w].slice(-10); });
}

/** 探すで、たくさん下まで見た */
export function noteExploreDeep(): void {
  update((m) => { if (!m.flags.exploreDeep) flag(m, 'exploreDeep'); });
}

/** 無料の人の、まだ見られない新着の数 */
export function noteLateNew(n: number, when: '今日' | '明日'): void {
  update((m) => { m.lateNew = n > 0 ? { n, day: todayStr(), when } : null; });
}

/** きっかけが、この日数のうちに起きたか */
export function recent(m: Moments, name: string, days = 2): boolean {
  const t = m.flags[name];
  return !!t && Date.now() - t < days * 86400000;
}
