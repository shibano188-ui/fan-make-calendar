import { pushAppState, clearSyncedAppState } from './appState';

export const POST_CATEGORIES = ['書籍', 'グッズ', 'イベント', '誕生日', 'アニメ・映画', 'グルメ', 'キャンペーン'] as const;

// ─── クローズドテスト中の暫定フラグ（作品2つフェーズ）─────────────────────
// 作品タブの「人気のカレンダー」表示。作品が増えたら true に戻す
export const SHOW_POPULAR_CALENDARS = false;

/** 表示名を設定していない人の呼び名。名前を出す場所は必ずこれで埋める。
 *  空欄のまま「投稿: 」の行ごと消すと、誰が出したのか分からない投稿になる。
 *  ブロックや通報は user_id で動くので、名前が共通でも支障は無い。 */
export const ANON_NAME = '名無しさん';
/** 自分のアイコン（絵文字）を選んでいないときに出すもの。マイページとホームで同じものにする */
export const DEFAULT_AVATAR = '🐝';
// 初回起動時のオンボーディング案内。再度出すなら true に戻す
export const SHOW_ONBOARDING = true;
// 案内を見終わった印。バナー広告を伏せる判断（adSuppress.ts）でも読むのでここに置く
export const ONBOARDING_KEY = 'fan_onboarding_done_v2';
/** 課金の案内（/premium）を一度でも開いたか。前からの人にも、新しい案内を1回だけ見せるのに使う（2026-11-26 柴野） */
export const PAYWALL_SEEN_KEY = 'fan_paywall_seen_v1';
/** 初回オンボーディングのAI体験（/post?demo=1）をやり終えたか。
 *  投稿画面から戻ってきたときに、最後のカードを「自分の推しでやってみる」に切り替えるために使う。
 *  オンボーディングを閉じるときに一緒に消す。 */
export const ONBOARDING_DEMO_KEY = 'fan_onboarding_demo_done';
/** オンボーディングの作品選びで、必ず候補に出す作品（名前で照合）。SNS で予定表を出している8作品と同じ
 *  （scripts/sns-schedule/works.mjs）。ほかの候補は予定の多い順に後ろへ並べる。
 *  前は新しい人全員にちいかわ・ハイキュー!! を自動でフォローさせていたが、2026-09-29 にやめた（柴野） */
export const ONBOARDING_FEATURED_WORKS = ['葬送のフリーレン', '呪術廻戦', 'ハイキュー!!', '進撃の巨人', '鬼滅の刃', '僕のヒーローアカデミア', 'ちいかわ', 'ブルーロック'];
/** オンボーディングの続き（本物の画面での案内）の今の段階。作品を選んで「次へ」を押すと始まり、ベルを押すと消える。
 *  途中でアプリを閉じても、次の起動でこの段階から続ける（OnboardingTour.tsx） */
export const TOUR_STEP_KEY = 'fan_tour_step_v1';
/** 案内の中でいいねした予定の id。カレンダーでその日を開いて見せるために使う */
export const TOUR_EVENT_KEY = 'fan_tour_event_v1';
/** 案内のカード（OnboardingCards）の途中の覚え書き。並べたカードと、どこまで決めたか */
export const TOUR_CARDS_KEY = 'fan_tour_cards_v1';
/** 案内の段階が変わったことを知らせる window のイベント名 */
export const TOUR_EVENT = 'fan-tour';
/** いいねした（外したときは出さない）ことを知らせる window のイベント名。detail は予定の id */
export const LIKED_EVENT = 'fan-liked';
/** ベルを押して、通知の許可を聞き終えたことを知らせる window のイベント名 */
export const BELL_EVENT = 'fan-bell';
/** 予定の通知のON／OFFが変わった合図。ベルの表示をそろえる */
export const NOTIFY_CHANGE_EVENT = 'fan-notify-change';
/** フォローが画面の外で変わったことを知らせる window のイベント名（workImages.ts の fan-work-images と同じ流儀）。
 *  オンボーディングは開いているホームの上に重なるので、ホームは user が変わらない限り読み直さない。これで読み直させる */
export const FOLLOWS_EVENT = 'fan-follows';

/** 起動したときに最初に出す画面。カレンダーが主役のアプリなので既定はカレンダー。
 *  ホームに戻すなら '/' にする。 */
export const START_PATH: string = '/saved';

// 起動して START_PATH に差し替えた印。カレンダーが最初の1回だけ読む（週の帯から始めるため）
let bootAtStart = false;
export const markBootAtStart = () => { bootAtStart = true; };
export const isBootAtStart = () => bootAtStart;
export const clearBootAtStart = () => { bootAtStart = false; };

// ─── 一度きりのヒント（コンテキスト内チュートリアル用） ─────────────────
// 初めて呼ばれたときだけ true（＝ヒントを出す）。以後は false。端末ごと・localStorage。
export function oneShotTip(key: string): boolean {
  const k = `fan_tip_${key}`;
  try {
    if (localStorage.getItem(k)) return false;
    localStorage.setItem(k, '1');
    return true;
  } catch { return false; }
}

// 未完成機能は「近日」表示にして操作不可にする。実装が整ったら true に戻す。
export const FEATURE_GOOGLE_CALENDAR = false;
export const FEATURE_PREMIUM = true;

// イベントで物販あり＝このカテゴリを付ける。探す→グッズ一覧にもそのイベントを出す。
export const GOODS_TAG = 'グッズあり';

// ─── グッズのサブ種別（入れ子。グッズ選択時のみ表示・任意） ─────────────
export const GOODS_PARENT = 'グッズ';
export const GOODS_SUBCATEGORIES = ['くじ', 'ガチャ', 'プライズ', '食玩', 'ぬい', 'アクスタ', '缶バッジ', 'キーホルダー', 'フィギュア', 'ステッカー', 'アパレル', '文房具', 'カード', '円盤', 'コスメ', 'ガジェット', '雑貨'] as const;
export function isGoodsSubcategory(c: string): boolean {
  return (GOODS_SUBCATEGORIES as readonly string[]).includes(c);
}
/** 種別が含まれていれば親「グッズ」を補完（先頭に）。重複は作らない。 */
export function normalizeGoodsCategories(cats: string[]): string[] {
  const hasSub = cats.some(isGoodsSubcategory);
  if (hasSub && !cats.includes(GOODS_PARENT)) return [GOODS_PARENT, ...cats];
  return cats;
}

// ─── カテゴリカラー ───────────────────────────────────────────────────
// 既知カテゴリの固定色
export const CATEGORY_COLOR_MAP: Record<string, string> = {
  '書籍': '#4a9eff',
  'グッズ': '#a855f7',
  'イベント': '#f97316',
  '誕生日': '#ec4899',
  'アニメ・映画': '#06b6d4',
  'グルメ': '#f59e0b',
  'キャンペーン': '#8b5cf6',
  // ↓ 旧カテゴリ（既存データの表示色を保つため残す）
  '単行本': '#4a9eff',
  '映画': '#22c55e',
  'アニメ': '#06b6d4',
  'コラボ': '#ef4444',
};
// 未知・カスタムカテゴリへのフォールバックカラーパレット
const CATEGORY_FALLBACK_PALETTE = [
  '#4a9eff', '#a855f7', '#f97316', '#ec4899', '#22c55e',
  '#f59e0b', '#06b6d4', '#84cc16', '#ef4444', '#8b5cf6',
];
/** カテゴリ文字列から左ボーダー用カラーを返す。カテゴリ未設定は null */
export function getCategoryColor(category?: string): string | null {
  if (!category) return null;
  if (CATEGORY_COLOR_MAP[category]) return CATEGORY_COLOR_MAP[category];
  // 未知カテゴリ: 文字列ハッシュで決定論的に色を割り当て（何が来ても同じ色が返る）
  let hash = 0;
  for (let i = 0; i < category.length; i++) {
    hash = ((hash << 5) - hash) + category.charCodeAt(i);
    hash |= 0;
  }
  return CATEGORY_FALLBACK_PALETTE[Math.abs(hash) % CATEGORY_FALLBACK_PALETTE.length];
}

// ─── 複数カテゴリ: categoryフィールドのパース/シリアライズ ───────────
// linkと同じ流儀: 単一はプレーン文字列、複数はJSON配列文字列で保存。
// 既存の単一カテゴリデータ（プレーン文字列）はそのまま [文字列] として読める。
export function parseCategories(category?: string | null): string[] {
  if (!category) return [];
  try {
    const parsed = JSON.parse(category);
    if (Array.isArray(parsed)) return (parsed as unknown[]).filter(s => typeof s === 'string' && s) as string[];
    return [category];
  } catch { return [category]; }
}
export function serializeCategories(cats: string[]): string | undefined {
  const filtered = cats.map(s => s.trim()).filter(Boolean);
  if (filtered.length === 0) return undefined;
  if (filtered.length === 1) return filtered[0];
  return JSON.stringify(filtered);
}
/** 複数カテゴリのうち先頭の色を返す（左ボーダー/ドット色用）。未設定は null */
export function getPrimaryCategoryColor(category?: string | null): string | null {
  return getCategoryColor(parseCategories(category)[0]);
}

/** チップ表示用カテゴリ: グッズの種別がある時は冗長な親「グッズ」を省く（枠色はgetPrimaryで紫が残る） */
export function displayCategories(category?: string | null): string[] {
  const cats = parseCategories(category);
  if (cats.includes(GOODS_PARENT) && cats.some(isGoodsSubcategory)) {
    return cats.filter(c => c !== GOODS_PARENT);
  }
  return cats;
}

// AI応答のカテゴリ候補（トップ＋グッズ種別）。未知の文字列は捨てる
const KNOWN_CATEGORIES = new Set<string>([...POST_CATEGORIES, ...GOODS_SUBCATEGORIES]);
/** AI応答の raw.categories(配列) or raw.category(旧・単一) を、既知カテゴリに絞り込み、
 *  親グッズを補完して、シリアライズ済み文字列（単一=文字列 / 複数=JSON配列文字列）にする */
export function categoriesFromRaw(raw: { categories?: unknown; category?: unknown }): string | null {
  let cats: string[] = [];
  if (Array.isArray(raw.categories)) {
    cats = (raw.categories as unknown[]).filter(c => typeof c === 'string') as string[];
  } else if (typeof raw.category === 'string') {
    cats = [raw.category];
  }
  cats = [...new Set(cats.map(c => c.trim()).filter(c => KNOWN_CATEGORIES.has(c)))];
  return serializeCategories(normalizeGoodsCategories(cats)) ?? null;
}

// ─── 複数リンク: linkフィールドのパース/シリアライズ ─────────────────
// 単一URLはそのまま文字列、複数URLはJSON配列文字列で保存
export function parseLinks(link?: string): string[] {
  if (!link) return [];
  try {
    const parsed = JSON.parse(link);
    if (Array.isArray(parsed)) return (parsed as unknown[]).filter(s => typeof s === 'string' && s) as string[];
    return [link];
  } catch { return [link]; }
}
export function serializeLinks(links: string[]): string | undefined {
  const filtered = links.map(s => s.trim()).filter(Boolean);
  if (filtered.length === 0) return undefined;
  if (filtered.length === 1) return filtered[0];
  return JSON.stringify(filtered);
}

export function parseImageUrls(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return (parsed as unknown[]).filter(s => typeof s === 'string' && s) as string[];
    return [raw];
  } catch { return [raw]; }
}
export function serializeImageUrls(urls: string[]): string | undefined {
  const filtered = urls.filter(Boolean);
  if (filtered.length === 0) return undefined;
  if (filtered.length === 1) return filtered[0];
  return JSON.stringify(filtered);
}
export type PostCategory = (typeof POST_CATEGORIES)[number];

const CATEGORY_FILTERS_KEY = 'fan_category_filters';
export function loadCategoryFilters(): Record<string, string[]> {
  try { return JSON.parse(localStorage.getItem(CATEGORY_FILTERS_KEY) ?? '{}'); }
  catch { return {}; }
}
export function saveCategoryFilters(filters: Record<string, string[]>): void {
  localStorage.setItem(CATEGORY_FILTERS_KEY, JSON.stringify(filters));
}

/**
 * アカウントが変わるとき（ログアウト・別アカウントでログイン）に消すキャッシュ。
 *
 * 判断基準は「サーバーに正があるか」の一点。
 *   消す  = サーバーの値のキャッシュ。前アカウントの値が残ると次のアカウントで嘘を表示する。
 *           再ログインすればサーバーから復元される。
 *   残す  = 端末にしか存在しないユーザーデータ（重要フラグ・通知ベル・非表示作品・
 *           作品ごとの色・各種フィルタ）。消すと二度と戻らないので絶対に触らない。
 *
 * localStorage.clear() は後者まで巻き込むため、ログアウトでは使わないこと。
 */
const ACCOUNT_SCOPED_KEYS = [
  'fan_liked_event_ids',    // likes テーブル
  'fan_calendar_event_ids', // calendar_adds テーブル
  'fan_reactions',          // reactions テーブル
  'fan_saved_events_v1',    // 保存した予定の控え（savedStore.ts）
  'fan_followed_works_v1',  // フォロー中の作品の控え（カレンダー上部の並び）
];

export function clearAccountScopedCache(): void {
  for (const k of ACCOUNT_SCOPED_KEYS) {
    try { localStorage.removeItem(k); } catch { /* noop */ }
  }
  // マイページの中身の控え（lib/mineCache.ts。鍵に利用者の id が付く）
  try { Object.keys(localStorage).filter((k) => k.startsWith('swr:mypage:')).forEach((k) => localStorage.removeItem(k)); } catch { /* noop */ }
  // 重要マーク・通知ベル・非表示作品・配色はサーバーに写しがある場合のみ捨てる
  // （ログインし直せば戻る）。未同期なら端末に残す。
  clearSyncedAppState();
}

// ─── 発見タブ: ❤️いいね（ソーシャルいいね、削除しても残る） ─────────
const LIKED_EVENTS_KEY = 'fan_liked_event_ids';
export function loadLikedEventIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(LIKED_EVENTS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
export function saveLikedEventIds(ids: Set<string>): void {
  localStorage.setItem(LIKED_EVENTS_KEY, JSON.stringify([...ids]));
}
export function addLikedEventId(id: string): Set<string> {
  const set = loadLikedEventIds();
  set.add(id);
  saveLikedEventIds(set);
  return new Set(set);
}

// ─── like_session キーの掃除 ──────────────────────────────────────
// クールダウンが完全に終わったキー（resetAt 経過済み）のみ削除する。
// 進行中の連打カウント（resetAt=0 で tapsUsed<上限）は残す＝挙動は不変。
export function cleanupLikeSessions(): void {
  try {
    const now = Date.now();
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('like_session:')) continue;
      try {
        const s = JSON.parse(localStorage.getItem(key) ?? '{}') as { resetAt?: number };
        if (s.resetAt && s.resetAt > 0 && now >= s.resetAt) toRemove.push(key);
      } catch { toRemove.push(key); }
    }
    toRemove.forEach(k => localStorage.removeItem(k));
  } catch { /* noop */ }
}

// ─── いいねタップ総数カウンター ────────────────────────────────────
const TOTAL_LIKES_GIVEN_KEY = 'fan_total_likes_given';
export function loadTotalLikesGiven(): number {
  try { return parseInt(localStorage.getItem(TOTAL_LIKES_GIVEN_KEY) ?? '0', 10) || 0; }
  catch { return 0; }
}
export function incrementTotalLikesGiven(): void {
  localStorage.setItem(TOTAL_LIKES_GIVEN_KEY, String(loadTotalLikesGiven() + 1));
}

// ─── マイカレンダー管理: カレンダーに追加済みのイベントID ──────────
// likedEventIdsとは独立。削除するとここから除かれる。
const CALENDAR_EVENTS_KEY = 'fan_calendar_event_ids';
export function loadCalendarEventIds(): Set<string> {
  try {
    const raw = localStorage.getItem(CALENDAR_EVENTS_KEY);
    if (raw !== null) return new Set(JSON.parse(raw) as string[]);
    // 初回起動: likedEventIdsから移行
    const liked = loadLikedEventIds();
    if (liked.size > 0) saveCalendarEventIds(liked);
    return new Set(liked);
  } catch { return new Set(); }
}
export function saveCalendarEventIds(ids: Set<string>): void {
  localStorage.setItem(CALENDAR_EVENTS_KEY, JSON.stringify([...ids]));
}
export function addCalendarEventId(id: string): Set<string> {
  const set = loadCalendarEventIds();
  set.add(id);
  saveCalendarEventIds(set);
  return new Set(set);
}
// ─── 発見タブ: 閲覧済み（スクロールで画面に入った）イベントID ──────
// 端末ごと。新着＝未閲覧の判定に使う。
const SEEN_EVENTS_KEY = 'fan_seen_event_ids';
export function loadSeenEventIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_EVENTS_KEY);
    return raw !== null ? new Set(JSON.parse(raw) as string[]) : new Set();
  } catch { return new Set(); }
}
// 通知リードタイム（何日前に通知するか）。一括設定。
const NOTIFY_LEAD_KEY = 'fan_notify_lead_days';
/** 何日前に知らせるか。0＝当日のみ（前もっての通知は出さず、当日の朝だけ） */
export function loadNotifyLeadDays(): number {
  const raw = localStorage.getItem(NOTIFY_LEAD_KEY);
  const v = Number(raw);
  return raw != null && Number.isFinite(v) && v >= 0 ? v : 3;
}
export function saveNotifyLeadDays(days: number): void {
  try { localStorage.setItem(NOTIFY_LEAD_KEY, String(days)); } catch { /* noop */ }
}

export function addSeenEventId(id: string): void {
  const s = loadSeenEventIds();
  if (s.has(id)) return;
  s.add(id);
  saveSeenEventIds(s);
}
/** 新着で「見た」を覚えるキー。再入荷した予定は再入荷ごとに別のキーにして、前に見た予定でもまた新着に出す（2026-12-02） */
export function seenKeyOf(e: { id: string; restockedAt?: string }): string {
  return e.restockedAt ? `${e.id}@${e.restockedAt}` : e.id;
}
/** 未閲覧かつ直近7日以内に作成された＝新着。id には seenKeyOf の値を渡す */
export function isNewItem(id: string, createdAt: string | undefined, seen: Set<string>): boolean {
  if (!createdAt || seen.has(id)) return false;
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && Date.now() - t < 7 * 86400000;
}
// アカウントへ写すのは、少し待ってまとめて（ストーリーをめくるたび・スクロールで見るたびに書くと多すぎる）。
// 起動時はサーバーの値が正になるので、端末で増えた分は必ず上げておく（上げ損ねると次の起動で未読に戻る）
let seenPushTimer: ReturnType<typeof setTimeout> | null = null;
let seenPending: string[] | null = null;
function flushSeenPush(): void {
  if (seenPushTimer) { clearTimeout(seenPushTimer); seenPushTimer = null; }
  if (seenPending) { pushAppState('seen_event_ids', seenPending); seenPending = null; }
}
// 待っている間にアプリを閉じると、最後に見た分がアカウントに届かず、次の起動で未読に戻っていた
// （「全部見たのに新着が1件残る」2026-10-04）。裏に回る・閉じるときは待たずに上げる
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSeenPush(); });
  window.addEventListener('pagehide', flushSeenPush);
}
export function saveSeenEventIds(ids: Set<string>): void {
  try {
    // 肥大化防止に直近5000件だけ保持
    const arr = [...ids].slice(-5000);
    localStorage.setItem(SEEN_EVENTS_KEY, JSON.stringify(arr));
    seenPending = arr;
    if (seenPushTimer) clearTimeout(seenPushTimer);
    seenPushTimer = setTimeout(flushSeenPush, 3000);
  } catch { /* 容量超過等は無視 */ }
}

export function removeCalendarEventId(id: string): Set<string> {
  const set = loadCalendarEventIds();
  set.delete(id);
  saveCalendarEventIds(set);
  return new Set(set);
}

// ─── 重要フラグ: 自分だけに見える優先度マーク ──────────────────────
// ─── 通知ベル ──────────────────────────────────────────────────────────
const BELL_EVENTS_KEY = 'fan_bell_event_ids';
export function loadBellEventIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(BELL_EVENTS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
export function saveBellEventIds(ids: Set<string>): void {
  localStorage.setItem(BELL_EVENTS_KEY, JSON.stringify([...ids]));
  pushAppState('bell_event_ids', [...ids]);
}
export function toggleBellEventId(id: string): Set<string> {
  const set = loadBellEventIds();
  if (set.has(id)) set.delete(id); else set.add(id);
  saveBellEventIds(set);
  return new Set(set);
}

const IMPORTANT_EVENTS_KEY = 'fan_important_event_ids';
export function loadImportantEventIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(IMPORTANT_EVENTS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
export function saveImportantEventIds(ids: Set<string>): void {
  localStorage.setItem(IMPORTANT_EVENTS_KEY, JSON.stringify([...ids]));
  pushAppState('important_event_ids', [...ids]);
}
export function toggleImportantEventId(id: string): Set<string> {
  const set = loadImportantEventIds();
  if (set.has(id)) set.delete(id); else set.add(id);
  saveImportantEventIds(set);
  return new Set(set);
}

// ─── 通知ベルON/OFF（notifyEventIds）永続化 ───────────────────────────
// いいね済み予定のうち、ユーザーがベルをONにした予定だけがローカル通知の対象。
const NOTIFY_EVENTS_KEY = 'fan_notify_event_ids';
export function loadNotifyEventIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(NOTIFY_EVENTS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
export function saveNotifyEventIds(ids: Set<string>): void {
  localStorage.setItem(NOTIFY_EVENTS_KEY, JSON.stringify([...ids]));
  pushAppState('notify_event_ids', [...ids]);
}
export function isNotifyOn(id: string): boolean {
  return loadNotifyEventIds().has(id);
}
export function setNotifyOn(id: string, on: boolean): Set<string> {
  const set = loadNotifyEventIds();
  if (on) set.add(id); else set.delete(id);
  saveNotifyEventIds(set);
  window.dispatchEvent(new Event(NOTIFY_CHANGE_EVENT));
  return new Set(set);
}

/** 予定の通知が ON か（♡していることが前提）。2026-12-05 柴野:
 *   無料       … ベルを押した予定だけ（notify_event_ids）
 *   プレミアム … ♡しただけで ON。ベルで止めた予定だけ OFF（muted_event_ids。値下げ・再入荷と同じ止め方）。
 *               前は無料と同じくベルを押した予定だけで、♡だけの人には受付開始・締切が1通も届いていなかった。
 *  サーバー（api/_alerts.ts の wants）も同じ決め方で、受付開始・締切・値下げ・再入荷を送る */
export function isNotifyActive(id: string, premium: boolean): boolean {
  return premium ? !loadMutedEventIds().has(id) : isNotifyOn(id);
}

// ─── ベルを押したときにONにするもの（通知の設定ページで選ぶ・既定はどちらもON）──────
const BELL_PREFS_KEY = 'fan_bell_prefs';
export interface BellPrefs { reminder: boolean; price: boolean; onLike: boolean; }
// ♡で通知もONにする（onLike）は、2026-11-07 から既定を OFF にした（柴野「いいねで勝手に通知ONにするのはやめた方がいい」。
// カレンダーで右へ払うと通知ON にしたため）。前の既定のまま ON だった人も OFF に戻す: 自分で選び直した印（onLikeChosen）が
// 無ければ OFF として読む。通知の設定で ON にした人は、その印が付くので ON のまま
type StoredBellPrefs = Partial<BellPrefs> & { onLikeChosen?: boolean };
export function loadBellPrefs(): BellPrefs {
  try {
    const st = JSON.parse(localStorage.getItem(BELL_PREFS_KEY) ?? '{}') as StoredBellPrefs;
    // reminder・price（ベルを押したときに端末の通知・値下げを ON にするか）は、2026-12-05 に通知の設定から選ぶところを無くした。
    // 前に OFF にしていた人も戻せなくならないよう、どちらも ON として読む
    return { reminder: true, price: true, onLike: st.onLikeChosen ? st.onLike ?? false : false };
  } catch { return { reminder: true, price: true, onLike: false }; }
}
export function saveBellPrefs(p: BellPrefs, choseOnLike = false): void {
  let chosen = choseOnLike;
  try { chosen ||= !!(JSON.parse(localStorage.getItem(BELL_PREFS_KEY) ?? '{}') as StoredBellPrefs).onLikeChosen; } catch { /* noop */ }
  try { localStorage.setItem(BELL_PREFS_KEY, JSON.stringify({ ...p, ...(chosen ? { onLikeChosen: true } : {}) })); } catch { /* noop */ }
}

// 無料の人が受付前のグッズのベルを押したときの「受付開始の瞬間の通知はプレミアムで」も週1回まで（2026-10-05）
const INSTANT_HINT_KEY = 'fan_instant_hint_at';
export function takeInstantHint(now = Date.now()): boolean {
  try {
    const last = Number(localStorage.getItem(INSTANT_HINT_KEY) ?? 0);
    if (now - last < 7 * 86400000) return false;
    localStorage.setItem(INSTANT_HINT_KEY, String(now));
    return true;
  } catch { return false; }
}

// 無料の人がグッズのベルを押したときの「値下げ通知はプレミアムで」は週1回まで
const PRICE_HINT_KEY = 'fan_price_hint_at';
export function takePriceHint(now = Date.now()): boolean {
  try {
    const last = Number(localStorage.getItem(PRICE_HINT_KEY) ?? 0);
    if (now - last < 7 * 86400000) return false;
    localStorage.setItem(PRICE_HINT_KEY, String(now));
    return true;
  } catch { return false; }
}

// ─── 作品表示ON/OFF（hiddenWorkIds）永続化 ─────────────────────────────
const HIDDEN_WORK_IDS_KEY = 'fan_hidden_work_ids';
export function loadHiddenWorkIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_WORK_IDS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
export function saveHiddenWorkIds(ids: Set<string>): void {
  localStorage.setItem(HIDDEN_WORK_IDS_KEY, JSON.stringify([...ids]));
  pushAppState('hidden_work_ids', [...ids]);
}

// ─── 通知のミュート（値下げ・再入荷アラート）─────────────────────────
// アラートは「いいねしたグッズは自動で対象」なので、止めたいものだけをここに入れる（オプトアウト）。
// 作品ミュートは「非表示作品(hiddenWorkIds)」とは別物: あちらは一覧から消す、こちらは通知だけ止める。
const MUTED_EVENTS_KEY = 'fan_muted_event_ids';
export function loadMutedEventIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(MUTED_EVENTS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
/** 止めた印を付ける・外す（プレミアムのベル）。ベルの表示をそろえるため NOTIFY_CHANGE_EVENT も出す */
export function setMutedEventId(id: string, muted: boolean): void {
  const set = loadMutedEventIds();
  if (set.has(id) === muted) return;
  if (muted) set.add(id); else set.delete(id);
  localStorage.setItem(MUTED_EVENTS_KEY, JSON.stringify([...set]));
  pushAppState('muted_event_ids', [...set]);
  window.dispatchEvent(new Event(NOTIFY_CHANGE_EVENT));
}
export function toggleMutedEventId(id: string): Set<string> {
  const set = loadMutedEventIds();
  if (set.has(id)) set.delete(id); else set.add(id);
  localStorage.setItem(MUTED_EVENTS_KEY, JSON.stringify([...set]));
  pushAppState('muted_event_ids', [...set]);
  return new Set(set);
}

const MUTED_WORKS_KEY = 'fan_muted_work_ids';
export function loadMutedWorkIds(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(MUTED_WORKS_KEY) ?? '[]') as string[]); }
  catch { return new Set(); }
}
export function toggleMutedWorkId(id: string): Set<string> {
  const set = loadMutedWorkIds();
  if (set.has(id)) set.delete(id); else set.add(id);
  localStorage.setItem(MUTED_WORKS_KEY, JSON.stringify([...set]));
  pushAppState('muted_work_ids', [...set]);
  return new Set(set);
}

// ─── 地域フィルター: Calendar ↔ Discover 間で共有 ─────────────────────
const REGION_FILTER_KEY = 'fan_region_filter';
export type FilterMode = 'none' | 'pref' | 'region';
export interface RegionFilter {
  filterMode: FilterMode;
  filterValue: string | null;
  includeAdjacent: boolean;
}
export function loadRegionFilter(): RegionFilter {
  try {
    const raw = localStorage.getItem(REGION_FILTER_KEY);
    if (!raw) return { filterMode: 'none', filterValue: null, includeAdjacent: false };
    return JSON.parse(raw) as RegionFilter;
  } catch { return { filterMode: 'none', filterValue: null, includeAdjacent: false }; }
}
export function saveRegionFilter(filter: RegionFilter): void {
  localStorage.setItem(REGION_FILTER_KEY, JSON.stringify(filter));
}

// ─── イベントキュー（Xから共有してストックする機能）──────────────────────
export type ShareMode = 'stock' | 'immediate';
const SHARE_MODE_KEY = 'fan_share_mode';
const EVENT_QUEUE_KEY = 'fan_event_queue';

export interface QueuedEvent {
  title: string | null;
  date: string | null;
  dateLabel: string | null;
  time: string | null;
  endDate: string | null;
  endTime: string | null;
  category: string | null;
  prefecture: string | null;
  locationDetail: string | null;
  link: string | null;
  memo: string | null;
  imageUrl: string | null;
  sourceUrl: string | null;
  queuedAt: string;
}

export function loadShareMode(): ShareMode {
  return (localStorage.getItem(SHARE_MODE_KEY) as ShareMode) ?? 'stock';
}
export function saveShareMode(mode: ShareMode): void {
  localStorage.setItem(SHARE_MODE_KEY, mode);
}
export function loadEventQueue(): QueuedEvent[] {
  try { return JSON.parse(localStorage.getItem(EVENT_QUEUE_KEY) ?? '[]'); } catch { return []; }
}
export function addToEventQueue(event: Omit<QueuedEvent, 'queuedAt'>): void {
  const queue = loadEventQueue();
  queue.push({ ...event, queuedAt: new Date().toISOString() });
  localStorage.setItem(EVENT_QUEUE_KEY, JSON.stringify(queue));
}
export function removeFromEventQueue(indices: number[]): void {
  const queue = loadEventQueue();
  const next = queue.filter((_, i) => !indices.includes(i));
  localStorage.setItem(EVENT_QUEUE_KEY, JSON.stringify(next));
}
export function clearEventQueue(): void {
  localStorage.removeItem(EVENT_QUEUE_KEY);
}

// ─── 画像表示設定 ──────────────────────────────────────────────────────
const IMAGE_VISIBILITY_KEY = 'image_visibility';
export interface ImageVisibility { discover: boolean; list: boolean; }
export function loadImageVisibility(): ImageVisibility {
  try {
    const raw = localStorage.getItem(IMAGE_VISIBILITY_KEY);
    if (!raw) return { discover: true, list: true };
    return { discover: true, list: true, ...JSON.parse(raw) as Partial<ImageVisibility> };
  } catch { return { discover: true, list: true }; }
}
export function saveImageVisibility(v: ImageVisibility): void {
  localStorage.setItem(IMAGE_VISIBILITY_KEY, JSON.stringify(v));
}

// ─── FanHive公式（巡回ボットが投稿するアカウント。staff.role='bot'） ─────────────
// 名前の横に公式マークを出し、ブロックできないようにする。ほかの人は「FanHive」「公式」「運営」を表示名に使えない
// （同じ名前の人と見分けがつかなくならないように。柴野の判断・2026-09-28）。DB側でも止めている（sql/2026-09-28-official-account.sql）
export const OFFICIAL_USER_ID = 'db9b68bd-feef-451a-a882-188cfc075ee1';
export const isOfficialUser = (id?: string | null) => id === OFFICIAL_USER_ID;
/** ほかの人が使えない表示名か */
export function isReservedDisplayName(name: string): boolean {
  const n = name.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  return /fanhive|ファンハイブ|公式|運営/.test(n);
}
