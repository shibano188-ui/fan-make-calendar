import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { ticketFaces } from '../components/item/TicketArt';
import { useNavigate, useSearchParams, useNavigationType, useLocation } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, CalendarPlus, ChevronRight, EyeOff, Heart, Plus, SlidersHorizontal, X } from 'lucide-react';
import { ruleFromFilters, saveAutoAddDraft } from '../lib/autoAdd';
import type { CalendarEvent } from '../types';
import ItemCard from '../components/item/ItemCard';
import FilterPanel, { type Facet } from '../components/item/FilterPanel';
import WorkFollowSheet from '../components/WorkFollowSheet';
import ExpandingSearch, { SearchSideButtons } from '../components/ui/ExpandingSearch';
import WorkChipsRow, { nextExcluded } from '../components/WorkChipsRow';
import { loadSharedFilters, saveSharedFilters } from '../lib/sharedFilters';
import { loadWorkImages } from '../lib/workImages';
import { SkeletonList } from '../components/ui/Skeleton';
import LoadFailed from '../components/ui/LoadFailed';
import { deriveItemType, deriveStatus, todayStr, STATUS, type ItemStatus, type ItemType } from '../design/tokens';
import { listExploreEvents, listPastExploreEvents, getHomePrefecture, searchWorks, listAllParticipatedWorks, upsertParticipation, leaveCalendar, toggleLike, toggleCalendarAdd, listLikedEventIds, type Work } from '../lib/api';
import { parseCategories, loadSeenEventIds, saveSeenEventIds, isNewItem, seenKeyOf, GOODS_TAG } from '../lib/constants';
import { getCached, setCached, loadCachedLarge, setCachedLarge, EXPLORE_EVENTS_KEY } from '../lib/swrCache';
import { buildWorkColorMap } from '../lib/workColors';
import { logSearch } from '../lib/dataLogs';
import { addToCalendar } from '../lib/googleCalendar';
import { useToast } from '../components/ui/Toast';
import { REGIONS, ADJACENT } from '../lib/prefectures';
import { useLoadGate } from '../hooks/useLoadGate';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { haptic } from '../lib/haptics';
import AutoAddNudge from '../components/autoadd/AutoAddNudge';
import { usePremium, isPremiumCached, canFollowMore } from '../lib/premium';
import { usePremiumGate } from '../hooks/usePremiumGate';
import { useFollowGate } from '../hooks/useFollowGate';
import { storySince, freeCutoff, isStoryNew } from '../lib/story';
import { useAdBanner } from '../lib/useAdBanner';
import { useTourStep, finishTourNow } from '../components/OnboardingTour';
import { useBackToClose } from '../lib/backStack';
import { useSearchSuggest, SuggestList, normalizeSearch, namesByReading, matchesSearch } from '../components/ui/SearchSuggest';
import SwipeRow from '../components/ui/SwipeRow';
import Sheet from '../components/ui/Sheet';
import { useDismissed, dismissEvent, restoreEvent } from '../lib/dismissed';
import BirthdayShelf from '../components/birthday/BirthdayShelf';
import { isBirthdayEvent } from '../lib/birthday';
import EmptyWorkNudge from '../components/EmptyWorkNudge';
import { getLike } from '../lib/likeStore';
import { sendLike } from '../lib/likeQueue';
import { noteSearch } from '../lib/moments';
import { likeFlyEvent } from '../lib/likeFly';

const STATUS_ORDER: ItemStatus[] = ['preorder_soon', 'preorder', 'sale_soon', 'onsale', 'preorder_ended', 'ended', 'soldout'];

const PREF_TO_REGION: Record<string, string> = {};
for (const r of REGIONS) for (const p of r.prefectures) PREF_TO_REGION[p] = r.name;

function shiftMonths(base: string, n: number): string {
  const d = new Date(base + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return todayStr(d);
}

function loadExploreSession() {
  try { return JSON.parse(sessionStorage.getItem('explore_filters') ?? '{}'); } catch { return {}; }
}

/** 探すの一覧で、おまかせ登録のはじめかたを出す位置（これからの予定の何件目のあと） */
const NUDGE_AT = 5;
/** 予定がまだ無い作品の案内を出す位置。一覧の上に後から入れると、予定を押し下げたうえに見出しの裏へ隠れていた */
const EMPTY_AT = 10;

export default function Explore() {
  const navigate = useNavigate();
  const navType = useNavigationType(); // POP=戻る(復元) / PUSH=新規遷移(今日へ)
  const location = useLocation();
  // 直接開いた人は履歴が無いので、ホームへ出す（ItemDetail の goBack と同じ）
  const goBack = () => {
    haptic.select();
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };
  const [searchParams] = useSearchParams();
  const { user, lost, tries, retry } = useLoadGate();
  const { isHidden } = useHiddenContent(user?.id);
  const toast = useToast();
  const premium = usePremium();
  const followGate = useFollowGate();
  // 作品・状態・カテゴリ・地域・近くの は、ホーム・探す・カレンダーで共通（lib/sharedFilters.ts）
  // 絞り込みはプレミアム（2026-12-05 柴野・今いる人も）。無料の人には前に選んだ条件も当てない
  // （ホームの作品カードから「受付中」で来たときの条件と、作品の並びで隠すのは無料のまま）
  const filterOk = isPremiumCached();
  const _sf = filterOk ? loadSharedFilters() : { ...loadSharedFilters(), statuses: [], categories: [], prefs: [], regions: [], neighborActive: false };
  const _ss = loadExploreSession();
  const gate = usePremiumGate();
  // ホームの作品カードから来たとき（2026-10-04）: ?work=<id> でその作品だけ、?new=1 でその作品の新着だけ、?mode= でグッズ/イベント。
  // 「新着」はホームの作品の丸と同じもの（数え始めたあとに投稿され、まだ見ていない予定）。探すの「未読」（見ていない予定すべて）とは別。
  // この間は絞り込みを保存しない（前は「新着を見る」で入れた未読が残り、普通に探すを開いても未読だけ・何も出ない、になっていた）
  const [onlyWork, setOnlyWork] = useState<string | null>(searchParams.get('work'));
  // おまかせの「ほかの新着」から来たときは ?new=1 だけ（フォロー中の全作品の新着）。おまかせの条件に合う予定は state.except で外す（2026-12-28）
  const [newOnly, setNewOnly] = useState(searchParams.get('new') === '1');
  const [except] = useState(() => new Set<string>(((location.state as { except?: string[] } | null)?.except) ?? []));
  const paramMode = searchParams.get('mode');
  // ホームのイベントの「+◯件」から来た時は ?birthday=0。ホームの数に誕生日は入っていないので、ここでも外してそろえる（誕生日はタブで見られる）
  const noBirthday = searchParams.get('birthday') === '0';
  const [mode, setMode] = useState<ItemType>(paramMode === 'goods' || paramMode === 'event' ? paramMode : (_ss.mode ?? 'goods'));
  const [baseItems, setItems] = useState<CalendarEvent[] | null>(null);
  const [itemsFailed, setItemsFailed] = useState(false);
  // 終わった予定。「過去」を押したときだけ取って、これからの一覧に足す（2026-11-13 転送量を減らすため）
  const [pastItems, setPastItems] = useState<CalendarEvent[] | null>(null);
  const items = useMemo(() => {
    if (!baseItems || !pastItems?.length) return baseItems;
    const have = new Set(baseItems.map((e) => e.id));
    const extra = pastItems.filter((e) => !have.has(e.id));
    if (!extra.length) return baseItems;
    // 並びは取得順＝日付昇順を保つ（日付なしは末尾）
    const d = (e: CalendarEvent) => e.date ?? '9999';
    return [...extra, ...baseItems].sort((a, b) => d(a).localeCompare(d(b)) || a.id.localeCompare(b.id));
  }, [baseItems, pastItems]);
  const [query, setQuery] = useState(searchParams.get('q') ?? (newOnly ? '' : _ss.query) ?? '');
  // 検索の回数（絞り込みのヒントのきっかけ。打ち終えて少し待ったものだけ数える）
  useEffect(() => {
    if (query.trim().length < 2) return;
    const t = setTimeout(() => noteSearch(query), 1500);
    return () => clearTimeout(t);
  }, [query]);
  // ホームの作品カードの「受付中」から来たとき（?work=…&st=preorder・2026-11-19）は、その状態だけで開く（保存はしない）
  const paramStatus = searchParams.get('work') ? searchParams.get('st') : null;
  const [selectedStatuses, setSelectedStatuses] = useState<Set<string>>(paramStatus ? new Set([paramStatus]) : new Set(_sf.statuses));
  const [excludedWorks, setExcludedWorks] = useState<Set<string>>(new Set(_sf.excludedWorks));
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set(_sf.categories));
  const [selectedPrefs, setSelectedPrefs] = useState<Set<string>>(new Set(_sf.prefs));
  const [selectedRegions, setSelectedRegions] = useState<Set<string>>(new Set(_sf.regions));
  const [neighborActive, setNeighborActive] = useState<boolean>(_sf.neighborActive);
  const [homePref, setHomePref] = useState<string | null>(null);
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  // フォロー中の作品を読み終えたか。一覧はキャッシュから先に出るので、読み終える前に「0作品」として
  // フォローしていない人向けの案内が一瞬出ていた（2026-10-04 柴野「ヒヤヒヤする」）。読み終えるまでは読み込み中を出す
  const [followsReady, setFollowsReady] = useState(false);
  const [followsFailed, setFollowsFailed] = useState(false);
  // 上部の作品の並びに出す、フォロー中の作品（名前つき）
  const [followedWorks, setFollowedWorks] = useState<Work[]>([]);
  const [workImages, setWorkImages] = useState<Record<string, string>>(loadWorkImages);
  useEffect(() => {
    const onChange = () => setWorkImages(loadWorkImages());
    window.addEventListener('fan-work-images', onChange);
    return () => window.removeEventListener('fan-work-images', onChange);
  }, []);
  const [followSheetOpen, setFollowSheetOpen] = useState(false);
  const [workMatches, setWorkMatches] = useState<Work[]>([]);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [filterOpen, setFilterOpen] = useState<boolean>(filterOk && (_ss.filterOpen ?? false));
  // Android の戻るで閉じる（前は、ホーム・探す・カレンダー・マイページの上で開いているとアプリごと終わっていた）
  useBackToClose(filterOpen, () => setFilterOpen(false));

  // フィルター状態をsessionStorageに同期（作品で絞って開いている間は保存しない）
  useEffect(() => {
    if (onlyWork || newOnly) return;
    sessionStorage.setItem('explore_filters', JSON.stringify({
      mode, query,
      statuses: [...selectedStatuses],
      excludedWorks: [...excludedWorks],
      categories: [...selectedCategories],
      prefs: [...selectedPrefs],
      regions: [...selectedRegions],
      neighborActive, filterOpen,
    }));
    saveSharedFilters({
      statuses: [...selectedStatuses], excludedWorks: [...excludedWorks], categories: [...selectedCategories],
      prefs: [...selectedPrefs], regions: [...selectedRegions], neighborActive,
    });
  }, [mode, query, selectedStatuses, excludedWorks, selectedCategories, selectedPrefs, selectedRegions, neighborActive, filterOpen, onlyWork, newOnly]);
  const todayRef = useRef<HTMLDivElement>(null);
  // 今日の線が画面の外にあるか（上か下か）。中にあるときは「今日」のボタンを出さない
  const [todayAway, setTodayAway] = useState<'up' | 'down' | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  // スクロール対象を解決する。PhoneFrame(PC)は overflow-y-auto の独自コンテナ、
  // スマホ実機はフレームなし＝window。祖先を辿って最初のスクロールコンテナを返す。
  const resolveScroller = (): HTMLElement | Window => {
    let el: HTMLElement | null = pageRef.current;
    while (el) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') return el;
      el = el.parentElement;
    }
    return window;
  };
  const getScrollTop = (): number => {
    const s = resolveScroller();
    return s === window ? window.scrollY : (s as HTMLElement).scrollTop;
  };
  const setScrollTop = (top: number) => {
    const s = resolveScroller();
    if (s === window) window.scrollTo(0, top);
    else (s as HTMLElement).scrollTo(0, top);
  };

  // スティッキーヘッダーの高さぶんオフセットして「今日」を上端に合わせる
  const scrollToToday = (smooth = false) => {
    const el = todayRef.current;
    if (!el) return;
    el.style.scrollMarginTop = `${(headerRef.current?.offsetHeight ?? 0) + 6}px`;
    el.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  };

  // 再適用ループの世代カウンタ。ユーザーが操作を始めたら／ページを離れたら
  // カウンタを進めて走行中のループを即座に打ち切り、スクロールの主導権を返す。
  // （中断しないと、最大2秒間ユーザーのスクロールと喧嘩する。さらにアンマウント後も
  //   rAFが生き残り、移動先ページ（カレンダー等）のスクロールを引っ張るバグになる）
  const scrollLoopGen = useRef(0);
  const cancelScrollLoops = useCallback(() => { scrollLoopGen.current += 1; }, []);
  useEffect(() => {
    const opts: AddEventListenerOptions = { passive: true, capture: true };
    const cancel = () => cancelScrollLoops();
    window.addEventListener('wheel', cancel, opts);
    window.addEventListener('touchstart', cancel, opts);
    window.addEventListener('keydown', cancel, opts);
    return () => {
      window.removeEventListener('wheel', cancel, opts);
      window.removeEventListener('touchstart', cancel, opts);
      window.removeEventListener('keydown', cancel, opts);
      cancelScrollLoops();
    };
  }, [cancelScrollLoops]);

  // 初回表示用: 画像読み込み等でレイアウトが伸びて「今日」がずれるため、
  // ヘッダー直下に揃うまで最大2秒間再適用する（保存位置の復元と同じ方式）。
  const scrollToTodayStable = () => {
    const start = performance.now();
    const gen = scrollLoopGen.current;
    const align = () => {
      if (gen !== scrollLoopGen.current) return; // ユーザー操作・離脱で中断
      const el = todayRef.current;
      const header = headerRef.current;
      if (!el || !header) return;
      const delta = el.getBoundingClientRect().top - (header.getBoundingClientRect().bottom + 6);
      if (Math.abs(delta) > 2) setScrollTop(getScrollTop() + delta);
      if (performance.now() - start < 2000) requestAnimationFrame(align);
    };
    requestAnimationFrame(align);
  };

  // ブラウザ標準のスクロール復元を無効化（自前の復元と競合させない・SPA全体で維持）
  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  }, []);

  const today = todayStr();

  // ── 新着 / 閲覧済み（main の Discover 機構を移植）──
  // カードが画面に半分入ったら閲覧済みにして localStorage 保存。新着/閲覧済みの区分は
  // スナップショットで固定し（スクロール中に消えない）、タブに入り直すたびに取り直す。
  const [seenSnapshot, setSeenSnapshot] = useState<Set<string>>(loadSeenEventIds);
  // 見た予定が増えるたびに進める（未読の円を、スクロールに合わせて減らすため）
  const [seenTick, setSeenTick] = useState(0);
  // 描くたびに localStorage を読み直さないよう、最初の1回だけ読む（12/19 軽量化）
  const [seenInit] = useState(loadSeenEventIds);
  const seenIdsRef = useRef(seenInit);
  const seenObserverRef = useRef<IntersectionObserver | null>(null);
  if (!seenObserverRef.current && typeof window !== 'undefined' && 'IntersectionObserver' in window) {
    seenObserverRef.current = new IntersectionObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        // 見た印は seenKeyOf（再入荷した予定は再入荷ごとに別の印）
        const id = (entry.target as HTMLElement).dataset.seenKey ?? (entry.target as HTMLElement).dataset.eventId;
        if (id && !seenIdsRef.current.has(id)) { seenIdsRef.current.add(id); changed = true; }
        seenObserverRef.current?.unobserve(entry.target);
      }
      if (changed) { saveSeenEventIds(seenIdsRef.current); setSeenTick((t) => t + 1); }
    }, { threshold: 0.5 });
  }
  useEffect(() => () => seenObserverRef.current?.disconnect(), []);
  const observeSeen = useCallback((node: HTMLDivElement | null) => {
    if (node) seenObserverRef.current?.observe(node);
  }, []);
  useEffect(() => {
    const latest = loadSeenEventIds();
    seenIdsRef.current = latest;
    setSeenSnapshot(new Set(latest));
  }, [location.key]);
  // 作品で絞って開いたときは、前に保存した「未読のみ」を持ち込まない（何も出なくなる）
  const [showUnseenOnly, setShowUnseenOnly] = useState(() => !searchParams.get('work') && searchParams.get('new') !== '1' && sessionStorage.getItem('explore_unseen') === '1');
  useEffect(() => { if (!onlyWork && !newOnly) sessionStorage.setItem('explore_unseen', showUnseenOnly ? '1' : '0'); }, [showUnseenOnly, onlyWork, newOnly]);
  // 「新着」の範囲（ホームの作品の丸と同じ）。無料の人は毎朝9時までの投稿
  const newSince = useMemo(() => storySince(), []);
  const newCutoff = useMemo(() => (premium ? null : freeCutoff()), [premium]);

  // 広告バナー: ステータスバー直下に表示。ヘッダーの paddingTop を、ネイティブが実測した
  // バナー下端位置（env非依存）に合わせて広げ、不透明な余白の上にバナーを重ねる。
  // sticky ヘッダーがスクロール時のコンテンツ被りを防ぐ。Web版はバナー無しの余白のみ。
  const adPad = useAdBanner();

  useEffect(() => {
    let alive = true;
    const from = shiftMonths(today, -12), to = shiftMonths(today, 18);
    // 期間は日付で変わるが、キーは固定（昨日の一覧でも、取り直すまでの間に出すには十分）
    const key = EXPLORE_EVENTS_KEY;
    setItemsFailed(false);
    // キャッシュを即表示し、裏で再取得して最新化（Homeタブと共有）
    const cached = getCached<CalendarEvent[]>(key);
    if (cached) setItems(cached);
    else void loadCachedLarge<CalendarEvent[]>(key).then((v) => { if (alive && v) setItems((prev) => prev ?? v); });
    listExploreEvents(from, to)
      .then((data) => { if (!alive) return; setItems(data); setCachedLarge(key, data); })
      .catch(() => { if (alive) setItemsFailed(true); });
    return () => { alive = false; };
  }, [today, tries]);

  useEffect(() => { if (user) getHomePrefecture(user.id).then(setHomePref).catch(() => {}); }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const reloadFollows = () => {
    if (!user) return;
    setFollowsFailed(false);
    const fkey = `follows:${user.id}`;
    const cachedF = getCached<Work[]>(fkey);
    if (cachedF) { setFollowed(new Set(cachedF.map((w) => w.id))); setFollowedWorks(cachedF); setFollowsReady(true); }
    listAllParticipatedWorks(user.id).then((ws) => { setFollowed(new Set(ws.map((w) => w.id))); setFollowedWorks(ws); setCached(fkey, ws); setFollowsReady(true); })
      .catch(() => setFollowsFailed(true));
  };
  useEffect(() => { reloadFollows(); }, [user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user) return;
    const lkey = `liked:${user.id}`;
    const cachedL = getCached<string[]>(lkey);
    if (cachedL) setLikedIds(new Set(cachedL));
    listLikedEventIds(user.id).then((ids) => { setLikedIds(ids); setCached(lkey, [...ids]); }).catch(() => {});
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 検索語が作品にヒットしたら、フォロー切替パネルを上部に出す
  useEffect(() => {
    const q = query.trim();
    if (!q) { setWorkMatches([]); return; }
    let alive = true;
    const t = setTimeout(() => { searchWorks(q).then((r) => alive && setWorkMatches(r.slice(0, 3))).catch(() => {}); }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [query]);

  // 上限の人は、作品名を打たせてから止めない（Follows.tsx の openAdd と同じ）
  const addWork = async () => {
    haptic.select();
    saveReturnPoint(topShown());
    if (!(await followGate(followed.size))) setFollowSheetOpen(true);
  };
  const toggleFollowWork = async (w: Work) => {
    if (!user) return;
    const has = followed.has(w.id);
    // 解除は常に可。追加だけ無料プランの上限で止める（今フォロー中のものは取り上げない）
    // 戻る位置を書くのは、止まってプレミアムの画面へ行く時だけ（止まらない時に書くと、前に詳細から戻る位置が変わる）
    if (!has) { if (!canFollowMore(followed.size, premium)) saveReturnPoint(topShown()); if (await followGate(followed.size)) return; }
    haptic.select();
    setFollowed((prev) => { const n = new Set(prev); has ? n.delete(w.id) : n.add(w.id); return n; });
    setFollowedWorks((prev) => has ? prev.filter((x) => x.id !== w.id) : [...prev, w]);
    try { if (has) await leaveCalendar(w.id, user.id); else await upsertParticipation(w.id, user.id); }
    catch { setFollowed(followed); setFollowedWorks(followedWorks); toast(has ? '解除できませんでした' : 'フォローに失敗しました', 'error'); }
  };

  // オンボーディングの案内（OnboardingTour）で「気になる予定に ♡」をやってもらっているところ。
  // 選んだ作品にこれからの予定が1件も無いと続かないので、そのときは予定の一番多い作品の予定を代わりに出す（2026-09-29 柴野）。
  // 作品の追加を依頼して1つもフォローしていない人も同じ
  const touring = useTourStep() === 'like';
  const isUpcoming = (e: CalendarEvent) => { const ref = e.endDate || e.date || ''; return !ref || ref >= today; };
  const tourFallbackWorkId = useMemo(() => {
    if (!touring || !items || !followsReady) return null;
    if (items.some((e) => e.workId && followed.has(e.workId) && isUpcoming(e) && !isHidden(e))) return null;
    const counts = new Map<string, number>();
    for (const e of items) if (e.workId && isUpcoming(e) && !isHidden(e)) counts.set(e.workId, (counts.get(e.workId) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }, [touring, items, followed, followsReady, isHidden]); // eslint-disable-line react-hooks/exhaustive-deps

  // フォロー中の作品の予定だけ表示（新作品は検索→作品パネルからフォロー）。
  // グッズ表示では「グッズあり」カテゴリのイベントも一緒に出す（物販あり＝グッズ一覧にも載せる）。
  const modeItems = useMemo(
    () => (items ?? []).filter((e) => {
      if (!e.workId || !(followed.has(e.workId) || e.workId === tourFallbackWorkId)) return false;
      if (isHidden(e)) return false;
      // 新着だけのときはグッズもイベントも出す（ホームの新着の数と揃える。片方だけだと、もう片方が残り続けた）
      if (newOnly) return true;
      // 案内の間はグッズだけ（「グッズあり」のイベントは出さない）。イベントは会期・行く日の考えがあり、最初の案内には向かない
      // ので、イベントの欄が見えたときのヒント（cal-visit）で説明する（2026-11-07 柴野）
      if (mode === 'goods') return deriveItemType(e) === 'goods' || (!touring && parseCategories(e.category).includes(GOODS_TAG));
      return deriveItemType(e) === 'event' && !(noBirthday && isBirthdayEvent(e));
    }),
    [items, mode, followed, isHidden, tourFallbackWorkId, newOnly, touring, noBirthday],
  );

  // 案内の間、今の表示（グッズ／イベント）にこれからの予定が無くて、もう片方にはあるなら切り替える
  useEffect(() => {
    if (!touring || !items || modeItems.some(isUpcoming)) return;
    const other = (items ?? []).some((e) => e.workId && (followed.has(e.workId) || e.workId === tourFallbackWorkId) && isUpcoming(e)
      && (mode === 'goods' ? deriveItemType(e) === 'event' : deriveItemType(e) === 'goods' || parseCategories(e.category).includes(GOODS_TAG)));
    if (other) setMode((m) => (m === 'goods' ? 'event' : 'goods'));
  }, [touring, items, modeItems]); // eslint-disable-line react-hooks/exhaustive-deps

  // 検索の候補（打っている途中から出す・2026-11-07）。かなのままでも当たる。探す画面なので、まだ入れていない予定が先
  const isLiked = useCallback((e: CalendarEvent) => getLike(e.id)?.liked ?? likedIds.has(e.id), [likedIds]);
  const suggest = useSearchSuggest(query, modeItems, { liked: isLiked });

  const queryItems = useMemo(() => {
    // かなのまま（変換の前）でも当たるように、ひらがな・カタカナをそろえ、作品の読みも見る（2026-11-07）
    const q = normalizeSearch(query);
    if (!q) return modeItems;
    // 略称（プロセカなど）は商品名に入っていないので、検索語に当たった作品の予定も出す
    const matchedWorks = new Set(workMatches.map((w) => w.id));
    const byReading = namesByReading(q);
    return modeItems.filter((e) => (e.workId && matchedWorks.has(e.workId)) || matchesSearch(e, q, byReading));
  }, [modeItems, query, workMatches]);

  // 検索クエリログ（データ資産化②の素材）: 入力が1秒落ち着いたらヒット件数つきで記録
  const queryCountRef = useRef(0);
  queryCountRef.current = queryItems.length;
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const t = setTimeout(() => logSearch('explore', q, queryCountRef.current, user?.id), 1000);
    return () => clearTimeout(t);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  // ファセット件数
  const statusFacets: Facet[] = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of queryItems) { const s = deriveStatus(e); m.set(s, (m.get(s) ?? 0) + 1); }
    return STATUS_ORDER.filter((s) => m.has(s)).map((s) => ({
      key: s, label: mode === 'goods' ? STATUS[s].goodsLabel : STATUS[s].eventLabel, count: m.get(s)!,
    }));
  }, [queryItems, mode]);

  const workFacets: Facet[] = useMemo(() => {
    const m = new Map<string, Facet>();
    for (const e of queryItems) {
      if (!e.workId) continue;
      const f = m.get(e.workId);
      if (f) f.count++; else m.set(e.workId, { key: e.workId, label: e.workName || '作品', count: 1 });
    }
    return [...m.values()].sort((a, b) => (followed.has(b.key) ? 1 : 0) - (followed.has(a.key) ? 1 : 0) || b.count - a.count);
  }, [queryItems, followed]);

  const categoryFacets: Facet[] = useMemo(() => {
    const m = new Map<string, Facet>();
    for (const e of queryItems) {
      for (const c of parseCategories(e.category)) {
        if (c === 'グッズ') continue;
        const f = m.get(c);
        if (f) f.count++; else m.set(c, { key: c, label: c, count: 1 });
      }
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [queryItems]);

  const prefFacets: Facet[] = useMemo(() => {
    const m = new Map<string, Facet>();
    for (const e of queryItems) {
      if (!e.prefecture) continue;
      const f = m.get(e.prefecture);
      if (f) f.count++; else m.set(e.prefecture, { key: e.prefecture, label: e.prefecture, count: 1 });
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [queryItems]);

  const regionFacets: Facet[] = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of queryItems) {
      const reg = e.prefecture ? PREF_TO_REGION[e.prefecture] : undefined;
      if (reg) m.set(reg, (m.get(reg) ?? 0) + 1);
    }
    return REGIONS.filter((r) => m.has(r.name)).map((r) => ({ key: r.name, label: r.name, count: m.get(r.name)! }));
  }, [queryItems]);

  const allowedPrefs = useMemo(() => {
    const s = new Set<string>();
    for (const r of selectedRegions) REGIONS.find((x) => x.name === r)?.prefectures.forEach((p) => s.add(p));
    for (const p of selectedPrefs) s.add(p);
    if (neighborActive && homePref) { s.add(homePref); (ADJACENT[homePref] ?? []).forEach((p) => s.add(p)); }
    return s;
  }, [selectedRegions, selectedPrefs, neighborActive, homePref]);

  // 作品チップは「除外モデル」: 既定は全部ON(オレンジ)＝全表示、押すと除外(その作品を非表示)
  const includedWorks = useMemo(
    () => new Set(workFacets.filter((f) => !excludedWorks.has(f.key)).map((f) => f.key)),
    [workFacets, excludedWorks],
  );

  // 終了した予定（発売済み・売り切れ・終了・受付が終わって発売も過ぎたもの）は、ボタンを押したときだけ出す（2026-10-02）。
  // 日付では切らない（発売日を過ぎても今買える「発売中」・在庫ありは残す）。絞り込みで状態を選んだときはそちらに従う。
  // 詳細から戻ると画面が作り直されるので、押した状態は sessionStorage に持つ
  const sideRef = useRef<HTMLDivElement>(null);
  const [showEnded, setShowEnded] = useState(() => { try { return sessionStorage.getItem('explore_show_ended') === '1'; } catch { return false; } });
  const toggleEnded = () => {
    haptic.select();
    const next = !showEnded;
    try { sessionStorage.setItem('explore_show_ended', next ? '1' : '0'); } catch { /* 覚えられなくても切り替える */ }
    setShowEnded(next);
    toast(next ? '過去の予定も表示しています' : '過去の予定を隠しました');
  };
  const isOver = useCallback((e: CalendarEvent) => {
    // 在庫があるものは deriveStatus が「発売中」にする（発売日を過ぎていても今買えるので残る）
    const st = deriveStatus(e);
    return st === 'ended' || st === 'soldout' || (st === 'preorder_ended' && !(e.date && e.date > today));
  }, [today]);
  // 終わった予定が要るとき（「過去」を押した・状態で絞った）だけ取る
  const needPast = showEnded || selectedStatuses.size > 0;
  useEffect(() => {
    if (!needPast) return;
    let alive = true;
    listPastExploreEvents(shiftMonths(today, -12))
      .then((d) => { if (alive) setPastItems(d); })
      .catch(() => { if (alive) toast('過去の予定を読み込めませんでした', 'error'); });
    return () => { alive = false; };
  }, [needPast, today]); // eslint-disable-line react-hooks/exhaustive-deps

  // 上の「グッズ・イベント」（list）と「誕生日」。前の切り替えを戻すのは、詳細から戻ってきたとき（POP）だけ
  const [tab, setTab] = useState<'list' | 'birthday'>(() => {
    // お知らせの「開く」などから ?tab=birthday で直接開ける
    if (searchParams.get('tab') === 'birthday') return 'birthday';
    const saved = navType === 'POP' ? sessionStorage.getItem('explore_tab') : null;
    return saved === 'birthday' ? saved : 'list';
  });
  useEffect(() => { try { sessionStorage.setItem('explore_tab', tab); } catch { /* noop */ } }, [tab]);
  // 左へ払って隠した予定（興味なし）。探すにだけ効く
  const dismissed = useDismissed();
  const [dismissedOpen, setDismissedOpen] = useState(false);
  // フォローしているのに予定が1件も無い作品（投稿のリクエストの案内を出す。EmptyWorkNudge）
  const emptyWorks = useMemo(() => {
    if (!items) return [];
    const has = new Set(items.map((e) => e.workId));
    return followedWorks.filter((w) => !has.has(w.id) && !excludedWorks.has(w.id));
  }, [items, followedWorks, excludedWorks]);

  const visible = useMemo(() => {
    return queryItems.filter((e) => {
      if (dismissed.has(e.id)) return false;
      // 新着だけのときは、ホームの新着の数と同じものを全部出す。状態・カテゴリ・地域の絞り込みと「過去」を隠すのは効かせない
      // （前は残った1件がこれらで隠れて、押しても何も出ず、新着1件のまま減らなかった。2026-10-04）
      if (newOnly) {
        if (onlyWork ? e.workId !== onlyWork : except.has(e.id)) return false;
        return isStoryNew(e, seenSnapshot, newSince, newCutoff);
      }
      if (selectedStatuses.size && !selectedStatuses.has(deriveStatus(e))) return false;
      if (!selectedStatuses.size && !showEnded && isOver(e)) return false;
      // 作品で絞って開いたときは、その作品だけ（共有の作品の絞り込みで隠していても出す）
      if (onlyWork) { if (e.workId !== onlyWork) return false; }
      else if (e.workId && excludedWorks.has(e.workId)) return false;
      if (selectedCategories.size && !parseCategories(e.category).some((c) => selectedCategories.has(c))) return false;
      if (allowedPrefs.size && (!e.prefecture || !allowedPrefs.has(e.prefecture))) return false;
      return true;
    });
  }, [queryItems, dismissed, selectedStatuses, excludedWorks, onlyWork, newOnly, except, seenSnapshot, newSince, newCutoff, selectedCategories, allowedPrefs, showEnded, isOver]);
  useEffect(() => {
    const el = todayRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setTodayAway(el ? 'down' : null); return; }
    const io = new IntersectionObserver(([en]) => {
      setTodayAway(en.isIntersecting ? null : en.boundingClientRect.top < 0 ? 'up' : 'down');
    });
    io.observe(el);
    return () => io.disconnect();
  }, [tab, visible.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // 今の種類（グッズ/イベント）で隠したもの。新しく隠したものが上
  const dismissedHere = useMemo(() => {
    const byId = new Map((items ?? []).map((e) => [e.id, e]));
    return [...dismissed].reverse().map((id) => byId.get(id)).filter((e): e is CalendarEvent => !!e);
  }, [items, dismissed]);

  // 未読の円: 今の絞り込み（未読のみ 以外）をかけた一覧のうち、まだ見ていないものの割合
  const unread = useMemo(() => {
    const n = visible.filter((e) => !seenIdsRef.current.has(seenKeyOf(e))).length;
    return { n, total: visible.length };
  }, [visible, seenTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // 今日起点: 過去（上）／これから（下）に分割（過去は取得順=日付昇順のまま。これからは下で並べ替える）。
  // 「未読のみ」ON のときは閲覧済み（スナップショット）を除外する。
  const { past, upcoming } = useMemo(() => {
    const p: CalendarEvent[] = [];
    const u: CalendarEvent[] = [];
    for (const e of visible) {
      if (showUnseenOnly && seenSnapshot.has(seenKeyOf(e))) continue; // 未読のみ＝未閲覧に絞る
      const ref = e.endDate || e.date || '';
      // 新着だけのときは上下に分けない（終わった新着が「今日」より上に隠れて見落とされる）
      (!newOnly && ref && ref < today ? p : u).push(e);
    }
    // これからの側は、カードに出しているいちばん近い日（締切・受付開始・発売・開催）の順に（2026-12-19 柴野。
    // 発売日順だと、今日が締切の予定が下に埋もれていた）。同じ日なら今までの順。新着だけのときは今までどおり
    if (!newOnly) {
      const key = new Map(u.map((e) => [e.id, ticketFaces(e, today).near?.day ?? e.date ?? '9999']));
      u.sort((a, b) => key.get(a.id)!.localeCompare(key.get(b.id)!));
    }
    return { past: p, upcoming: u };
  }, [visible, today, showUnseenOnly, seenSnapshot, newOnly]);

  // 作るカードの数を絞る（2026-10-05）。前は探すを開くたびに全部（6作品で973件）作っていて、開くたびに約0.35秒止まっていた。
  // 最初は「今日」の前後だけ作り、端に近づいたら足していく。content-visibility（描画を省く）だけでは、部品を作る時間は減らない。
  // 詳細から戻ったときは、作っていた数も sessionStorage から戻す（同じ位置に戻せるように）
  const WINDOW_STEP = 40;
  const initialWindow = (): { past: number; up: number } => {
    if (navType === 'POP') {
      try { const w = JSON.parse(sessionStorage.getItem('explore_window') ?? 'null'); if (w && w.past >= 0 && w.up > 0) return w; } catch { /* noop */ }
    }
    return { past: 20, up: WINDOW_STEP };
  };
  const [win, setWin] = useState(initialWindow);
  // 絞り込みが変わったら、また今日の前後から（並びが変わるので、足した数を持ち越さない）
  const windowKey = [mode, query, onlyWork, newOnly, showEnded, showUnseenOnly, [...selectedStatuses].join(), [...excludedWorks].join(), [...selectedCategories].join(), [...allowedPrefs].join()].join('|');
  const firstWindowKey = useRef(windowKey);
  useEffect(() => {
    if (firstWindowKey.current === windowKey) return;
    firstWindowKey.current = '';
    setWin({ past: 20, up: WINDOW_STEP });
  }, [windowKey]);
  const shownPast = useMemo(() => past.slice(Math.max(0, past.length - win.past)), [past, win.past]);
  const shownUpcoming = useMemo(() => upcoming.slice(0, win.up), [upcoming, win.up]);
  // 上に足すと中身が下へずれるので、見ていた予定が動いた分だけスクロールを戻す。
  // 足した高さで戻すと、自分で位置を保つブラウザ（スクロールアンカーのある Safari）では二重に戻って大きく跳ねた（-8,090px）。
  // 見ていた予定の動きで測れば、ブラウザが保った場合は0になるので、どちらの Safari でも合う
  const pastGrowFrom = useRef<{ id: string; top: number } | null>(null);
  const growPast = useCallback(() => {
    if (win.past >= past.length) return;
    const el = [...document.querySelectorAll<HTMLElement>('[data-event-id]')].find((x) => x.getBoundingClientRect().top >= 0);
    pastGrowFrom.current = el ? { id: el.dataset.eventId!, top: el.getBoundingClientRect().top } : null;
    setWin((w) => (w.past >= past.length ? w : { ...w, past: w.past + WINDOW_STEP }));
  }, [past.length, win.past]);
  const growUp = useCallback(() => setWin((w) => (w.up >= upcoming.length ? w : { ...w, up: w.up + WINDOW_STEP })), [upcoming.length]);
  useLayoutEffect(() => {
    const a = pastGrowFrom.current;
    pastGrowFrom.current = null;
    if (!a) return;
    const el = document.querySelector<HTMLElement>(`[data-event-id="${a.id}"]`);
    if (!el) return;
    const moved = el.getBoundingClientRect().top - a.top;
    if (Math.abs(moved) > 1) setScrollTop(getScrollTop() + moved);
  }, [shownPast.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // 端の目印が画面に近づいたら足す（画面の1.5枚ぶん手前から）
  const topSentinel = useRef<HTMLDivElement>(null);
  const bottomSentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        // 最初のスクロール（今日へ・戻った位置へ）が終わる前に上を足すと、位置合わせとぶつかる
        if (en.target === topSentinel.current && didInitScroll.current) growPast();
        if (en.target === bottomSentinel.current) growUp();
      }
    }, { rootMargin: '1200px 0px' });
    if (topSentinel.current) io.observe(topSentinel.current);
    if (bottomSentinel.current) io.observe(bottomSentinel.current);
    return () => io.disconnect();
  }, [growPast, growUp, shownPast.length, shownUpcoming.length]);

  // 初回スクロール制御を1度だけ行うためのガード（フォロー作品の非同期ロードで
  // visible が後から埋まるため、内容が出揃ってから復元/今日への移動を実行する）
  // 初回スクロール制御。visible が出揃ってから1度だけ実行する。
  // 戻る(POP)なら保存位置へ復元、新規遷移(PUSH/REPLACE)なら今日へ。
  // 保存値は削除しない（再マウントしても navType=POP のまま復元できる）。
  const didInitScroll = useRef(false);
  useEffect(() => {
    if (!items || didInitScroll.current) return;
    if (visible.length === 0) return; // 内容が出るまで待機（次の再評価で実行）
    didInitScroll.current = true;
    const saved = sessionStorage.getItem('explore_scroll');
    if (navType === 'POP' && saved != null) {
      const top = parseInt(saved, 10);
      // 画像読み込み/レイアウト確定で高さが伸びるため、目標に届くまで最大2秒間再適用する。
      // ユーザー操作・アンマウントで即中断（gen guard）。
      const start = performance.now();
      const gen = scrollLoopGen.current;
      // 押した予定を、押したときと同じ画面の高さに合わせる（2026-10-05）。スクロールの量だけで戻すと、
      // 画面の外のカードの高さが見積もり（196px）のままなので、実際の高さとの差だけずれていた
      let anchor: { id: string; top: number } | null = null;
      try { anchor = JSON.parse(sessionStorage.getItem('explore_anchor') ?? 'null'); } catch { /* noop */ }
      const tryScroll = () => {
        if (gen !== scrollLoopGen.current) return;
        const el = anchor ? document.querySelector<HTMLElement>(`[data-event-id="${anchor.id}"]`) : null;
        let off: number;
        if (el && anchor) { const d = el.getBoundingClientRect().top - anchor.top; if (Math.abs(d) > 1) setScrollTop(getScrollTop() + d); off = Math.abs(d); }
        else { setScrollTop(top); off = Math.abs(getScrollTop() - top); }
        // 画像の読み込みで高さが変わるので、合うまで最大2秒やり直す
        if ((off > 2 || performance.now() - start < 600) && performance.now() - start < 2000) requestAnimationFrame(tryScroll);
      };
      requestAnimationFrame(tryScroll);
    } else {
      scrollToTodayStable();
    }
  }, [items, visible.length, navType]); // eslint-disable-line react-hooks/exhaustive-deps

  // モード切り替え時は今日へ（初回マウントのガードとは別系統）
  const modeMountRef = useRef(true);
  useEffect(() => {
    if (modeMountRef.current) { modeMountRef.current = false; return; }
    if (items) scrollToTodayStable();
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleIn = <T,>(setter: React.Dispatch<React.SetStateAction<Set<T>>>, v: T) => {
    haptic.select();
    setter((prev) => {
      const next = new Set(prev);
      next.has(v) ? next.delete(v) : next.add(v);
      return next;
    });
  };

  const clearFilters = () => {
    haptic.select();
    setSelectedStatuses(new Set()); setExcludedWorks(new Set()); setSelectedCategories(new Set());
    setSelectedPrefs(new Set()); setSelectedRegions(new Set()); setNeighborActive(false);
  };
  // 隠した作品は上の作品の並びで見えるので、絞り込みの数には入れない（カレンダーと同じ）
  // 絞り込みの条件を、おまかせ登録の条件に写せるとき（作品を1つに絞っている・カテゴリを選んでいる）だけ入口を出す
  const autoAddRule = useMemo(() => {
    const left = followedWorks.filter((w) => !excludedWorks.has(w.id));
    const one = onlyWork ?? (followedWorks.length > 1 && left.length === 1 ? left[0].id : null);
    return ruleFromFilters({
      workId: one, worksPartial: !one && left.length < followedWorks.length,
      kind: mode, categories: [...selectedCategories], prefectures: [...allowedPrefs],
    });
  }, [followedWorks, excludedWorks, onlyWork, mode, selectedCategories, allowedPrefs]);
  const activeCount = selectedStatuses.size + selectedCategories.size + selectedPrefs.size + selectedRegions.size + (neighborActive ? 1 : 0);

  const onLikeTile = async (e: CalendarEvent, want: boolean) => { if (!want) haptic.select(); return user ? toggleLike(e.id, user.id, want) : undefined; };
  const onCalendarTile = async (e: CalendarEvent) => {
    haptic.select();
    const r = await addToCalendar(e);
    if (r !== 'fail' && user) toggleCalendarAdd(e.id, user.id).catch(() => {});
    toast(r === 'google' ? 'Googleカレンダーに追加しました' : r === 'ics' ? 'カレンダーに追加しました' : '日付未定のため追加できません', r === 'google' || r === 'ics' ? undefined : 'error');
  };

  // 読めなかった時だけ（控えで中身が出ていれば、裏の取り直しの失敗は言わない）。誕生日のタブは作品だけあれば出せる
  const followsLost = !followsReady && (lost || followsFailed);
  const listLost = followsLost || (items === null && (lost || itemsFailed));
  const gridClass = 'flex flex-col';
  const emptyNudge = !touring && !!items?.length && <EmptyWorkNudge works={emptyWorks} />;
  const workColorMap = useMemo(() => buildWorkColorMap([...followed].map((id) => ({ id }))), [followed]);

  // content-visibility: 画面外カードの描画・レイアウト計算をスキップして長いリストを軽くする。
  // containIntrinsicSize は未描画時の高さの見積もり（スクロールバー・復元位置の安定用）。
  // 詳細から戻ったとき用に覚える: スクロールの量・作っていた数・押した予定が画面のどの高さにあったか
  const saveReturnPoint = (id: string) => {
    sessionStorage.setItem('explore_scroll', String(getScrollTop()));
    sessionStorage.setItem('explore_window', JSON.stringify(win));
    const el = document.querySelector<HTMLElement>(`[data-event-id="${id}"]`);
    if (el) sessionStorage.setItem('explore_anchor', JSON.stringify({ id, top: el.getBoundingClientRect().top }));
  };
  /** 予定を押さずに離れる時の目印: 見出しの下で一番上に見えている予定 */
  const topShown = () => [...document.querySelectorAll<HTMLElement>('[data-event-id]')].find((el) => el.getBoundingClientRect().top > 100)?.dataset.eventId ?? '';
  // 左へ払うと探すから隠す（興味なし）。トーストの「元に戻す」か、一覧の下の「非表示にした予定」から戻せる
  const onDismiss = (e: CalendarEvent) => {
    // 隠した予定は見たことにする（新着の数に残ると、探すでは隠れているのにホームの新着が減らない）
    if (!seenIdsRef.current.has(seenKeyOf(e))) { seenIdsRef.current.add(seenKeyOf(e)); saveSeenEventIds(seenIdsRef.current); setSeenTick((t) => t + 1); }
    dismissEvent(e.id);
    toast('探すから非表示にしました', 'success', { label: '元に戻す', onClick: () => restoreEvent(e.id) });
  };
  // 右へ払うと ♡（カレンダーに追加）。もう入っていれば何もしない（外すのはカレンダーの画面で）
  const onSwipeLike = async (e: CalendarEvent) => {
    if (!user) return;
    if (isLiked(e)) { toast('もうカレンダーに入っています'); return; }
    setLikedIds((s) => new Set(s).add(e.id));
    likeFlyEvent(e.id);
    const ok = await sendLike(e, true, false, (want) => toggleLike(e.id, user.id, want));
    if (ok) toast('カレンダーに追加しました');
    else setLikedIds((s) => { const n = new Set(s); n.delete(e.id); return n; });
  };
  const renderCard = (e: CalendarEvent) => (
    <div key={e.id} ref={observeSeen} data-event-id={e.id} data-seen-key={seenKeyOf(e)}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 196px' }}>
      {/* 左へ払うと非表示、右へ払うと ♡（カレンダーに追加） */}
      <SwipeRow label="非表示" icon={<EyeOff size={16} />} color="#8e8e93" onSwipe={() => onDismiss(e)}
        right={{ label: isLiked(e) ? '追加済み' : 'カレンダーに追加', icon: <Heart size={16} fill="currentColor" />, color: 'var(--accent-color)', onSwipe: () => { void onSwipeLike(e); } }}>
        <ItemCard event={e} layout={mode === 'goods' ? 'wide' : 'list'} isNew={isNewItem(seenKeyOf(e), e.createdAt, seenSnapshot)} likedInit={likedIds.has(e.id)}
          workColor={e.workId ? (workColorMap.get(e.workId) ?? 'var(--accent-color)') : 'var(--accent-color)'}
          onOpen={() => { saveReturnPoint(e.id); navigate(`/item/${e.id}`); }} onLike={(want) => onLikeTile(e, want)} onCalendar={() => onCalendarTile(e)} />
      </SwipeRow>
    </div>
  );

  return (
    <div ref={pageRef} className="relative">
      <div ref={headerRef} className="px-4 pb-2 sticky top-0 z-20" data-skin-bar="main" style={{ paddingTop: adPad, backgroundColor: 'var(--bg-primary)' }}>
        {/* 上段: 見出し・検索（虫眼鏡から広がる）・絞り込み。2026-11-07 デザインの一新でボタンを2つに絞った */}
        <div className="flex items-center gap-1 h-11">
          {/* 欄の外に置く（見出しの中だと、検索を開いた時に矢印ごと消える）。案内の間は幕の下で押せないので出さない */}
          {!touring && <button onClick={goBack} aria-label="戻る" className="pressable tap-44 p-2 -ml-2"><ArrowLeft size={22} /></button>}
          <ExpandingSearch value={query} onChange={setQuery} placeholder={newOnly ? 'グッズ・イベントを検索' : mode === 'goods' ? 'グッズを検索' : 'イベントを検索'}
            title={<h1 className="text-[24px] font-extrabold">探す</h1>} sideRef={sideRef}
            suggest={<SuggestList query={query} works={suggest.works} events={suggest.events}
              onWork={(w) => { setQuery(w.name); (document.activeElement as HTMLElement | null)?.blur(); }}
              onEvent={(e) => { saveReturnPoint(e.id); navigate(`/item/${e.id}`); }}
              onAll={() => (document.activeElement as HTMLElement | null)?.blur()} />} />
          <SearchSideButtons ref={sideRef} gap={2}>
          <button onClick={async () => { haptic.select(); if (!filterOpen && activeCount === 0) { saveReturnPoint(topShown()); if (await gate('filters')) return; } setFilterOpen((v) => !v); }}
            aria-label="絞り込み" aria-pressed={filterOpen}
            className="pressable tap-44 w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
            style={activeCount > 0
              ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
              : { color: 'var(--label-primary)', backgroundColor: filterOpen ? 'var(--fill-tertiary)' : undefined }}>
            <SlidersHorizontal size={20} aria-hidden />
            {activeCount > 0 && (
              <span className="num absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[11px] font-bold leading-4 text-center"
                style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }}>{activeCount}</span>
            )}
          </button>
          </SearchSideButtons>
        </div>

        {/* グッズ｜イベント｜誕生日。右に未読・過去 */}
        {/* 狭い画面でも折り返さない（入らないときは横に流す）。
            新着だけの間は種類・未読・過去で分けずに全部出すので、押しても変わらないこの段は出さない（2026-12-28） */}
        {!newOnly && <div className="flex items-end gap-3.5 mt-1 overflow-x-auto" role="tablist" style={{ borderBottom: '0.5px solid var(--separator)', scrollbarWidth: 'none' }}>
          {([['goods', 'グッズ'], ['event', 'イベント'], ['birthday', '誕生日']] as const).map(([k, label]) => {
            const on = k === 'birthday' ? tab === k : tab === 'list' && mode === k;
            // 案内の間はグッズで案内するので、ほかへは切り替えさせない
            const locked = touring && !on;
            return (
              <button key={k} role="tab" aria-selected={on} disabled={locked} data-hint={k === 'birthday' ? 'ex-birthday' : undefined}
                onClick={() => {
                  if (on) return;
                  haptic.select();
                  if (k === 'birthday') { setTab(k); window.scrollTo(0, 0); return; }
                  if (tab !== 'list') { setTab('list'); window.scrollTo(0, 0); }
                  if (mode !== k) setMode(k);
                }}
                className="pressable relative flex-shrink-0 whitespace-nowrap pb-2 pt-1 text-[15px] font-extrabold disabled:opacity-30"
                style={{ color: on ? 'var(--label-primary)' : 'var(--label-secondary)' }}>
                {label}
                {on && <span className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full" style={{ backgroundColor: 'var(--label-primary)' }} />}
              </button>
            );
          })}
          {tab === 'list' && (
            <span className="ml-auto flex-shrink-0 flex items-center gap-1.5 pb-2 whitespace-nowrap">
              <TextToggle active={showUnseenOnly} label="未読" count={unread.n}
                onClick={() => { haptic.select(); setShowUnseenOnly((v) => !v); }} />
              <TextToggle active={showEnded} label="過去" onClick={toggleEnded} />
            </span>
          )}
        </div>}

        {/* 下段: 作品の並び（カレンダーと同じ。押すとその作品だけにする）＋ 作品を足す */}
        <WorkChipsRow works={followedWorks} colors={workColorMap} images={workImages} excluded={excludedWorks}
          onToggle={(id) => { haptic.select(); setExcludedWorks((s) => nextExcluded(s, id, followedWorks.map((w) => w.id))); }} onShowAll={() => setExcludedWorks(new Set())}
          trailing={
            <button data-hint="ex-follow" onClick={() => void addWork()}
              className="pressable tap-h44 flex-shrink-0 flex items-center gap-1 h-[34px] px-3 rounded-full text-[13px] font-bold whitespace-nowrap"
              style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
              <Plus size={14} strokeWidth={2.6} aria-hidden />作品
            </button>
          } />
        {(onlyWork || newOnly) && (
          <button onClick={() => { haptic.select(); setOnlyWork(null); setNewOnly(false); navigate('/explore', { replace: true }); }}
            className="pressable tap-h44 mt-2 self-start inline-flex items-center gap-1 h-7 px-3 rounded-full text-[13px] font-bold"
            style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 18%, transparent)', color: 'var(--accent-text)' }}>
            {onlyWork ? `${followedWorks.find((w) => w.id === onlyWork)?.name ?? '1作品'}${newOnly ? 'の新着だけ表示中' : 'だけ表示中'}` : '新着だけ表示中'} <X size={13} />
          </button>
        )}

        {/* 検索が未フォロー作品にヒット → フォロー導線（検索バー直下で常に見える） */}
        {workMatches.some((w) => !followed.has(w.id)) && (
          <div className="mt-2 flex flex-col gap-1.5">
            {workMatches.filter((w) => !followed.has(w.id)).map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 rounded-[12px] border border-subtle px-3 py-2" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <span className="text-[13px] font-bold truncate">{w.name}<span className="text-[11px] text-label-secondary"> ・未フォロー</span></span>
                <button onClick={() => toggleFollowWork(w)} className="pressable text-[13px] px-3 py-1 rounded-full font-normal flex-shrink-0"
                  style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>＋フォロー</button>
              </div>
            ))}
          </div>
        )}

        {filterOpen && (
          <FilterPanel
            statuses={statusFacets} works={[]} categories={categoryFacets} prefectures={prefFacets} regions={regionFacets}
            selectedStatuses={selectedStatuses} selectedWorks={includedWorks} selectedCategories={selectedCategories} selectedPrefs={selectedPrefs} selectedRegions={selectedRegions}
            onToggleStatus={(k) => toggleIn(setSelectedStatuses, k)}
            onToggleWork={(k) => toggleIn(setExcludedWorks, k)}
            onToggleCategory={(k) => toggleIn(setSelectedCategories, k)}
            onTogglePref={(k) => toggleIn(setSelectedPrefs, k)}
            onToggleRegion={(k) => toggleIn(setSelectedRegions, k)}
            homePref={homePref} neighborActive={neighborActive} onToggleNeighbor={() => { haptic.select(); setNeighborActive((v) => !v); }}
            onClear={clearFilters} resultCount={visible.length}
            action={autoAddRule && (
              // 絞り込み＝今ある予定、おまかせ登録＝これから出る予定。同じ条件のまま登録の画面を開く（2026-12-17 柴野「絞り込みと合体させた方がいいのか」）
              <button onClick={() => { haptic.select(); saveAutoAddDraft(null); navigate('/auto-add', { state: { rule: autoAddRule } }); }}
                className="pressable w-full flex items-center gap-2 px-3 py-2.5 text-left border-t border-subtle">
                <CalendarPlus size={16} className="flex-shrink-0" style={{ color: 'var(--accent-text)' }} />
                <span className="text-[13px] font-bold flex-1">この条件の新しい予定を自動で入れる</span>
                <ChevronRight size={16} className="flex-shrink-0 text-label-tertiary" />
              </button>
            )}
          />
        )}
      </div>

      {tourFallbackWorkId && (
        <p className="px-4 pt-2 text-[13px] text-label-secondary leading-relaxed">
          選んだ作品の予定はまだありません。予定の多い作品を表示しています
        </p>
      )}

      <div
        className="px-4 pb-4"
        onClickCapture={(e) => {
          // 絞り込みパネルを開いたまま下の予定をタップしたら、まずパネルを畳む（タップは詳細に伝播させない）
          if (filterOpen) { e.stopPropagation(); haptic.select(); setFilterOpen(false); }
        }}
      >
        {tab === 'birthday' ? followsLost ? <LoadFailed onRetry={retry} /> : !followsReady ? <SkeletonList count={4} /> : (
          <BirthdayShelf workIds={[...followed]} excludedWorks={excludedWorks} colors={workColorMap}
            onOpen={(e) => navigate(`/item/${e.id}`)} />
        ) : listLost ? (
          <LoadFailed onRetry={retry} />
        ) : items === null || !followsReady ? (
          <SkeletonList count={4} />
        ) : visible.length === 0 ? (
          followed.size === 0 ? (
            <div className="text-center py-16">
              <p className="text-label-secondary text-[13px]">フォロー中の作品はありません</p>
              <button onClick={() => { haptic.select(); setFollowSheetOpen(true); }}
                className="pressable mt-4 inline-flex items-center gap-1 px-4 py-2 rounded-full text-[15px] font-bold"
                style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                <Plus size={16} /> 作品をフォロー
              </button>
            </div>
          ) : (
            <><div className="text-center py-16">
              <p className="text-label-secondary text-[13px]">{newOnly && !query ? '新着はまだありません' : `該当する${newOnly ? '予定' : mode === 'goods' ? 'グッズ' : 'イベント'}がありません`}</p>
              {/* 案内の途中で、いいねできる予定がどこにも無いときの逃げ道（スキップの無い案内で閉じ込めないため） */}
              {touring && !tourFallbackWorkId && (
                <button onClick={() => { haptic.select(); finishTourNow(); }}
                  className="pressable mt-4 px-5 py-2 rounded-full text-[15px] font-bold"
                  style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                  はじめる
                </button>
              )}
            </div>{emptyNudge}</>
          )
        ) : (
          <>
            <div ref={topSentinel} />
            {shownPast.length > 0 && <div className={gridClass}>{shownPast.map(renderCard)}</div>}
            <div ref={todayRef} className="flex items-center gap-2 py-3">
              <div className="flex-1 h-px" style={{ backgroundColor: 'var(--separator)' }} />
              <span className="text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>今日 {today.slice(5).replace('-', '/')}</span>
              <div className="flex-1 h-px" style={{ backgroundColor: 'var(--separator)' }} />
            </div>
            {upcoming.length > 0
              ? <><div className={gridClass}>
                  {shownUpcoming.flatMap((e, i) => [
                    renderCard(e),
                    // おまかせ登録のはじめかた（2026-12-17）。何件か見て、探すのが手間だと感じるあたりに1つだけ
                    i === NUDGE_AT - 1 && user && !touring && shownUpcoming.length > NUDGE_AT && (
                      <div key="auto-add" className="pb-3"><AutoAddNudge place="explore" userId={user.id} premium={premium} /></div>
                    ),
                    i === Math.min(EMPTY_AT, upcoming.length) - 1 && <div key="empty-work">{emptyNudge}</div>,
                  ])}
                </div><div ref={bottomSentinel} /></>
              : <><p className="text-center text-label-secondary text-[13px] py-6">これからの{mode === 'goods' ? 'グッズ' : 'イベント'}はありません</p>{emptyNudge}</>}
          </>
        )}
        {tab === 'list' && dismissedHere.length > 0 && (
          <button onClick={() => { haptic.select(); setDismissedOpen(true); }}
            className="pressable block mx-auto mt-4 mb-2 px-3 py-1.5 text-[13px] text-label-secondary">
            非表示にした予定 {dismissedHere.length}件 ›
          </button>
        )}
      </div>

      {/* 今日の線は、出す予定があるときだけある（検索や絞り込みで0件だと、押しても何も起きなかった） */}
      {/* 今日の線が画面の外にあるときだけ。カードの右の操作（♡・ベル）に重ならないよう、下の中央に（12/19 点検） */}
      {tab === 'list' && visible.length > 0 && todayAway && (
        <button
          onClick={() => { haptic.select(); scrollToToday(true); }}
          className="pressable material-thick fixed left-1/2 -translate-x-1/2 z-30 h-9 px-4 rounded-full flex items-center gap-1 text-[13px] font-bold shadow-float"
          style={{ color: 'var(--label-primary)', bottom: 'calc(var(--sab) + 92px)' }}
        >
          {todayAway === 'up' ? <ArrowUp size={15} /> : <ArrowDown size={15} />}今日
        </button>
      )}

      <WorkFollowSheet open={followSheetOpen} onClose={() => setFollowSheetOpen(false)} onChanged={reloadFollows} />

      {/* 隠した予定。「戻す」で探すにまた出す */}
      <Sheet open={dismissedOpen && dismissedHere.length > 0} onClose={() => setDismissedOpen(false)}
        title={<b className="text-[17px]">非表示にした予定 {dismissedHere.length}件</b>}>
        <div className="flex flex-col pb-6">
          {dismissedHere.map((e) => (
            <div key={e.id} className="flex items-center gap-3 py-2.5" style={{ borderBottom: '0.5px solid var(--separator)' }}>
              <button className="pressable flex-1 min-w-0 text-left" onClick={() => { setDismissedOpen(false); navigate(`/item/${e.id}`); }}>
                {e.workName && <div className="text-[11px] text-label-secondary truncate">{e.workName}</div>}
                <div className="text-[15px] font-bold leading-snug line-clamp-2">{e.title}</div>
              </button>
              <button onClick={() => { haptic.select(); restoreEvent(e.id); }}
                className="pressable tap-h44 flex-shrink-0 px-3 py-1.5 rounded-full text-[13px] font-bold"
                style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>戻す</button>
            </div>
          ))}
        </div>
      </Sheet>
    </div>
  );
}

/** 未読・過去の切り替え（2026-11-07 デザインの一新: 丸いボタンから、タブの右の小さな文字にした）。ON の間は塗る */
function TextToggle({ active, label, count, onClick }: { active: boolean; label: string; count?: number; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className="pressable tap-h44 h-7 px-2.5 rounded-full flex items-center gap-1 text-[13px] font-bold"
      style={active ? { backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)' }}>
      {label}{!!count && <span className="num">{count}</span>}
    </button>
  );
}
