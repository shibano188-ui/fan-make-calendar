import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Clock, Crown, Heart, Plus, Search } from 'lucide-react';
import { canSave } from '../lib/supabase';
import { listAllParticipatedWorks, listExploreEvents, listLikedEventIds, toggleLike, type Work } from '../lib/api';
import { listAutoAddRules, saveAutoAddRule, setAutoAddRuleEnabled, deleteAutoAddRule, listAutoAdded, likeMany, loadAutoAddDraft, peekAutoAdd, peekAutoAddRules, saveAutoAddDraft, AUTO_ADD_FREE_RULES, type SavedRule } from '../lib/autoAdd';
import { sendLike } from '../lib/likeQueue';
import { keepLiked } from '../lib/keepLiked';
import { getLike } from '../lib/likeStore';
import { passEvent, restorePassed, usePassed } from '../lib/passed';
import { useDismissed } from '../lib/dismissed';
import { matchesRule, cleanRule, AUTO_ADD_MAX_RULES, type AutoAddRule } from '../lib/autoAddMatch';
import { firstRuleFor, openEvents } from '../lib/autoAddSuggest';
import { markHintsSeen } from '../lib/hintsSeen';
import { markOmaSeen } from '../lib/omaFresh';
import { freeCutoff, isStoryNew, nextDateOf, nextFreeDelivery, storySince } from '../lib/story';
import { getCached, loadCachedLarge, setCached, EXPLORE_EVENTS_KEY } from '../lib/swrCache';
import { peekFollows } from '../lib/mineCache';
import { addSeenEventId, loadSeenEventIds, seenKeyOf, FEATURE_PREMIUM, LIKED_EVENT } from '../lib/constants';
import { buildWorkColorMap } from '../lib/workColors';
import { todayStr } from '../design/tokens';
import { usePremium } from '../lib/premium';
import { useAdBanner } from '../lib/useAdBanner';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { logMoment } from '../lib/screenLog';
import { useLoadGate } from '../hooks/useLoadGate';
import { useToast } from '../components/ui/Toast';
import { useConfirm } from '../components/ui/ConfirmDialog';
import Toggle from '../components/ui/Toggle';
import Sheet from '../components/ui/Sheet';
import WorkFollowSheet from '../components/WorkFollowSheet';
import AutoAddDemo from '../components/autoadd/AutoAddDemo';
import CandidateDeck from '../components/autoadd/CandidateDeck';
import RuleEditor, { Sentence } from '../components/autoadd/RuleEditor';
import { NotifyAllButton, NotifyAllText, useNotifyAll } from '../components/story/NotifyAll';
import NextTimeAsk from '../components/autoadd/NextTimeAsk';
import { noteDecided, dropDecided } from '../lib/autoAddLearn';
import { blankDraft, draftFromRule, poolOf, type EditorPage, type RuleDraft } from '../components/autoadd/ruleDraft';
import { CrownBadge, EventRow, GoldLine, RuleSentence, RuleThumb, Thumb, UndoPill, howText, kindsText, tailText } from '../components/autoadd/parts';
import LoadFailed from '../components/ui/LoadFailed';
import { SkeletonList } from '../components/ui/Skeleton';
import { useTourStep, tourToExplore } from '../components/OnboardingTour';
import { haptic } from '../lib/haptics';
import type { CalendarEvent } from '../types';

// おまかせ登録（プレミアム・2026-12-16 柴野）。先に決めた条件に合う新しい予定が、自動でカレンダーに入る（♡ が付く）。
// アンケートで「条件を決めて自動で入れてほしい」が35%。フォローが増えると1件ずつ ♡ を押すのが面倒になるので、そこを課金で解決してもらう。
//
// 画面は2つ: 条件の一覧（要約とオン・オフ）と、条件を作る所（絞り込みのように押して選ぶ・言葉でも伝えられる）。
// 2026-12-17 柴野「無料でも使える感じに見える」「ただの絞り込みでは？と思われそう」で見せ方を変えた:
//   ・頭にプレミアムの印と一言「新しい予定を、自動でカレンダーに」
//   ・この30日に出た予定が、カレンダーへ吸い込まれていく絵（AutoAddDemo）で「出るたびに勝手に入る」を見せる
//   ・入れ方は「自動で入れる」と「候補だけ知らせる」（♡ は付けず通知だけ）から選べる
// 2026-12-17（続き）柴野「無料で手動を繰り返せばやれてしまう」「絞り込み（プレミアム）の代わりに使われそう」で、無料とプレミアムの線を引き直した:
//   ・無料の人に見せるのは件数まで（今ある予定 ◯件・この30日なら◯件）。当たる予定の一覧と「まとめて入れる」はプレミアム。
//     条件を作って件数を見る所までは触れる（体験）。作った条件は覚えておき、入ったあとに続きから登録できる
//   ・探すの絞り込みから、その条件のままここを開ける（Explore.tsx → ruleFromFilters）。絞り込み＝今ある予定、おまかせ＝これから出る予定
// 2026-12-17（決まった形）柴野「無料の形は、それがいいのかなと思っている」:
//   ・無料 … 条件は1つまで。合う予定は「候補」としてここに並び、自分で1件ずつ ♡ する。自動では入らない
//   ・プレミアム … 条件は20個まで。新しい予定が出るたびに自動で入る。まとめて入れるも使える
//   無料の不便（開いて、1件ずつ押す・条件は1つ）が、そのままプレミアムの中身になる。
//   2つ目の条件・「まとめて入れる」・「自動で入れる」を押したら、プレミアムの案内へ（/premium?from=autoAdd）
// 実際に入れるのはボット（api/_autoadd.ts・10分おき）。当たるかどうかは同じ関数（lib/autoAddMatch.ts）で決める
//
// 2026-12-28 下のタブになった（柴野「探すのタブをおまかせに」）。画面を作り直した:
//   ・頭の説明はやめて、開いたらすぐ触れる物を置く。無料は候補のカードを1枚ずつ（スキップ・戻す・いいね）、プレミアムは入った予定の数
//   ・条件を選ぶ所は1ページに1つずつ（components/autoadd/RuleEditor.tsx）。条件が1つも無ければ「どの作品」から始まる（2027-01-02 に変えた。下）
//   ・探す（/explore）へは、右上の虫めがねと「ほかの新着」から。?new=1&work=<作品> で、作品を選んだ状態から条件を追加できる
//   無料とプレミアムの線は、上の「決まった形」のまま
// 2027-01-02 条件が1つも無い人には、「どの作品」の一覧の代わりに、出来上がった条件を1つと「これではじめる」を出す（lib/autoAddSuggest の firstRule）。
//   押すまで保存しない。箱を押すと、その中身のまま条件を作る画面が開く
// 2026-12-28 柴野「無料は、新着の更新が毎朝9時のみにした方がいいのかな」: 無料の人の候補も、ホームの新着と同じ決まり
// （lib/story の freeCutoff）で、9時より後に投稿された予定は次の9時から出す。待っている分は件数だけ見せる


function shiftMonths(base: string, n: number): string {
  const d = new Date(base + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return todayStr(d);
}

const DAY_MS = 86400000;
/** 候補をまとめて入れられる上限（広い条件で何百件も入らないように） */
const ADD_NOW_MAX = 50;
/** 条件がこれより多いときは、はじめの3つだけ出して畳む */
const RULES_SHOWN = 4;

type Decided = { e: CalendarEvent; dir: 1 | -1 };
/** 詳細を見て戻ったときに、決めた続き（戻す・◯件をカレンダーに入れました）から出す */
let keptHistory: Decided[] = [];
/** この起動で、条件が1つも無いと読めた人。その人には、タブを押すたびに待たせずに箱を出す
 *  （控えだけの0件は信じない。ほかの端末で作った条件があるかもしれない） */
let knownNone = '';
const rulesOf = (uid: string) => peekAutoAdd(uid).rules ?? (knownNone === uid && peekAutoAddRules(uid)?.length === 0 ? [] : null);
/** おまかせで入った予定の控え（30件まで）。これが届くまで会員の画面を待たせないように */
const addedKey = (uid: string) => `autoadded:${uid}`;
const addedOf = (uid?: string) => (uid && getCached<CalendarEvent[]>(addedKey(uid))) || null;

export default function AutoAdd() {
  const navigate = useNavigate();
  const navType = useNavigationType();
  const location = useLocation();
  const [params] = useSearchParams();
  const { user, lost, tries, retry } = useLoadGate();
  const toast = useToast();
  const confirm = useConfirm();
  const premium = usePremium();
  const free = !premium;
  const adPad = useAdBanner();
  const { isHidden } = useHiddenContent(user?.id);
  const passed = usePassed();
  const dismissed = useDismissed();
  const today = todayStr();

  // 端末の控えから始めて、裏で取り直す（2027-01-02。前はタブを押すたびに骨組みだった）。null・Ready が偽の間は「まだ分からない」で、「無い」ではない
  const [rules, setRules] = useState<SavedRule[] | null>(() => (user ? rulesOf(user.id) : null));
  const [likedIds, setLikedIds] = useState<Set<string> | null>(() => (user ? peekAutoAdd(user.id).likedIds : null));
  const [works, setWorks] = useState<Work[]>(() => (user && peekFollows(user.id)) || []);
  const [worksReady, setWorksReady] = useState(works.length > 0);
  const [events, setEvents] = useState<CalendarEvent[]>(() => getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY) ?? []);
  const [eventsReady, setEventsReady] = useState(events.length > 0);
  /** 条件と作品を、この画面で読み直した（読めなかった時も、試し終えたら true） */
  const [fresh, setFresh] = useState(false);
  const [failed, setFailed] = useState(false);
  // おまかせで入った予定。外した分も、その場で戻せるように残しておく
  const [recent, setRecent] = useState<CalendarEvent[]>(() => addedOf(user?.id) ?? []);
  const [recentReady, setRecentReady] = useState(() => !!addedOf(user?.id));
  /** この画面で読めたか（読めなかった時の空を、控えに書かない） */
  const recentKnown = useRef(false);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [seen, setSeen] = useState<Set<string>>(loadSeenEventIds);
  const [history, setHistory] = useState<Decided[]>(() => (navType === 'POP' ? keptHistory : []));
  const [editing, setEditing] = useState<{ draft: RuleDraft; page: EditorPage; fromFilters?: boolean } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const [openRules, setOpenRules] = useState(false);
  const [starting, setStarting] = useState(false);
  const startingNow = useRef(false);
  const demoPlayed = useRef(false);

  useEffect(() => { keptHistory = history; }, [history]);

  /** 条件を変えた回数。読んでいる途中に変えたら、その返事で上書きせずに読み直す */
  const edits = useRef(0);
  const readRules = async (uid: string, alive: () => boolean): Promise<void> => {
    const n = edits.current;
    const rs = await listAutoAddRules(uid);
    if (!alive()) return;
    if (n !== edits.current) return readRules(uid, alive);
    if (!rs.length) knownNone = uid;
    setRules(rs);
  };
  /** 条件と作品の読み直し（読めても読めなくても終わる） */
  const head = useRef<Promise<unknown>>(Promise.resolve());
  const readWorks = (uid: string) => listAllParticipatedWorks(uid).then((ws) => { setWorks(ws); setWorksReady(true); });
  const reloadWorks = () => { if (user) readWorks(user.id).catch(() => {}); };
  /** いま画面に入っている中身の持ち主 */
  const owner = useRef(user?.id);
  useEffect(() => {
    if (!user) return;
    const uid = user.id;
    let on = true;
    const alive = () => on;
    // 利用者が後から決まった起動・別の人に替わった時も、控えから始める
    if (owner.current !== uid) {
      owner.current = uid;
      recentKnown.current = false;
      const ws = peekFollows(uid) ?? [], added = addedOf(uid);
      setRules(rulesOf(uid)); setLikedIds(peekAutoAdd(uid).likedIds); setWorks(ws); setWorksReady(ws.length > 0); setRecent(added ?? []); setRecentReady(!!added);
    }
    const bad = () => { if (on) setFailed(true); };
    setFailed(false);
    const reads = [readRules(uid, alive), readWorks(uid)];
    reads.forEach((p) => p.catch(bad));
    head.current = Promise.allSettled(reads);
    void head.current.then(() => { if (on) setFresh(true); });
    const likes = listLikedEventIds(uid);
    likes.then((ids) => { if (on) setLikedIds(ids); }).catch(bad);
    // 読めなくても、ほかの中身は出す
    listAutoAdded(uid, likes).then((es) => { if (on) { recentKnown.current = true; setRecent(es); } }).catch(() => {}).finally(() => { if (on) setRecentReady(true); });
    const putEvents = (es?: CalendarEvent[]) => { if (on && es?.length) { setEvents(es); setEventsReady(true); } };
    if (!eventsReady) void loadCachedLarge<CalendarEvent[]>(EXPLORE_EVENTS_KEY).then(putEvents);
    // 探すと同じ期間・同じ覚え書き（すでに探すを開いていれば取り直さない）
    listExploreEvents(shiftMonths(today, -12), shiftMonths(today, 18)).then((es) => { putEvents(es); if (on) setEventsReady(true); }).catch(bad);
    return () => { on = false; };
  }, [user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (user && recentKnown.current) setCached(addedKey(user.id), recent.filter((e) => !removed.has(e.id))); }, [user?.id, recent, removed]); // eslint-disable-line react-hooks/exhaustive-deps

  // 開いたらすぐ「条件を追加」になる入口: 作りかけ（プレミアムの案内へ行く前・ホームのまとめ・作品ごとのスイッチ）／
  // 探すの絞り込み（state.rule）／ほかの画面から（?new=1、作品も決まっているなら &work=<id>）
  const opened = useRef(false);
  const wantNew = params.get('new') === '1', wantWork = params.get('work');
  // これから勝手に開く時は、控えで先に描かない（開くまでの間に、カードを押し間違える）
  const [hasDraft] = useState(() => !!loadAutoAddDraft());
  const opening = !fresh && (wantNew || hasDraft || !!(location.state as { rule?: unknown } | null)?.rule);
  useEffect(() => {
    if (!rules || !worksReady || !fresh) return;
    if (wantNew) {
      opened.current = true;
      const w = works.find((x) => x.id === wantWork);
      setEditing({ draft: blankDraft(w ? { works: [w.id] } : {}), page: w ? 'what' : 'work' });
      navigate('/auto-add', { replace: true });
      return;
    }
    if (opened.current) return;
    opened.current = true;
    let draft = loadAutoAddDraft();
    // 2つ目の条件を作りかけてプレミアムを断った人に、次に開いた時また見せない（買った人は会員なので続きから・見終えた所の行から来た時は idea が付く）
    if (draft && free && rules.length >= AUTO_ADD_FREE_RULES && !(location.state as { idea?: unknown } | null)?.idea) { saveAutoAddDraft(null); draft = null; }
    const raw = (location.state as { rule?: unknown } | null)?.rule;
    const fromFilters = !!raw && typeof raw === 'object';
    if (draft) setEditing({ draft: draftFromRule(draft.rule, draft.mode), page: 'how', fromFilters });
    else if (fromFilters) setEditing({ draft: draftFromRule(cleanRule(raw as Record<string, unknown>), 'add'), page: 'how', fromFilters });
  }, [rules, worksReady, fresh, wantNew, wantWork]); // eslint-disable-line react-hooks/exhaustive-deps

  const colors = useMemo(() => buildWorkColorMap(works), [works]);
  const workName = (id: string | null) => (id ? works.find((w) => w.id === id)?.name ?? '作品' : null);

  const pool = useMemo(() => poolOf(events, works, user?.id, isHidden), [events, works, user?.id, isHidden]);

  // 効いている条件。無料の人は1つ目だけ
  const active = useMemo(() => (free ? (rules ?? []).slice(0, AUTO_ADD_FREE_RULES) : rules ?? []).filter((r) => r.enabled), [rules, free]);
  const matched = useMemo(() => pool.filter((e) => active.some((r) => matchesRule(r.rule, e, today))), [pool, active, today]);
  // 無料の人の締めの時刻。最初の案内の途中は待たせない。描くたびに見て、開いたまま9時をまたいでも出てくるように
  const touring = useTourStep() === 'oma';
  const cutoff = premium || touring ? null : freeCutoff();
  /** まだ ♡ もスキップもしていない */
  const undecided = (e: CalendarEvent, liked: Set<string>) => !(getLike(e.id)?.liked ?? liked.has(e.id)) && !passed.has(e.id) && !removed.has(e.id);
  // 候補: 合う予定のうち、まだ決めていない物を近い日の順に。late は、次の9時を待っている数
  const { candidates, late } = useMemo(() => {
    if (!likedIds) return { candidates: null, late: 0 };
    const near = new Map(matched.map((e) => [e.id, nextDateOf(e, today)?.date ?? '9999']));
    const open = matched.filter((e) => undecided(e, likedIds));
    const shown = cutoff ? open.filter((e) => (e.createdAt ?? '') <= cutoff) : open;
    return {
      late: open.length - shown.length,
      candidates: shown.sort((a, b) => near.get(a.id)!.localeCompare(near.get(b.id)!) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id)),
    };
  }, [matched, likedIds, passed, removed, today, cutoff]); // eslint-disable-line react-hooks/exhaustive-deps
  // この30日に出た予定のうち合うもの（古い順）。30日に1件も無い狭い条件は90日で見せる
  const demo = useMemo(() => {
    const within = (days: number) => {
      const from = Date.now() - days * DAY_MS;
      return matched.filter((e) => e.createdAt && Date.parse(e.createdAt) >= from).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    };
    const short = within(30);
    return short.length ? { days: 30, events: short } : { days: 90, events: within(90) };
  }, [matched]);
  // 条件に合わない新着。探すの「新着だけ」と同じ数え方（lib/story.ts）
  const { others, except } = useMemo(() => {
    const since = storySince(), cutoff = premium ? null : freeCutoff();
    const followed = new Set(works.map((w) => w.id)), mine = new Set(matched.map((e) => e.id));
    const fresh = events.filter((e) => e.workId && followed.has(e.workId) && !isHidden(e) && !dismissed.has(e.id) && isStoryNew(e, seen, since, cutoff));
    return { others: fresh.filter((e) => !mine.has(e.id)).length, except: fresh.filter((e) => mine.has(e.id)).map((e) => e.id) };
  }, [events, works, matched, isHidden, dismissed, seen, premium]);

  const toPremium = () => { haptic.select(); logMoment('/gate/autoAdd'); navigate('/premium?from=autoAdd'); };
  const demoToPremium = () => { toPremium(); logMoment('/gate/autoAdd/demo'); };
  const openItem = (e: CalendarEvent) => { haptic.select(); navigate(`/item/${e.id}`); };

  /** 保存している途中の ♡ */
  const saving = useRef(new Set<Promise<unknown>>());
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  /** ♡ を付ける・外す（＝カレンダーに入れる・外す）。保存できなければ元に戻す（知らせは LikeFailToast） */
  const like = (e: CalendarEvent, want: boolean, onFail?: () => void) => {
    if (!user) return;
    const mark = (on: boolean) => setLikedIds((s) => { const n = new Set(s ?? []); if (on) n.add(e.id); else n.delete(e.id); return n; });
    mark(want);
    const job = sendLike(e, want, !want, (w) => toggleLike(e.id, user.id, w)).then((ok) => {
      saving.current.delete(job);
      if (ok) return;
      mark(!want);
      onFail?.();
    });
    saving.current.add(job);
  };
  // 保存が終わる前にカレンダーを開くと、入れたばかりの予定がまだ出ていない。終わるのを少しだけ待つ（story/SwipeCards と同じ）
  const leaving = useRef(false);
  const goCalendar = async () => {
    if (leaving.current) return;
    leaving.current = true;
    haptic.select();
    await Promise.race([Promise.all([...saving.current]), new Promise((ok) => setTimeout(ok, 2000))]);
    if (!here.current) return;
    if (user) keepLiked(user.id, likedNow);
    navigate('/saved');
  };

  // ─── 候補のカード（無料） ───
  const onDecide = (e: CalendarEvent, dir: 1 | -1) => {
    // 最初の案内は、保存の通信を待たずに進める（予定のカード ItemCard と同じ）
    if (dir > 0) window.dispatchEvent(new CustomEvent(LIKED_EVENT, { detail: { id: e.id, event: e } }));
    if (dir > 0) like(e, true, () => setHistory((h) => h.filter((x) => x.e.id !== e.id))); else passEvent(e.id);
    noteDecided(e, dir > 0);
    // 決めた予定は見たことにする（ホームの新着に残さない）
    addSeenEventId(seenKeyOf(e));
    setSeen(loadSeenEventIds());
    setHistory((h) => [...h.filter((x) => x.e.id !== e.id), { e, dir }]);
  };
  const onUndo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    // 図は1回だけ流す。戻して、もう一度見終えた時は動かさない
    if (!deck) demoPlayed.current = true;
    if (last.dir > 0) like(last.e, false); else restorePassed(last.e.id);
    dropDecided(last.e.id);
    setHistory((h) => h.slice(0, -1));
  };
  // 最後のカードが飛んでいくのを待ってから、払い終えたあとの形にする
  const left = candidates?.length ?? 0;
  const [finished, setFinished] = useState(true);
  useEffect(() => {
    if (left > 0) { setFinished(false); return; }
    const t = setTimeout(() => setFinished(true), 320);
    return () => clearTimeout(t);
  }, [left]);
  const likedNow = history.filter((h) => h.dir > 0).map((h) => h.e);
  const notices = useNotifyAll(left > 0 ? [] : likedNow);

  // ─── 条件 ───
  const onToggle = async (r: SavedRule, next: boolean) => {
    haptic.select();
    edits.current++;
    const put = (on: boolean) => setRules((rs) => (rs ?? []).map((x) => (x.id === r.id ? { ...x, enabled: on } : x)));
    put(next);
    setHistory([]);
    const ok = await setAutoAddRuleEnabled(r.id, next);
    edits.current++;
    if (!ok) { put(!next); toast('変更できませんでした。時間をおいてお試しください', 'error'); }
  };
  const putRules = (saved: SavedRule[]) => {
    edits.current++;
    setHistory([]);
    setRules((rs) => {
      const list = [...(rs ?? [])];
      for (const s of saved) { const i = list.findIndex((x) => x.id === s.id); if (i >= 0) list[i] = s; else list.push(s); }
      return list;
    });
  };
  const onDelete = async (id: string) => {
    haptic.select();
    if (!(await confirm({ title: 'この条件を消しますか？', confirmLabel: '消す', destructive: true }))) return;
    if (!(await deleteAutoAddRule(id))) { toast('消せませんでした。時間をおいてお試しください', 'error'); return; }
    edits.current++;
    setRules((rs) => (rs ?? []).filter((x) => x.id !== id));
    setHistory([]);
    setEditing(null);
  };
  const closeEditor = (started: boolean) => {
    saveAutoAddDraft(null);
    // 探すの絞り込みから来て、はじめずに閉じたときは探すへ戻る
    if (editing?.fromFilters) {
      if (!started) { navigate(-1); return; }
      navigate('/auto-add', { replace: true });
    }
    setEditing(null);
    window.scrollTo(0, 0);
  };
  const openNew = (patch: Partial<RuleDraft> = {}, page: EditorPage = 'work') => { haptic.select(); setEditing({ draft: blankDraft(patch), page }); };
  /** 今ある分をまとめて入れたあと。「おまかせで入った予定」にも出す */
  const onLikedMany = (added: CalendarEvent[]) => {
    setLikedIds((s) => new Set([...(s ?? []), ...added.map((e) => e.id)]));
    setRecent((es) => [...added.map((e) => ({ ...e, likedByMe: true })), ...es.filter((e) => !added.some((a) => a.id === e.id))]);
  };

  // 条件が1つも無い人に見せる、出来上がった条件。「これではじめる」を押した時に初めて保存する。ほかの画面は state.idea で名指しできる
  const given = useMemo(() => {
    const raw = (location.state as { idea?: unknown } | null)?.idea;
    return raw && typeof raw === 'object' ? cleanRule(raw as Record<string, unknown>) : null;
  }, [location.state]);
  const idea = useMemo(() => {
    if (rules?.length !== 0 || !likedIds) return null;
    const src = { events, pool, works, likedIds, decided: (e: CalendarEvent) => !undecided(e, likedIds), cutoff, premium, today, given };
    const rule = firstRuleFor(src);
    // 箱の数は、はじめた先の「候補 ◯件」と同じ数え方（前は ♡ 済みも数えていて、15件が9件に減って見えた）
    return rule && { rule, open: openEvents(src).filter((e) => matchesRule(rule, e, today)) };
  }, [rules, events, likedIds, works, pool, today, given, premium, cutoff, passed, removed]); // eslint-disable-line react-hooks/exhaustive-deps
  const startIdea = async (rule: AutoAddRule) => {
    // 描き直しの前に続けて押されても、2つ作らない
    if (!user || startingNow.current) return;
    startingNow.current = true;
    setStarting(true);
    // 控えで出している間に押されたら、読み直しが終わるのを待つ（ほかの端末で作った条件があれば、そちらが画面に出る）
    if (await canSave()) {
      await head.current;
      if (peekAutoAddRules(user.id)?.length) { startingNow.current = false; setStarting(false); return; }
    }
    const s = await saveAutoAddRule(user.id, rule, 'add').catch(() => null);
    startingNow.current = false;
    setStarting(false);
    if (!s) { toast('登録できませんでした。時間をおいてお試しください', 'error'); return; }
    haptic.success();
    putRules([s]);
    window.scrollTo(0, 0);
    toast('はじめました');
  };

  // 会員は、入った予定の数も分かるまで待つ（分かる前に「次の…から自動で入ります」と出ると、入っているのに入っていないように見える）
  const ready = rules !== null && worksReady && eventsReady && likedIds !== null && (free || recentReady) && !opening;
  // ここまで見た（下のバーの受け皿の ♡ を消す）。案内の途中に見せた9時より後の物は、次の9時にまた候補になるので数えない
  const seenUntil = premium ? null : freeCutoff();
  useEffect(() => { if (ready && user) markOmaSeen(user.id, events, seenUntil); }, [ready, user?.id, events, seenUntil]); // eslint-disable-line react-hooks/exhaustive-deps
  // 最初の案内（OnboardingTour）で、候補のカードに ♡ をやってもらっているところ。カードだけを出す
  // （条件・新着・プレミアムの案内へ飛ぶ物は出さない）。♡ できるカードが無くなったら、今までの「探すで ♡」へ回す
  const deck = free && active.length > 0 && (left > 0 || !finished);
  const stuck = touring && (ready || failed) && !deck && !likedNow.length;
  useEffect(() => { if (stuck) tourToExplore(); }, [stuck]);
  const atLimit = free && (rules?.length ?? 0) >= AUTO_ADD_FREE_RULES;
  const kept = recent.filter((e) => !removed.has(e.id));
  const shownRules = openRules || (rules?.length ?? 0) <= RULES_SHOWN ? rules ?? [] : (rules ?? []).slice(0, RULES_SHOWN - 1);

  /** 9時の締めより後に入った候補の数。ホームの新着の下と同じ言い方・同じ見た目（pages/Home.tsx） */
  const lateLine = FEATURE_PREMIUM && late > 0 ? (
    <button onClick={() => { haptic.select(); logMoment('/late-new/go-oma'); navigate('/premium?from=newEventDigest', { state: { late } }); }}
      className="pressable tap-44 flex items-center gap-1.5 text-[13px] text-label-secondary text-left">
      <Clock size={13} aria-hidden className="flex-shrink-0" />
      <span>あと<span className="num font-bold text-label-primary">{late}</span>件は、{todayStr(nextFreeDelivery()) === today ? '今日' : '明日'}9時に表示されます</span>
      <span className="inline-flex items-center gap-0.5 font-bold flex-shrink-0" style={{ color: 'var(--accent-text)' }}>
        <Crown size={12} aria-hidden />すぐ見る
      </span>
    </button>
  ) : null;

  /** おまかせで入った予定。押すと一覧（外せる） */
  const added = kept.length > 0 || (premium && active.length > 0) ? (
    <AddedBox kept={kept} next={kindsText(active.filter((r) => r.mode === 'add').map((r) => r.rule))} auto={premium && active.some((r) => r.mode === 'add')}
      candidates={premium ? left : 0} canOpen={recent.length > 0 || (premium && left > 0)} onOpen={() => { haptic.select(); setListOpen(true); }} />
  ) : null;

  return (
    <div>
      <div className="px-4 pb-2 sticky top-0 z-20" data-skin-bar="main" style={{ paddingTop: adPad, backgroundColor: 'var(--bg-primary)' }}>
        <div className="flex items-center h-11">
          <h1 className="flex-1 text-[24px] font-extrabold">おまかせ</h1>
          <button data-hint="oma-search" onClick={() => { haptic.select(); navigate('/explore'); }} aria-label="探す" className="pressable tap-44 w-10 h-10 -mr-2 rounded-full flex items-center justify-center"><Search size={22} /></button>
        </div>
      </div>

      <div className="px-4 pt-1 pb-8">
        {!ready || (touring && !deck) ? (
          (failed || lost) && !touring ? <LoadFailed onRetry={retry} /> : <SkeletonList count={3} />
        ) : !rules.length ? (
          idea
            ? <FirstRule rule={idea.rule} workName={workName(idea.rule.workId)} color={idea.rule.workId ? colors.get(idea.rule.workId) : undefined} matches={idea.open}
                premium={premium} busy={starting} onStart={() => void startIdea(idea.rule)} onEdit={() => { haptic.select(); setEditing({ draft: draftFromRule(idea.rule, 'add'), page: 'what' }); }} onNew={() => openNew()} />
            : <NoFollow onFollow={() => { haptic.select(); setFollowOpen(true); }} />
        ) : (
          <>
            {free && active.length > 0 && (deck ? (
              <>
                <p className={`${lateLine ? 'mb-0.5' : 'mb-2'} text-[15px] font-bold`}>候補 <span className="num">{left}</span>件</p>
                {lateLine && <div className="mb-2.5">{lateLine}</div>}
                <CandidateDeck events={candidates!} colors={colors} canUndo={history.length > 0} onDecide={onDecide} onUndo={onUndo} onOpen={(e) => { if (!touring) openItem(e); }} />
              </>
            ) : (
              <>
                {/* 字と絵は、まとめて1つのボタン（カレンダーへ）。「戻す」はその上に重ねる */}
                <div className="relative">
                  {likedNow.length > 0 ? (
                    <button onClick={() => void goCalendar()} className="pressable block w-full text-left">
                      <span className="flex items-center min-h-[36px] pr-[88px] text-[15px] font-bold"><span><span className="num">{likedNow.length}</span>件をカレンダーに入れました</span></span>
                      <span className="flex items-center gap-2">
                        <span className="flex-1 min-w-0"><Thumbs events={likedNow} max={5} /></span>
                        <ChevronRight size={18} aria-hidden className="text-label-tertiary flex-shrink-0 mt-2" />
                      </span>
                    </button>
                  ) : <p className="flex items-center min-h-[36px] text-[15px] font-bold">{history.length ? '候補はぜんぶ見ました' : '候補はまだありません'}</p>}
                  {history.length > 0 && <div className="absolute right-0 top-0 h-[36px] flex items-center"><UndoPill onClick={() => { haptic.select(); onUndo(); }} /></div>}
                </div>
                {lateLine && <div className={likedNow.length ? 'mt-2' : ''}>{lateLine}</div>}
                {notices && !touring && (notices.on ? <NotifyAllText notices={notices} className="mt-3" /> : <NotifyAllButton notices={notices} className="mt-3" />)}
              </>
            ))}
            {!touring && <>
            {premium && added}
            {/* 無料の人へのプレミアムの案内は、ここに1つだけ。王冠の行（続けてスキップした物）が出ている間は、中の箱を出さない */}
            {user && (
              <NextTimeAsk userId={user.id} premium={premium} rules={active} events={events} likedIds={likedIds} decided={history.length} workName={workName} onSaved={putRules} onPremium={toPremium}>
                {/* カードがある間は出さない（2027-01-02。カードを主役にする） */}
                {free && active.length > 0 && FEATURE_PREMIUM && !deck && (demo.events.length > 0 ? (
                  <div role="button" tabIndex={0} onClick={demoToPremium} onKeyDown={(e) => { if (e.key === 'Enter') demoToPremium(); }} className="pressable mt-5">
                    <AutoAddDemo events={demo.events} days={demo.days} mode="add" free still={demoPlayed.current} renderThumb={(e, size) => <Thumb e={e} size={size} />} />
                  </div>
                ) : history.length > 0 ? (
                  <GoldLine className="mt-3" text={[`新しい${kindsText(active.map((r) => r.rule))}を`, '自動で入れる']} onClick={toPremium} />
                ) : <GoldLine className="mt-4" text={['プレミアムなら、', '出るたびに自動で入ります']} onClick={toPremium} />)}
              </NextTimeAsk>
            )}

            <p className={`${active.length || (premium && added) ? 'mt-6' : 'mt-1'} mb-2 text-[13px] font-bold text-label-secondary`}>条件</p>
            <div className="flex flex-col gap-2">
              {shownRules.map((r, i) => {
                // 無料の人が使えるのは1つ目だけ。2つ目から（プレミアムだった頃の条件）は薄く見せて、押すと案内へ
                const locked = free && i >= AUTO_ADD_FREE_RULES;
                return (
                  <div key={r.id} className="flex items-center gap-2 rounded-[20px] p-3" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
                    <button onClick={() => { if (locked) toPremium(); else { haptic.select(); setEditing({ draft: draftFromRule(r.rule, r.mode, r.id), page: 'what' }); } }}
                      className="pressable flex-1 min-w-0 flex items-center gap-3 text-left" style={{ opacity: locked || !r.enabled ? 0.5 : 1 }}>
                      <RuleThumb rule={r.rule} color={r.rule.workId ? colors.get(r.rule.workId) : undefined} />
                      <span className="flex-1 min-w-0">
                        <RuleSentence rule={r.rule} workName={workName(r.rule.workId)} className="text-[15px] font-bold" />
                        <span className="block mt-0.5 text-[13px] text-label-secondary">{locked ? 'プレミアムで再開' : [tailText(r.rule), howText(r, premium)].filter(Boolean).join('・')}</span>
                      </span>
                    </button>
                    {locked ? <CrownBadge /> : <Toggle checked={r.enabled} onChange={(v) => void onToggle(r, v)} />}
                  </div>
                );
              })}
              {shownRules.length < rules.length && (
                <button onClick={() => { haptic.select(); setOpenRules(true); }} aria-label="ほかの条件" className="pressable tap-44 h-10 flex items-center justify-center gap-1 text-[13px] font-bold text-label-secondary">
                  +{rules.length - shownRules.length}<ChevronDown size={15} />
                </button>
              )}
              {rules.length < AUTO_ADD_MAX_RULES && (
                <button data-hint="oma-add" onClick={() => openNew()} className="pressable h-[52px] rounded-full flex items-center justify-center gap-1.5 text-[15px] font-bold" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                  <Plus size={18} />条件を追加{atLimit && FEATURE_PREMIUM && <CrownBadge />}
                </button>
              )}
            </div>
            {/* 前にプレミアムだった人の、おまかせで入った予定 */}
            {free && added && <div className="mt-6">{added}</div>}
            </>}
          </>
        )}
        {ready && !touring && others > 0 && (
          <button onClick={() => { haptic.select(); navigate('/explore?new=1', { state: { except } }); }}
            className="pressable w-full mt-5 min-h-[52px] flex items-center text-left border-t border-subtle">
            <span className="flex-1 text-[15px] font-bold">{active.length ? 'ほかの新着' : '新着'} <span className="num">{others}</span></span>
            <ChevronRight size={18} className="text-label-tertiary" />
          </button>
        )}
      </div>

      {editing && user && (
        <RuleEditor start={editing.draft} page={editing.page} works={works} colors={colors} events={events} pool={pool} likedIds={likedIds ?? new Set()} today={today} userId={user.id} premium={premium}
          atLimit={() => atLimit} onClose={closeEditor} onSaved={putRules} onLiked={onLikedMany}
          onDelete={editing.draft.id ? () => void onDelete(editing.draft.id!) : undefined} onPremium={() => navigate('/premium?from=autoAdd')} />
      )}
      {listOpen && (
        <AddedSheet recent={recent} removed={removed} candidates={premium ? candidates ?? [] : []} onClose={() => setListOpen(false)} onOpenItem={openItem}
          onRemove={(e, off) => {
            haptic.select();
            const mark = (x: boolean) => setRemoved((s) => { const n = new Set(s); if (x) n.add(e.id); else n.delete(e.id); return n; });
            mark(off);
            // 外した予定は、次に開いたときも候補に並べない
            if (off) passEvent(e.id); else restorePassed(e.id);
            like(e, !off, () => { mark(!off); if (off) restorePassed(e.id); else passEvent(e.id); });
          }}
          onLike={(e, want) => { haptic.light(); like(e, want); }}
          onAddAll={async (es) => {
            if (!user) return false;
            haptic.select();
            let n = 0;
            const done: CalendarEvent[] = [];
            for (const r of active) {
              const mine = es.filter((e) => !done.includes(e) && matchesRule(r.rule, e, today));
              if (!mine.length) continue;
              const k = await likeMany(user.id, mine.map((e) => e.id), r.id).catch(() => 0);
              if (k) { n += k; done.push(...mine); }
            }
            if (!done.length) { toast('入れられませんでした。時間をおいてお試しください', 'error'); return false; }
            haptic.success();
            onLikedMany(done);
            toast(`${n}件をカレンダーに入れました`);
            return true;
          }} />
      )}
      <WorkFollowSheet open={followOpen} onClose={() => setFollowOpen(false)} onChanged={reloadWorks} />
    </div>
  );
}

function Thumbs({ events, max = 6 }: { events: CalendarEvent[]; max?: number }) {
  return (
    <span className="flex items-center gap-2 mt-2">
      {events.slice(0, max).map((e) => <Thumb key={e.id} e={e} size={42} radius={13} />)}
      {events.length > max && <span className="num text-[13px] font-bold text-label-secondary">+{events.length - max}</span>}
    </span>
  );
}

/** おまかせで入った予定の数と小さな絵。まだ1件も無ければ、何から入るか */
function AddedBox({ kept, next, auto, candidates, canOpen, onOpen }: { kept: CalendarEvent[]; next: string; auto: boolean; candidates: number; canOpen: boolean; onOpen: () => void }) {
  return (
    <button onClick={onOpen} disabled={!canOpen} className="pressable w-full flex items-center gap-2 rounded-[22px] px-4 py-3.5 text-left" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
      <span className="flex-1 min-w-0">
        {kept.length > 0 ? (
          <>
            <span className="flex items-baseline gap-1 text-[15px] font-bold"><span>おまかせで入った予定</span><b className="num ml-1 text-[28px] leading-none font-extrabold">{kept.length}</b><span>件</span></span>
            <Thumbs events={kept} />
          </>
        ) : <span className="block text-[17px] font-bold leading-snug">{auto ? <><span className="inline-block">次の{next}から</span><span className="inline-block">自動で入ります</span></> : candidates ? '候補があります' : '候補はまだありません'}</span>}
        {candidates > 0 && <span className="block mt-2 text-[13px] font-bold text-label-secondary">候補 <span className="num">{candidates}</span>件</span>}
      </span>
      {canOpen && <ChevronRight size={18} className="text-label-tertiary flex-shrink-0" />}
    </button>
  );
}

/** おまかせで入った予定の一覧（外せる）と、まだ入れていない候補 */
function AddedSheet({ recent, removed, candidates, onClose, onOpenItem, onRemove, onLike, onAddAll }: {
  recent: CalendarEvent[]; removed: Set<string>; candidates: CalendarEvent[];
  onClose: () => void; onOpenItem: (e: CalendarEvent) => void;
  onRemove: (e: CalendarEvent, off: boolean) => void; onLike: (e: CalendarEvent, want: boolean) => void;
  onAddAll: (es: CalendarEvent[]) => Promise<boolean>;
}) {
  // 開いたときの候補を覚えておく（♡ した行が消えずに、押し直せるように）
  const [cands, setCands] = useState(candidates);
  const [busy, setBusy] = useState(false);
  const open = new Set(candidates.map((e) => e.id));
  const n = recent.length - [...removed].filter((id) => recent.some((e) => e.id === id)).length;
  return (
    <Sheet onClose={onClose} title={<span className="text-[17px] font-bold">{recent.length ? <>おまかせで入った予定 <span className="num">{n}</span>件</> : '候補'}</span>} contentClassName="px-4 pb-6">
      {recent.map((e) => <EventRow key={e.id} e={e} action="remove" done={removed.has(e.id)} onOpen={() => onOpenItem(e)} onAction={() => onRemove(e, !removed.has(e.id))} />)}
      {cands.length > 0 && (
        <div className={recent.length ? 'mt-4 pt-3 border-t border-subtle' : ''}>
          <div className="flex items-center gap-2 min-h-[36px]">
            <span className="flex-1 text-[15px] font-bold">{recent.length ? '候補 ' : ''}<span className="num">{candidates.length}</span>件</span>
            {candidates.length > 1 && candidates.length <= ADD_NOW_MAX && (
              <button disabled={busy} onClick={() => { setBusy(true); void onAddAll(candidates).then((ok) => { setBusy(false); if (ok) setCands([]); }); }}
                className="pressable tap-44 h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[13px] font-bold disabled:opacity-50" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                <Heart size={14} />{candidates.length}件を入れる
              </button>
            )}
          </div>
          {cands.map((e) => <EventRow key={e.id} e={e} action="like" done={!open.has(e.id)} onOpen={() => onOpenItem(e)} onAction={() => onLike(e, open.has(e.id))} />)}
        </div>
      )}
    </Sheet>
  );
}

/** 条件が1つも無い人に見せる、出来上がった条件。箱を押すと、その中身のまま条件を作る画面へ */
function FirstRule({ rule, workName, color, matches, premium, busy, onStart, onEdit, onNew }: {
  rule: AutoAddRule; workName: string | null; color?: string; matches: CalendarEvent[]; premium: boolean; busy: boolean;
  onStart: () => void; onEdit: () => void; onNew: () => void;
}) {
  // ヒント「作品と種類を選ぶだけ」と同じ事をこの箱が言うので、少し見えていたらヒントは見たことにする（components/Hints.tsx）
  useEffect(() => {
    const t = setTimeout(() => markHintsSeen('oma-add', 'oma-go', 'm-autoadd'), 2500);
    return () => clearTimeout(t);
  }, []);
  const edit = () => { if (!busy) onEdit(); };
  return (
    <>
      <div role="button" tabIndex={0} onClick={edit} onKeyDown={(e) => { if (e.key === 'Enter') edit(); }} className="pressable">
        {/* 中の字は押せないボタンなので、押した事が外の箱へ届くようにする（iOS）。会員は、押すと自動で入り始めることを先に見せる */}
        <div className="pointer-events-none">
          <Sentence d={draftFromRule(rule, 'add')} page="what" color={color} works={workName ? [workName] : []} matches={matches} ready label="候補"
            note={premium ? howText({ mode: 'add' }, true) : undefined} />
        </div>
      </div>
      <button onClick={onStart} disabled={busy} className="pressable w-full mt-3 h-[52px] rounded-full flex items-center justify-center text-[15px] font-bold disabled:opacity-40"
        style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
        これではじめる
      </button>
      <button onClick={onNew} disabled={busy} className="pressable w-full mt-2 h-[52px] rounded-full flex items-center justify-center gap-1.5 text-[15px] font-bold" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
        <Plus size={18} />条件を追加
      </button>
    </>
  );
}

function NoFollow({ onFollow }: { onFollow: () => void }) {
  return (
    <div className="text-center py-16">
      <p className="text-label-secondary text-[13px]">フォロー中の作品はありません</p>
      <button onClick={onFollow} className="pressable mt-4 inline-flex items-center gap-1 px-4 py-2 rounded-full text-[15px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}><Plus size={16} /> 作品をフォロー</button>
    </div>
  );
}
