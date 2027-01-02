import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { backValue, rememberBackValue } from '../lib/scrollMemory';
import { TrendingDown, ChevronRight, Clock, Crown, Search } from 'lucide-react';
import type { CalendarEvent } from '../types';
import { deriveItemType, deriveStatus, todayStr } from '../design/tokens';
import { loadSeenEventIds, addSeenEventId, seenKeyOf, FOLLOWS_EVENT, PAYWALL_SEEN_KEY, ONBOARDING_KEY, FEATURE_PREMIUM, isNotifyActive } from '../lib/constants';
import { Capacitor } from '@capacitor/core';
import { useTourStep } from '../components/OnboardingTour';
import { featureNewsShownThisLaunch, newsPending } from '../components/AppNews';
import { leftFirstScreen, takeOverlay } from '../lib/firstScreen';
import { shouldAskSurvey } from '../lib/survey';
import { hasPendingEvent } from '../lib/deepLink';
import { listExploreEvents, refreshExploreEvents, listAllParticipatedWorks, listFollowDates, toggleLike, listLikedEventIds, listMyPriceChanges, type Work } from '../lib/api';
import { useFeature, usePremium, isPremiumCached, freeFollowLimit } from '../lib/premium';
import { unseenChanges } from '../lib/priceAlerts';
import { getCached, setCached, loadCachedLarge, setCachedLarge, EXPLORE_EVENTS_KEY } from '../lib/swrCache';
import { buildWorkColorMap, workColorOf } from '../lib/workColors';
import { useAuth } from '../contexts/AuthContext';
import { useLoadGate } from '../hooks/useLoadGate';
import LoadFailed from '../components/ui/LoadFailed';
import { noteLateNew } from '../lib/moments';
import { nextFreeDelivery } from '../lib/story';
import { logMoment } from '../lib/screenLog';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { haptic } from '../lib/haptics';
import { useAdBannerState } from '../lib/useAdBanner';
import { useToast } from '../components/ui/Toast';
import { SkeletonList } from '../components/ui/Skeleton';
import { markPageLoading } from '../components/LaunchSplash';
import WorkFollowSheet from '../components/WorkFollowSheet';
import { useFollowGate } from '../hooks/useFollowGate';
import RollNumber from '../components/ui/RollNumber';
import { loadWorkImages } from '../lib/workImages';
import {
  storySince, freeCutoff, buildWorkGroups, buildWeekGroup, workNext, daysBetween, loadStoryLast, saveStoryLast,
  loadStreak, currentStreak, markStreakToday, buildCatchUpGroup, buildNoticeGroup, WEEK_KEY, type StoryGroup,
} from '../lib/story';
import SwipeCards, { type DeckState } from '../components/story/SwipeCards';
import { PassedSheet } from '../components/story/SwipeSummary';
import { usePassed } from '../lib/passed';
import { getLike } from '../lib/likeStore';
import { useDismissed } from '../lib/dismissed';
import { saveAutoAddDraft } from '../lib/autoAdd';
import { poolOf } from '../components/autoadd/ruleDraft';
import { WorkStoryCard, WeekStoryCard, AddWorkCard, STORY_CARD_H, type CardBeta } from '../components/story/WorkStoryCard';
import { useBeta } from '../lib/beta';
import { useWorkImagePicker } from '../components/story/useWorkImagePicker';
import HomeBirthday from '../components/home/HomeBirthday';
import HomeEvents from '../components/home/HomeEvents';
import { upcomingBirthdays } from '../lib/birthday';
import { saveBirthdayMemo } from '../lib/birthdayMemo';
import { homeEvents } from '../lib/homeEvents';

// ホーム（2026-10-04 作り直し・柴野）。仕様 → Obsidian: Decisions/2026-10-04-fanhive-home-story-premium.md
//   上: プロフィール（アイコン・名前・称号・ヌシ・連続記録・追加した予定）
//   中: 作品カードの横スクロール（1画面に2枚）。先頭は「今週のまとめ」、最後は「作品をフォロー」
//   丸を押すと、その作品の新着を1枚ずつ決めていくカード（2026-12-16。前は1件ずつめくるストーリー）。
//   今週発売・受付中・人気の区画は「今週のまとめ」に移した
//   下: 今日の誕生日とイベント2件（2026-12-28 柴野。作品カードを短くして、1画面目に入れた）

function shiftMonths(base: string, n: number): string {
  const d = new Date(base + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return todayStr(d);
}


// 詳細を開いて「戻る」で帰ってきたら、同じカードから続ける。
// 束ごと覚える（作り直すと、この回にスキップしたカードが消えて「戻す」で取り消せなくなる）
let storyResume: DeckState | null = null;

/** 大きな数字の1行（「7 件の新着」）。note は下の小さな字。onPress が無ければ灰色で、押せない（見終えた「0 件の新着」） */
function CountRow({ value, rollKey, label, note, onPress }: {
  value: number; rollKey: string; label: string; note: string | null; onPress?: () => void;
}) {
  const row = 'mx-4 mt-1 w-[calc(100%-32px)] flex items-end gap-3 text-left';
  const inner = (
    <>
      <span className="num text-[60px] font-extrabold leading-[0.82]" style={onPress ? undefined : { color: 'var(--label-tertiary)' }}>
        <RollNumber value={value} rollKey={rollKey} from="up" />
      </span>
      <span className="flex-1 min-w-0 pb-0.5">
        <span className={`block text-[17px] font-extrabold leading-tight ${onPress ? '' : 'text-label-secondary'}`}>{label}</span>
        {note && <span className="block text-[13px] text-label-secondary">{note}</span>}
      </span>
      {onPress && <ChevronRight size={20} aria-hidden className="text-label-tertiary flex-shrink-0 mb-1" />}
    </>
  );
  return onPress
    ? <button onClick={() => onPress()} className={`pressable ${row}`}>{inner}</button>
    : <div className={row}>{inner}</div>;
}

export default function Home() {
  const navigate = useNavigate();
  const navType = useNavigationType();
  const [searchParams] = useSearchParams();
  // 通知から ?story=<作品> で開いた。ホームを開いたまま通知を押したときもここで開く（前は開いた直後の1回しか見ていなかった）
  const storyParam = searchParams.get('story');
  const { user, loading: authLoading } = useAuth();
  const { lost, tries, retry } = useLoadGate();
  /** 控えも無く、読めなかった物（予定・フォロー） */
  const [failed, setFailed] = useState({ items: false, follows: false });
  const { isHidden } = useHiddenContent(user?.id);
  const toast = useToast();
  const premium = usePremium();
  const tourStep = useTourStep();
  // 前から使っている無料の人に、新しい課金の案内を1回だけ出す（2026-11-28 柴野）。
  // 案内（/premium）を一度でも開いた人には出さない（開くと PAYWALL_SEEN_KEY が付く。初回の案内の最後でも開く）。
  // 買えるのはアプリだけなので、アプリで、最初の案内を終えた人に、ホームを開いて少したってから
  useEffect(() => {
    if (!FEATURE_PREMIUM || !Capacitor.isNativePlatform() || premium || tourStep) return;
    try { if (localStorage.getItem(PAYWALL_SEEN_KEY) || !localStorage.getItem(ONBOARDING_KEY)) return; } catch { return; }
    // 起動して最初の画面がホームの時（通知から開いた）は、その上にかぶせない
    if (hasPendingEvent() || !leftFirstScreen()) return;
    // アンケートがまだの人は、そちらが先（1回の起動にかぶせる物は1つまで。lib/firstScreen.ts）
    if (!user || shouldAskSurvey(user.created_at)) return;
    // 会員の判定がサーバーで確定するのを待つ（端末の覚えが古いと、買った人に出てしまう）
    // 更新の知らせが決まるのも待ち（長くても10秒）、新機能の紹介を出した起動では出さない（次の起動で出る。覆う物は1回の起動に1つ）
    let waits = 0;
    const open = () => {
      if (featureNewsShownThisLaunch()) return;
      if (newsPending() && waits < 10) { waits++; t = setTimeout(open, 1000); return; }
      if (!isPremiumCached() && takeOverlay('paywall')) navigate('/premium?from=intro');
    };
    let t = setTimeout(open, 2500);
    return () => clearTimeout(t);
  }, [premium, tourStep, navigate, user]);
  // 控えは最初の描画から使う（描いてから入れると、タブを行き来するたびに骨組みが1コマ出て、下が動いていた）
  const [items, setItems] = useState<CalendarEvent[] | null>(() => getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY) ?? null);
  const [cachedFollows] = useState(() => (user ? getCached<Work[]>(`follows:${user.id}`) : undefined));
  const [follows, setFollows] = useState<Work[]>(cachedFollows ?? []);
  // フォロー中の作品を読み終えたか。一覧はキャッシュから先に出るので、読み終える前に「0作品」として
  // フォローしていない人向けの案内が一瞬出ていた（2026-10-04 柴野「ヒヤヒヤする」）。読み終えるまでは読み込み中を出す
  const [followsReady, setFollowsReady] = useState(!!cachedFollows);
  const [followIds, setFollowIds] = useState<Set<string>>(() => new Set(cachedFollows?.map((w) => w.id)));
  const [followDates, setFollowDates] = useState<Map<string, string>>(new Map());
  const [followSheetOpen, setFollowSheetOpen] = useState(false);
  // 上限の人は、作品名を打たせてから止めない（Follows.tsx の openAdd と同じ）
  const followGate = useFollowGate();
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set((user && getCached<string[]>(`liked:${user.id}`)) || []));
  const [workImages, setWorkImages] = useState<Record<string, string>>(loadWorkImages);
  useEffect(() => {
    const onChange = () => setWorkImages(loadWorkImages());
    window.addEventListener('fan-work-images', onChange);
    return () => window.removeEventListener('fan-work-images', onChange);
  }, []);
  const iconPicker = useWorkImagePicker();
  const [seen, setSeen] = useState<Set<string>>(loadSeenEventIds);
  const [, setStreak] = useState(() => currentStreak(loadStreak()));
  const today = todayStr();
  const rootRef = useRef<HTMLDivElement>(null);

  // 開いたら最上部から表示（タブ移動でスクロール位置を引き継がない）。戻ってきたときは lib/scrollMemory が前の位置へ戻す
  useEffect(() => {
    if (navType === 'POP') return;
    let el = rootRef.current?.parentElement as HTMLElement | null;
    while (el) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') el.scrollTop = 0;
      el = el.parentElement;
    }
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    let alive = true;
    const from = shiftMonths(today, -12), to = shiftMonths(today, 18);
    // 期間は日付で変わるが、キーは固定（昨日の一覧でも、取り直すまでの間に出すには十分）
    const key = EXPLORE_EVENTS_KEY;
    // キャッシュを即表示し、裏で再取得して最新化（Exploreタブと共有）
    const cached = getCached<CalendarEvent[]>(key);
    if (cached) setItems(cached);
    else void loadCachedLarge<CalendarEvent[]>(key).then((v) => { if (alive && v) setItems((prev) => prev ?? v); });
    setFailed((f) => ({ ...f, items: false }));
    listExploreEvents(from, to)
      .then((d) => { if (!alive) return; setItems(d); setCachedLarge(key, d); })
      .catch(() => { if (alive) setFailed((f) => ({ ...f, items: true })); });
    return () => { alive = false; };
  }, [today, tries]);

  // 通知から開いた時は、いまの一覧が届くまで束を作るのを待つ（控えの一覧には、通知が知らせた新着がまだ入っていない）。
  // 通信が遅い・つながらない時（stale）は、控えの一覧で開く。通知の分がもう無いと決めてよいのは、取り直せた時（fresh）だけ
  const [noticeReady, setNoticeReady] = useState<false | 'fresh' | 'stale'>(false);
  useEffect(() => {
    if (!storyParam) { setNoticeReady(false); return; }
    let alive = true;
    // 見た予定は、カードを閉じた時にしか読み直していない。開いたまま押した時に、いま決めた分から始まらないように
    const ready = (how: 'fresh' | 'stale') => { if (alive) { setSeen(loadSeenEventIds()); setNoticeReady(how); } };
    const t = setTimeout(() => ready('stale'), 2500);
    refreshExploreEvents(shiftMonths(today, -12), shiftMonths(today, 18))
      // 控えで開いた後に届いた分も、ホームの数とカードに入れる（開いているカードの束は変わらない）
      .then((d) => { setItems(d); setCachedLarge(EXPLORE_EVENTS_KEY, d); ready('fresh'); })
      .catch(() => ready('stale'));
    return () => { alive = false; clearTimeout(t); };
  }, [storyParam, today]);

  // カードの束が決まるまでは、起動の絵を消さない（長くても上の2.5秒）。前は「21 これからの予定」→「0 件の新着」→ カードと、
  // 開くまでに数字が2回変わっていた
  useEffect(() => {
    if (!storyParam) return;
    let release: (() => void) | null = markPageLoading();
    const off = () => { release?.(); release = null; };
    const t = setTimeout(off, 2500);
    return () => { clearTimeout(t); off(); };
  }, [storyParam]);

  const reloadFollows = () => {
    if (!user) return;
    const fkey = `follows:${user.id}`;
    const cachedF = getCached<Work[]>(fkey);
    if (cachedF) { setFollows(cachedF); setFollowIds(new Set(cachedF.map((w) => w.id))); setFollowsReady(true); }
    setFailed((f) => ({ ...f, follows: false }));
    listAllParticipatedWorks(user.id).then((ws) => { setFollows(ws); setFollowIds(new Set(ws.map((w) => w.id))); setCached(fkey, ws); setFollowsReady(true); })
      .catch(() => setFailed((f) => ({ ...f, follows: true })));
    listFollowDates(user.id).then(setFollowDates).catch(() => {});
  };

  useEffect(() => {
    if (!user) return;
    const lkey = `liked:${user.id}`;
    reloadFollows();
    const cachedL = getCached<string[]>(lkey);
    if (cachedL) setLikedIds(new Set(cachedL));
    listLikedEventIds(user.id).then((ids) => { setLikedIds(ids); setCached(lkey, [...ids]); }).catch(() => {});
  }, [user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  // オンボーディングはこの画面の上に重なって作品を選ばせるので、閉じてもこの画面は開き直さない。
  // 知らせを受けて作品の並びを読み直す（読み直さないと、選んだ作品が上の並びに出ない）
  useEffect(() => {
    const onFollows = () => reloadFollows();
    window.addEventListener(FOLLOWS_EVENT, onFollows);
    return () => window.removeEventListener(FOLLOWS_EVENT, onFollows);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps


  // 値下がり・再入荷（プレミアム）。1件ずつ知らせると煩わしいので、ここでは**件数だけ**出して
  // 中身は専用ページ(/price-drops)に集める。未読は端末ローカルの既読時刻で判定する。
  const priceAlerts = useFeature('priceAlerts');
  const [alertCount, setAlertCount] = useState({ drop: 0, restock: 0 });
  useEffect(() => {
    if (!user || !priceAlerts) { setAlertCount({ drop: 0, restock: 0 }); return; }
    let alive = true;
    listMyPriceChanges(user.id)
      .then((cs) => {
        if (!alive) return;
        const unseen = unseenChanges(cs);
        setAlertCount({
          drop: unseen.filter((c) => c.kind === 'price_drop').length,
          restock: unseen.filter((c) => c.kind === 'restock').length,
        });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [user?.id, priceAlerts, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const alertTotal = alertCount.drop + alertCount.restock;
  const alertLabel = alertCount.drop && alertCount.restock ? '値下がり・再入荷したものがあります'
    : alertCount.restock ? '再入荷したものがあります' : '値下がりしたものがあります';

  // ─── ストーリー ───────────────────────────────────────────────
  const workColorMap = useMemo(() => buildWorkColorMap(follows), [follows]);
  // 無料の人は毎朝9時までの投稿だけ。課金の人は投稿された時点で入る
  // 朝9時より前から開いたままの画面で9時の通知を押した時も、その9時までを入れる（noticeReady）
  const cutoff = useMemo(() => (premium ? null : freeCutoff()), [premium, today, noticeReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const since = useMemo(() => storySince(), []);
  // カードでスキップした予定は、もうカードに出さない（探す・カレンダー・「次の締切・発売」には出る）
  const passed = usePassed();
  const dismissed = useDismissed();
  const offCards = useCallback((e: CalendarEvent) => isHidden(e) || passed.has(e.id), [isHidden, passed]);
  const workGroups = useMemo(() => buildWorkGroups(items ?? [], follows, {
    seen, since, cutoff, colors: workColorMap, images: workImages, isHidden: offCards,
  }), [items, follows, seen, since, cutoff, workColorMap, workImages, offCards]);
  const weekGroup = useMemo(() => buildWeekGroup(items ?? [], followIds, seen, offCards), [items, followIds, seen, offCards]);
  // ♡ がまだ少ない人には、まだ ♡ していないこれからの予定をカードで出す（今使っている人にも）。
  // これからの予定に ♡ が5件たまったら、もう出さない
  const catchUp = useMemo(() => buildCatchUpGroup(items ?? [], followIds, likedIds, offCards), [items, followIds, likedIds, offCards]);
  const likedUpcoming = useMemo(() => {
    if (!likedIds.size) return 0;
    return (items ?? []).filter((e) => likedIds.has(e.id) && deriveStatus(e, today) !== 'ended').length;
  }, [items, likedIds, today]);
  const showCatchUp = likedUpcoming < 5 && catchUp.pages.length >= 3;
  // スキップした予定（新しい順）。カードのまとめの下から見返す。終わった予定は出さない
  const passedEvents = useMemo(() => {
    if (!passed.size) return [];
    const byId = new Map((items ?? []).map((e) => [e.id, e]));
    return [...passed].reverse().map((id) => byId.get(id))
      .filter((e): e is CalendarEvent => !!e && !isHidden(e) && deriveStatus(e, today) !== 'ended');
  }, [items, passed, isHidden, today]);
  const [passedOpen, setPassedOpen] = useState(false);
  // 作品カードの下: 誕生日とイベント。誕生日はフォロー中が先で、無ければほかの作品から。イベントはフォロー中の作品だけ（2027-01-02 柴野）
  const shownItems = useMemo(() => (items ?? []).filter((e) => !isHidden(e)), [items, isHidden]);
  const birthdays = useMemo(() => upcomingBirthdays(shownItems, today).filter((e) => !!e.workId), [shownItems, today]);
  const events = useMemo(() => homeEvents(shownItems, followIds, today), [shownItems, followIds, today]);
  const colorOf = (e: CalendarEvent) => (e.workId ? workColorOf(workColorMap, e.workId) : 'var(--accent-color)');
  // 次のロード画面に出す誕生日を端末に控えておく（フォローを変えた時も、ここで作り直す。lib/birthdayMemo.ts）
  useEffect(() => {
    if (items?.length && followsReady) saveBirthdayMemo(shownItems, followIds, workColorMap);
  }, [items, shownItems, followsReady, followIds, workColorMap]);
  const allGroups = useMemo(() => [weekGroup, ...workGroups], [weekGroup, workGroups]);
  // まだ見ていない新着の合計（見るたびに減る）
  const unseenTotal = useMemo(() => workGroups.reduce((n, g) => n + g.unseen, 0), [workGroups]);
  // 無料の人の、9時の締めより後に入った新着の数（「新着をすぐ見る」のヒントのきっかけ・lib/moments.ts）
  // 同じ数を、新着の数字の下にいつも小さく出す（2026-12-17: ヒントは3日に1つの枠に入った時しか出ず、
  // 無料と課金の差がふだん見えていなかった）
  const lateNew = useMemo(() => {
    if (!cutoff || !items || !followsReady) return null;
    const n = items.filter((e) => e.workId && followIds.has(e.workId) && (e.createdAt ?? '') > cutoff && !isHidden(e)).length;
    return { n, when: (todayStr(nextFreeDelivery()) === today ? '今日' : '明日') as '今日' | '明日' };
  }, [cutoff, items, followsReady, followIds, isHidden, today]);
  useEffect(() => { if (lateNew) noteLateNew(lateNew.n, lateNew.when); }, [lateNew]);
  const hasLate = FEATURE_PREMIUM && !!lateNew && lateNew.n > 0;
  // 作品ごとの「次の予定」
  const nexts = useMemo(() => {
    const byWork = new Map<string, CalendarEvent[]>();
    for (const e of items ?? []) if (e.workId) (byWork.get(e.workId) ?? byWork.set(e.workId, []).get(e.workId)!).push(e);
    return new Map(follows.map((w) => [w.id, workNext(byWork.get(w.id) ?? [], likedIds, isHidden)]));
  }, [items, follows, likedIds, isHidden]);

  // 開いている間は、開いた時点の並びを固定する（「見た」「スキップした」が増えるたびに並びが変わらないように）。
  // 1回に開くのは1作品ぶん（見終えたらまとめを出す。前は次の作品へ続いていた）
  const [story, setStory] = useState<DeckState | null>(null);
  // 開いたまま同じ束の通知を押すと key が同じで、前の位置のまま中身だけ替わる（最後の1枚なら勝手に閉じる）ので、開くたびに変える
  const openNo = useRef(0);
  // unread: 一覧をまだ読めていない。無いとは言い切れないので、空でも「まだありません」と言わない
  const openStory = (key: string, eventId?: string, unread = false) => {
    const groups = allGroups;
    const g = groups.findIndex((x) => x.key === key);
    if (g < 0) return;
    if (!groups[g].pages.length) { if (!unread) toast(key === WEEK_KEY ? '今週の予定はまだありません' : '新着はまだありません'); return; }
    // どこから開くか（2026-12-03 柴野「閉じてもう一度開くと、常に最初から」）
    //   ・戻ってきた・押した予定があればそこ
    //   ・今週のまとめは、最後に見ていた予定から（中身は新着ではないので、探すで見ただけで「見た」になっていて、
    //     「まだ」を目印にすると最初に戻ったり飛んだりしていた）
    //   ・作品は、まだ見ていない新着があれば最初の「まだ」から。全部見ていたら最後に見ていた予定から
    //   ・最後の1件まで見終えていたら最初から
    const pages = groups[g].pages;
    const at = (id?: string) => (id ? pages.findIndex((p) => p.event.id === id) : -1);
    const byId = at(eventId);
    const lastIdx = at(loadStoryLast()[key]);
    const resume = lastIdx >= 0 && lastIdx < pages.length - 1 ? lastIdx : -1;
    const page = byId >= 0 ? byId
      : key === WEEK_KEY ? (resume >= 0 ? resume : 0)
      : groups[g].unseen > 0 ? groups[g].start : Math.max(0, resume);
    setPassedOpen(false);
    openNo.current++;
    setStory({ group: groups[g], page });
  };
  // 見終えて ♡ が無かったときは、まとめの代わりに一言だけ（スキップした予定はここから見返せる）
  const closeStory = (passedNow?: number) => {
    setStory(null);
    setSeen(loadSeenEventIds());
    if (passedNow) toast(`${passedNow}件をスキップしました`, 'success', { label: '見る', onClick: () => setPassedOpen(true) });
  };
  // カードを閉じた時に、新着が0になっていたら震わせる（数字は回って灰色の0で止まる）。
  // 開いた時の数と比べる（スキップした分は、開いている間に減っていく）。見終えたまとめを出した回は、そこで震えているので鳴らさない
  const unseenAtOpen = useRef(0);
  useEffect(() => {
    if (story) { unseenAtOpen.current = unseenTotal; return; }
    if (unseenAtOpen.current > 0 && unseenTotal === 0) haptic.success();
    unseenAtOpen.current = 0;
  }, [story]); // eslint-disable-line react-hooks/exhaustive-deps
  const onSeen = (e: CalendarEvent) => {
    if (story) saveStoryLast(story.group.key, e.id);
    addSeenEventId(seenKeyOf(e));
    setStreak(currentStreak(markStreakToday()));
  };

  // 詳細から戻ってきた
  const resumed = useRef(false);
  useEffect(() => {
    if (!items || !followsReady || (storyParam && !noticeReady)) return;
    if (resumed.current && !storyParam) return;
    const first = !resumed.current;
    resumed.current = true;
    // 覚えた束は「戻る」で帰ってきたときにだけ使う（ほかの道で来たら捨てる。残すと、後の「戻る」で急に開く）
    const r = storyResume;
    storyResume = null;
    // フォローが空なのは、読めなかった時（通知が届くのはフォローしている人だけ）
    const fresh = noticeReady === 'fresh' && follows.length > 0;
    // 今週のまとめは、毎朝の「今日・明日が予約締切」の行き先。通知に出した分（締切と新着）だけを開く。
    // もう無ければ（古い通知を後から押した・締切を過ぎた・見終えた）、関係の無いカードは開かずカレンダーへ（2027-01-02）
    if (storyParam === WEEK_KEY) {
      const g = buildNoticeGroup(items, followIds, workGroups, seen, offCards,
        (e) => dismissed.has(e.id) || (premium ? likedIds.has(e.id) : isNotifyActive(e.id, false)));
      if (!g.pages.length && fresh) { navigate('/saved', { replace: true }); return; }
      navigate('/', { replace: true });
      if (!g.pages.length) { openStory(WEEK_KEY, weekGroup.pages[0]?.event.id, true); return; }
      setPassedOpen(false); openNo.current++; setStory({ group: g, page: 0 });
      return;
    }
    if (storyParam) {
      const same = story?.group.key === storyParam;
      if (!same && fresh && !workGroups.find((g) => g.key === storyParam)?.unseen) { navigate('/saved', { replace: true }); return; }
      navigate('/', { replace: true });
      // 同じ作品のカードを開いたままなら、いま見ている（まだ決めていない）1枚から続ける。新着はその後ろに入る
      const last = same ? loadStoryLast()[storyParam] : undefined;
      const undecided = last && !passed.has(last) && !(getLike(last)?.liked ?? likedIds.has(last)) ? last : undefined;
      openStory(storyParam, undecided, !fresh);
      return;
    }
    if (first && navType === 'POP' && r) setStory(r);
  }, [items, followsReady, storyParam, noticeReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // 新着が1件も無い日は、ホームを開くだけで連続記録を伸ばす
  useEffect(() => {
    if (!items || !followsReady || !follows.length) return;
    if (workGroups.every((g) => g.unseen === 0)) setStreak(currentStreak(markStreakToday()));
  }, [items, followsReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // beta の人だけ、作品カードに探す入口（件数つき）と新着の一覧を出す（2026-11-19）
  const beta = useBeta(user?.id);
  const findCounts = useMemo(() => {
    const m = new Map<string, { preorder: number; goods: number; event: number }>();
    if (!beta) return m;
    for (const e of items ?? []) {
      if (!e.workId || isHidden(e)) continue;
      const st = deriveStatus(e, today);
      if (st === 'ended' || st === 'soldout') continue;
      const c = m.get(e.workId) ?? m.set(e.workId, { preorder: 0, goods: 0, event: 0 }).get(e.workId)!;
      if (st === 'preorder') c.preorder++;
      if (deriveItemType(e) === 'goods') c.goods++; else c.event++;
    }
    return m;
  }, [beta, items, isHidden, today]);
  const cardBeta = (g: StoryGroup): CardBeta | undefined => {
    if (!beta || !g.workId) return undefined;
    const c = findCounts.get(g.workId) ?? { preorder: 0, goods: 0, event: 0 };
    const w = g.workId;
    return {
      finds: [
        { key: 'new', label: '新着', n: g.unseen },
        { key: 'preorder', label: '受付中', n: c.preorder },
        { key: 'goods', label: 'グッズ', n: c.goods },
        { key: 'event', label: 'イベント', n: c.event },
      ],
      onFind: (key) => {
        if (key === 'new') goExplore(w, true);
        else if (key === 'preorder') navigate(`/explore?work=${w}&st=preorder&mode=goods`);
        else navigate(`/explore?work=${w}&mode=${key}`);
      },
      onStoryAt: (id) => openStory(g.key, id),
    };
  };

  const openEvent = (e: CalendarEvent) => navigate(`/item/${e.id}`);
  const onLike = async (e: CalendarEvent, want: boolean) => {
    if (!user) return undefined;
    const r = await toggleLike(e.id, user.id, want);
    // 作品カードの「次の締切・発売」（いいねした予定を優先）にもすぐ映す
    setLikedIds((s) => { const n = new Set(s); if (r.liked) n.add(e.id); else n.delete(e.id); return n; });
    return r;
  };
  // この作品を探す＝その作品の予定すべて。onlyNew はその作品の新着だけ（?new=1。ホームの作品の丸と同じ範囲。beta のカードの「新着」）。
  // 「新着を見る」は丸と同じカードを開く（2027-01-02。前は探すへ移っていた）
  // グッズ／イベントは、その中で多いほうで開く（少ないほうで開くと何も出ないことがあった）
  const goExplore = (workId: string, onlyNew: boolean) => {
    const g = workGroups.find((x) => x.workId === workId);
    const pool = onlyNew
      ? (g?.pages ?? []).filter((p) => !seen.has(p.event.id)).map((p) => p.event)
      : (items ?? []).filter((e) => e.workId === workId && !isHidden(e));
    const goods = pool.filter((e) => deriveItemType(e) === 'goods').length;
    const mode = pool.length ? (goods * 2 >= pool.length ? 'goods' : 'event') : null;
    navigate(`/explore?work=${workId}${onlyNew ? '&new=1' : ''}${mode ? `&mode=${mode}` : ''}`);
  };

  const cardsRef = useRef<HTMLDivElement>(null);
  // 作品カードの横の位置も、戻ってきたときは前の位置へ（前は先頭の「今週のまとめ」に戻っていた）
  const { key: locKey } = useLocation();
  const cardsX = useRef(backValue<number>('home_cards_x', locKey, navType === 'POP'));
  // 通知から開いて束を決めている間も、読み込み中にしておく（アプリを開いたまま押した時も、数字が続けて変わらないように）
  const loading = items === null || !followsReady || (!!storyParam && (authLoading || !!user));
  const unread = (items === null && failed.items) || (!followsReady && failed.follows) || (loading && lost);
  useLayoutEffect(() => {
    const el = cardsRef.current;
    if (!el) return;
    if (cardsX.current) { el.scrollLeft = cardsX.current; cardsX.current = undefined; }
    const on = () => rememberBackValue('home_cards_x', locKey, el.scrollLeft);
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, [loading, locKey]);

  // 値下がり・再入荷があればその件数（中身は専用ページ）。2026-11-07 デザインの一新: 見出しの下に1行で出す。
  // 受け取れることの案内（プレミアム）はマイページへ移した
  const alertRow = alertTotal > 0 ? (
    <button onClick={() => navigate('/price-drops')}
      className="pressable mx-4 mt-3 w-[calc(100%-32px)] flex items-center gap-2 py-2.5 text-left"
      style={{ borderTop: '0.5px solid var(--separator)', borderBottom: '0.5px solid var(--separator)' }}>
      <TrendingDown size={18} aria-hidden style={{ color: 'var(--color-success)' }} className="flex-shrink-0" />
      <span className="flex-1 min-w-0 truncate text-[15px] font-bold">{alertLabel}</span>
      <span className="num text-[15px] font-extrabold" style={{ color: 'var(--color-success)' }}>{alertTotal}</span>
      <ChevronRight size={16} aria-hidden className="text-label-tertiary flex-shrink-0" />
    </button>
  ) : null;

  // 広告バナー: ステータスバー直下に表示し、ヘッダー余白をバナー高さ分広げて被りを防ぐ。
  const { pad: adPad, shown: adShown } = useAdBannerState();
  // 無料の人の次の9時が今日か明日か（9時より前に開いたら今日）

  return (
    <div ref={rootRef}>
      <div className="px-4 pb-1 sticky top-0 z-20" data-skin-bar="main" style={{ paddingTop: adPad, backgroundColor: 'var(--bg-primary)' }}>
        {/* バナーのすぐ下に、ごく小さく（広告が気になった瞬間に目に入る所。ホームだけ・広告を出しているときだけ） */}
        {adShown && FEATURE_PREMIUM && (
          <div className="flex justify-end -mt-1.5 -mb-1">
            <button onClick={() => navigate('/premium?from=noAds')}
              className="pressable tap-44 py-1 pl-3 text-[11px] text-label-secondary">広告を消す</button>
          </div>
        )}
        <div className="flex items-center h-11">
          <h1 className="flex-1 text-[24px] font-extrabold">ホーム</h1>
          {/* 探すの画面を、字を打てる形で開く（字を打つ欄は探すに1つ。2027-01-02） */}
          <button data-hint="home-search" onClick={() => navigate('/explore', { state: { search: true } })} aria-label="探す" className="pressable tap-44 w-10 h-10 -mr-2 rounded-full flex items-center justify-center"><Search size={22} /></button>
        </div>
      </div>
      <WorkFollowSheet open={followSheetOpen} onClose={() => setFollowSheetOpen(false)} onChanged={reloadFollows} />
      {iconPicker.input}

      {/* 数を言う行は1つだけ（2027-01-02。前は新着・9時の待ち・これからの予定の3つが重なる日があった）。
          新着があれば新着、無くて ♡ がまだ少ない人には、これからの予定。数は見るたびに減り、見終えたら灰色の0で残る。
          2026-11-07 デザインの一新: プロフィールの券と課金の入口はマイページへ移し、ここは新着だけにした */}
      {!loading && (unseenTotal > 0 ? (
        // 押すと新着のある最初の作品から見られる。
        // 「ストーリー」は Instagram の呼び名なので出さず、何ができるかで書く（2026-10-04 柴野）
        <CountRow value={unseenTotal} rollKey="home:new" label="件の新着" note={hasLate ? null : '作品を押してチェック'}
          onPress={() => { const g = workGroups.find((x) => x.unseen > 0); if (g) openStory(g.key); }} />
      ) : showCatchUp ? (
        <CountRow value={catchUp.pages.length} rollKey="home:catchup" label="これからの予定" note={hasLate ? null : '♡ するとカレンダーに入ります'}
          onPress={() => { setPassedOpen(false); setStory({ group: catchUp, page: 0 }); }} />
      ) : follows.length > 0 ? (
        <CountRow value={0} rollKey="home:new" label="件の新着" note={null} />
      ) : null)}
      {/* 無料の人の、9時の締めより後に入った新着。数だけ見せて、すぐ見たい人を案内へ。ある日は、小さな1行はこれだけ。
          上下の余白は押せる広さのため（下のカードの並びと重なるので前に出す） */}
      {!loading && hasLate && lateNew && (
        <button onClick={() => { logMoment('/late-new/go'); navigate('/premium?from=newEventDigest'); }}
          className="pressable relative z-[1] mx-4 -mt-1 -mb-3 py-3 flex items-center gap-1.5 text-[13px] text-label-secondary text-left">
          <Clock size={13} aria-hidden className="flex-shrink-0" />
          <span>あと<span className="num font-bold text-label-primary">{lateNew.n}</span>件は、{lateNew.when}9時に表示されます</span>
          <span className="inline-flex items-center gap-0.5 font-bold flex-shrink-0" style={{ color: 'var(--accent-text)' }}>
            <Crown size={12} aria-hidden />すぐ見る
          </span>
        </button>
      )}
      {alertRow}
      {/* おまかせ登録のすすめ（AutoAddNudge）は、下のバーにおまかせが入ったので外した（2026-12-28） */}
      {/* 作品のアイコンに推しの画像を入れられることの案内は、場面ごとのヒント（Hints.tsx の home-icon）にした（2026-11-07 柴野） */}
      {unread ? <LoadFailed onRetry={retry} /> : loading ? (
        <div className="px-3 pt-3"><SkeletonList count={2} /></div>
      ) : (
        <div ref={cardsRef} className="flex gap-3 overflow-x-auto snap-x snap-mandatory px-4 pt-3 pb-0.5 scroll-px-4" style={{ scrollbarWidth: 'none' }}>
          {follows.length > 0 && (
            <WeekStoryCard group={weekGroup} height={STORY_CARD_H} onStory={() => openStory(WEEK_KEY)} />
          )}
          {workGroups.map((g) => {
            const at = followDates.get(g.key);
            return (
              <WorkStoryCard key={g.key} group={g} height={STORY_CARD_H}
                followDays={at ? Math.max(1, daysBetween(todayStr(new Date(at)), today) + 1) : null}
                next={nexts.get(g.key) ?? { mine: false, main: null, after: [] }}
                onStory={() => openStory(g.key)}
                onPickIcon={() => void iconPicker.pick(g.key)}
                onNew={() => openStory(g.key)}
                onSearch={() => goExplore(g.key, false)}
                onOpenEvent={openEvent} beta={cardBeta(g)} />
            );
          })}
          <AddWorkCard height={STORY_CARD_H} onAdd={() => void followGate(follows.length).then((stop) => { if (!stop) setFollowSheetOpen(true); })}
            note={!premium && follows.length >= 1 && follows.length < freeFollowLimit() ? `あと${freeFollowLimit() - follows.length}作品フォローできます` : null} />
        </div>
      )}
      {!loading && (
        <>
          <HomeBirthday people={birthdays} followIds={followIds} today={today} colorOf={colorOf} onList={() => navigate('/explore?tab=birthday')} onOpen={openEvent} />
          <HomeEvents events={events.shown} rest={events.rest} today={today} colorOf={colorOf} onOpen={openEvent} onMore={() => navigate('/explore?mode=event&birthday=0')} />
        </>
      )}

      {story && (
        <SwipeCards key={`${story.group.key}:${openNo.current}`} group={story.group} initial={story.page} initialChoices={story.choices} likedIds={likedIds} colors={workColorMap} passed={passedEvents}
          onClose={closeStory} onSeen={onSeen} onLike={onLike}
          onCalendar={() => { closeStory(); navigate('/saved'); }}
          onAutoAdd={(rule) => { saveAutoAddDraft(rule); closeStory(); navigate('/auto-add', { state: { idea: rule } }); }}
          ruleSource={(liked) => {
            const ids = new Set([...likedIds, ...liked.map((e) => e.id)]);
            return { events: items ?? [], pool: poolOf(items ?? [], follows, user?.id, isHidden), works: follows, likedIds: ids,
              decided: (e) => ids.has(e.id) || passed.has(e.id), cutoff, premium, today };
          }}
          onOmakase={(idea) => { closeStory(); navigate('/auto-add', { state: { idea } }); }} onCard={() => { closeStory(); navigate('/card', { state: { from: 'next' } }); }}
          onSummary={() => { unseenAtOpen.current = 0; }}
          onOpenDetail={(e, at, tab) => {
            storyResume = { group: story.group, page: at.page, choices: at.choices };
            unseenAtOpen.current = 0;
            setStory(null);
            navigate(`/item/${e.id}${tab ? `?tab=${tab}` : ''}`);
          }} />
      )}
      {/* 見終えて ♡ が無かったときの一言（トースト）の「見る」から開く。カードを開いている間は、カードの側が出す */}
      {!story && (
        <PassedSheet open={passedOpen} events={passedEvents} likedIds={likedIds} onClose={() => setPassedOpen(false)}
          colorOf={(e) => (e.workId && workColorMap.get(e.workId)) || 'var(--accent-color)'}
          onOpen={(e) => { setPassedOpen(false); navigate(`/item/${e.id}`); }} onLike={onLike} />
      )}
    </div>
  );
}
