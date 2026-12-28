// おまかせ登録（先に決めた条件に合う新しい予定を、自動でカレンダーに入れる。プレミアム・2026-12-16 柴野）の、
// 「条件と予定を照らす」ところだけを置く。DB も画面も触らない、渡された値だけで決まる関数にしてある。
//
// ⚠ 同じ中身のファイルが2つある: api/_autoaddMatch.ts（ボット）と src/lib/autoAddMatch.ts（画面の「◯件が当たります」）。
//   画面で見せた件数と、ボットが実際に入れる予定がずれないように、**片方を直したら、もう片方も同じに直す**
//   （api/ と src/ は互いのファイルを読まない作りなので、写しを置いている）。

/** 1つの条件。空の項目は「絞らない」。全部が空なら、フォロー中の作品の予定ぜんぶ */
export type AutoAddRule = {
  /** 作品。null は「フォロー中の全部」 */
  workId: string | null;
  /** グッズだけ・イベントだけ。null はどちらも */
  kind: 'goods' | 'event' | null;
  /** カテゴリ（アクスタ・缶バッジ…）。どれかに当たればよい */
  categories: string[];
  /** 言葉（キャラ名など）。タイトルにどれかが含まれればよい */
  keywords: string[];
  /** 受注・予約のあるものだけ */
  preorderOnly: boolean;
  /** 地域（都道府県）。イベントにだけ効く。グッズは場所で絞らない */
  prefectures: string[];
  /** 次から入れない種類・名前（2026-12-28。続けて外すと聞く。sql/2026-12-28-autoadd-exclude.sql）。無ければ何も外さない。
   *  種類・言葉を並べている条件では、並べた物が先（ここにあっても効かない）。除外を知らない古い画面で選び直しても、選んだとおりに入る */
  excludeCategories?: string[];
  excludeKeywords?: string[];
};

/** 照らす予定。DB の行（fromEventRow）でも、画面の CalendarEvent でも渡せる形 */
export type AutoAddEvent = {
  title: string;
  workId?: string | null;
  /** 'アクスタ' か '["アクスタ","グッズ"]' のような JSON の文字列 */
  category?: string | null;
  type?: string | null;
  date?: string | null;
  endDate?: string | null;
  dateLabel?: string | null;
  isOrderMade?: boolean | null;
  preorderStart?: string | null;
  preorderEnd?: string | null;
  prefecture?: string | null;
};

// src/lib/constants.ts の GOODS_SUBCATEGORIES・src/design/tokens.ts の GOODS_PARENT / EVENT_PARENT と同じ中身
const GOODS_SUB = ['くじ', 'ガチャ', 'プライズ', '食玩', 'ぬい', 'アクスタ', '缶バッジ', 'キーホルダー', 'フィギュア', 'ステッカー', 'アパレル', '文房具', 'カード', '円盤', 'コスメ', 'ガジェット', '雑貨'];
const GOODS_PARENT = ['グッズ', 'グルメ', '書籍'];
const EVENT_PARENT = ['イベント', 'アニメ・映画', '誕生日', 'キャンペーン'];
/** 条件で選べるカテゴリ（グッズのとき・イベントのとき）。「グッズ」「イベント」そのものは種類で選ぶので入れない */
export const AUTO_ADD_GOODS_CATEGORIES = [...GOODS_SUB, '書籍', 'グルメ'];
export const AUTO_ADD_EVENT_CATEGORIES = ['アニメ・映画', 'キャンペーン', '誕生日', 'グルメ'];

/** 1つの条件に入れられる数（DB の check と同じ。sql/2026-12-16-auto-add-rules.sql） */
export const AUTO_ADD_MAX_KEYWORDS = 10;
export const AUTO_ADD_MAX_KEYWORD_LENGTH = 30;
/** 1つの条件で外せる名前の数（DB の check と同じ。sql/2026-12-28-autoadd-exclude.sql） */
export const AUTO_ADD_MAX_EXCLUDE_KEYWORDS = 30;
/** 1人が持てる条件の数 */
export const AUTO_ADD_MAX_RULES = 20;

// カテゴリの書き方のゆれ（人が打った・店の表記のまま入った）を、選ぶ画面の名前に寄せる
const CATEGORY_ALIAS: Record<string, string> = {
  '缶バッチ': '缶バッジ', 'カンバッジ': '缶バッジ', 'カンバッチ': '缶バッジ',
  'アクリルスタンド': 'アクスタ', 'ぬいぐるみ': 'ぬい', 'ヌイ': 'ぬい',
  'アクリルキーホルダー': 'キーホルダー', 'アクキー': 'キーホルダー',
  'シール': 'ステッカー', '一番くじ': 'くじ', 'ガチャガチャ': 'ガチャ', 'カプセルトイ': 'ガチャ',
  'Blu-ray': '円盤', 'DVD': '円盤', 'CD': '円盤', '本': '書籍', 'コミック': '書籍', '映画': 'アニメ・映画', 'アニメ': 'アニメ・映画',
};

function normCategory(c: string): string {
  const s = c.normalize('NFKC').trim();
  return CATEGORY_ALIAS[s] ?? s;
}

/** events.category を配列にする。'アクスタ' でも '["アクスタ","グッズ"]' でも読む */
export function eventCategories(category: string | null | undefined): string[] {
  if (!category) return [];
  let list: unknown[] = [category];
  if (category.trim().startsWith('[')) {
    try { const p = JSON.parse(category); if (Array.isArray(p)) list = p; } catch { /* JSON でなければ1つの名前として読む */ }
  }
  return [...new Set(list.filter((c): c is string => typeof c === 'string').map(normCategory).filter(Boolean))];
}

/** グッズかイベントか。src/design/tokens.ts の deriveItemType と同じ決め方（探すのグッズ／イベントと揃える） */
export function eventKind(e: AutoAddEvent): 'goods' | 'event' {
  const cats = eventCategories(e.category);
  if (cats.some((c) => EVENT_PARENT.includes(c))) return 'event';
  if (cats.includes('グルメ') && e.date && e.endDate && e.endDate > e.date) return 'event';
  if (cats.some((c) => GOODS_PARENT.includes(c) || GOODS_SUB.includes(c))) return 'goods';
  return e.type === 'goods' ? 'goods' : 'event';
}

/** 「缶バッジ」のように、外すときの単位になる種類。まとめの名前（グッズ。ほかの種類もあるときのイベント）は数えない */
export function specificCategories(category: string | null | undefined): string[] {
  const cats = eventCategories(category).filter((c) => c !== 'グッズ');
  return cats.length > 1 ? cats.filter((c) => c !== 'イベント') : cats;
}

/** 次から入れない物か。種類は、その予定の種類がぜんぶ外した物のときだけ（アクスタと缶バッジのセットは、缶バッジを外していても入る。
 *  種類を並べた条件から缶バッジを抜いたときと同じ）。名前は、題に入っていれば外す */
function isExcluded(rule: AutoAddRule, e: AutoAddEvent): boolean {
  if (!rule.categories.length && rule.excludeCategories?.length) {
    const no = new Set(rule.excludeCategories.map(normCategory));
    const cats = specificCategories(e.category);
    if (cats.length && cats.every((c) => no.has(c))) return true;
  }
  if (!rule.keywords.length && rule.excludeKeywords?.length) {
    const title = normText(e.title ?? '');
    if (rule.excludeKeywords.map(normText).some((w) => w && title.includes(w))) return true;
  }
  return false;
}

/** 言葉を比べる前にそろえる: 全角半角・大文字小文字・ひらがなとカタカナ・空白と中黒の有無 */
export function normText(s: string): string {
  return s.normalize('NFKC').toLowerCase()
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・･]/g, '');
}

/** 「東京都」→「東京」。「京都」は「京」にしない（src/lib/api.ts の normalizePrefecture は末尾を1文字落とすだけだが、
 *  DB に入っている値は「京都府」「京都」のどちらもあるので、3文字以上のときだけ落とす） */
export function normPrefecture(p: string | null | undefined): string {
  const s = (p ?? '').normalize('NFKC').trim();
  return s.length >= 3 && s !== '北海道' ? s.replace(/[都府県]$/, '') : s;
}

/** 「上旬」「春頃」のような幅のある日付は、行の日付（時期の始まり）が過ぎても、その時期が終わるまでは続いている */
function lastDay(e: AutoAddEvent): string | null {
  const days = [e.endDate, e.date, e.preorderEnd].filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}/.test(d)).map((d) => d.slice(0, 10));
  if (e.dateLabel && e.date && /^\d{4}-\d{2}/.test(e.date)) {
    const y = Number(e.date.slice(0, 4)), m = Number(e.date.slice(5, 7));
    // 季節（春頃など）は3か月、それ以外（上旬・中・下旬）はその月の終わりまで
    const end = /頃$/.test(e.dateLabel) ? new Date(Date.UTC(y, m + 2, 0)) : new Date(Date.UTC(y, m, 0));
    days.push(end.toISOString().slice(0, 10));
  }
  return days.length ? days.sort()[days.length - 1] : null;
}

/** これからの予定か（today は 'YYYY-MM-DD'・日本時間）。日付がどれも過ぎた予定は、条件に合っても入れない
 *  （店の在庫品を巡回で拾ったときに、去年発売のグッズがカレンダーに入るのを防ぐ）。日付の無い予定は「これから」に数える */
export function isUpcoming(e: AutoAddEvent, today: string): boolean {
  const last = lastDay(e);
  return !last || last >= today;
}

/** 受注・予約があって、まだ締め切られていないか */
function hasOpenPreorder(e: AutoAddEvent, today: string): boolean {
  if (!(e.isOrderMade || e.preorderStart || e.preorderEnd)) return false;
  return !e.preorderEnd || e.preorderEnd.slice(0, 10) >= today;
}

/** 条件に予定が当たるか。**作品をフォローしているか・プレミアムか・非表示かは見ない**（呼ぶ側で先に確かめる） */
export function matchesRule(rule: AutoAddRule, e: AutoAddEvent, today: string): boolean {
  if (!e.workId) return false;
  if (rule.workId && rule.workId !== e.workId) return false;
  if (!isUpcoming(e, today)) return false;
  const kind = eventKind(e);
  if (rule.kind && rule.kind !== kind) return false;
  if (rule.categories.length) {
    const want = new Set(rule.categories.map(normCategory));
    if (!eventCategories(e.category).some((c) => want.has(c))) return false;
  }
  const words = rule.keywords.map(normText).filter(Boolean);
  if (words.length) {
    const title = normText(e.title ?? '');
    if (!words.some((w) => title.includes(w))) return false;
  }
  if (rule.preorderOnly && !hasOpenPreorder(e, today)) return false;
  // 地域はイベントにだけ効かせる。場所の分からないイベントは外す（探すの地域の絞り込みと同じ）
  if (rule.prefectures.length && kind === 'event') {
    const pref = normPrefecture(e.prefecture);
    if (!pref || !rule.prefectures.map(normPrefecture).includes(pref)) return false;
  }
  return !isExcluded(rule, e);
}

function strings(v: unknown, max: number, maxLength: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const s = x.normalize('NFKC').trim().slice(0, maxLength);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** 外から来た値（DB の行・AI の返事・画面の入力）を、決まった形の条件にする。知らない値は捨てる */
export function cleanRule(raw: {
  workId?: unknown; kind?: unknown; categories?: unknown; keywords?: unknown; preorderOnly?: unknown; prefectures?: unknown;
  excludeCategories?: unknown; excludeKeywords?: unknown;
}): AutoAddRule {
  const noCategories = strings(raw.excludeCategories, 30, 20).map(normCategory);
  const noKeywords = strings(raw.excludeKeywords, AUTO_ADD_MAX_EXCLUDE_KEYWORDS, AUTO_ADD_MAX_KEYWORD_LENGTH);
  return {
    workId: typeof raw.workId === 'string' && raw.workId ? raw.workId : null,
    kind: raw.kind === 'goods' || raw.kind === 'event' ? raw.kind : null,
    categories: strings(raw.categories, 30, 20).map(normCategory),
    keywords: strings(raw.keywords, AUTO_ADD_MAX_KEYWORDS, AUTO_ADD_MAX_KEYWORD_LENGTH),
    preorderOnly: raw.preorderOnly === true,
    prefectures: strings(raw.prefectures, 47, 4).map(normPrefecture),
    // 空のときは付けない（除外の無い条件は、これまでと同じ形のまま）
    ...(noCategories.length ? { excludeCategories: noCategories } : {}),
    ...(noKeywords.length ? { excludeKeywords: noKeywords } : {}),
  };
}

/** auto_add_rules の行 → 条件。除外の列がまだ無い DB の行でも読める（除外なしになる） */
export function ruleFromRow(r: Record<string, unknown>): AutoAddRule {
  return cleanRule({ workId: r.work_id, kind: r.kind, categories: r.categories, keywords: r.keywords, preorderOnly: r.preorder_only, prefectures: r.prefectures, excludeCategories: r.exclude_categories, excludeKeywords: r.exclude_keywords });
}

/** events の行 → 照らす予定 */
export function eventFromRow(r: Record<string, unknown>): AutoAddEvent {
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    title: typeof r.title === 'string' ? r.title : '',
    workId: s(r.work_id), category: s(r.category), type: s(r.type),
    date: s(r.event_date), endDate: s(r.end_date), dateLabel: s(r.date_label),
    isOrderMade: r.is_order_made === true, preorderStart: s(r.preorder_start_date), preorderEnd: s(r.preorder_end_date),
    prefecture: s(r.prefecture),
  };
}

/** 一覧の1行に出す要約。「ハイキュー!! の研磨 アクスタ・缶バッジ（受注のみ）」 */
export function ruleSummary(rule: AutoAddRule, workName: string | null): string {
  const what = [
    rule.keywords.join('・'),
    rule.categories.length ? rule.categories.join('・') : rule.kind === 'goods' ? 'グッズ' : rule.kind === 'event' ? 'イベント' : rule.keywords.length ? '' : '予定ぜんぶ',
  ].filter(Boolean).join(' ');
  const tail = [
    rule.categories.length && rule.kind === 'event' ? 'イベント' : '',
    rule.preorderOnly ? '受注のみ' : '',
    rule.prefectures.length ? (rule.prefectures.length > 3 ? `${rule.prefectures.slice(0, 3).join('・')}ほか` : rule.prefectures.join('・')) : '',
  ].filter(Boolean).join('・');
  return `${workName ? `${workName} の` : 'フォロー中の作品の'}${what}${tail ? `（${tail}）` : ''}`;
}
