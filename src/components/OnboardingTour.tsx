import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Heart, Bell, BellRing, BellOff, CalendarCheck, CalendarDays, Megaphone } from 'lucide-react';
import { recordAcquisition } from '../lib/acquisition';
import { notificationPermission } from '../lib/notifications';
import type { CalendarEvent } from '../types';
import type { Work } from '../lib/api';
import { setAdsSuppressed } from '../lib/adSuppress';
import { requestTracking } from '../lib/att';
import { haptic } from '../lib/haptics';
import { logScreen } from '../lib/screenLog';
import { markHintShownToday, markTourDoneToday } from '../lib/hintsSeen';
import { todayStr } from '../design/tokens';
import { loadTourCards, patchTourCards } from '../lib/tourCards';
import { ONBOARDING_KEY, TOUR_STEP_KEY, TOUR_EVENT_KEY, TOUR_CARDS_KEY, TOUR_EVENT, LIKED_EVENT, BELL_EVENT, FEATURE_PREMIUM, loadNotifyLeadDays } from '../lib/constants';

// オンボーディングの続き: **本物の画面**で、これから使う操作を1回ずつやってもらう（2026-09-29 柴野）。
//   cards    … 選んだ作品の今ある予定を、画面いっぱいのカードで ♡・スキップ（OnboardingCards.tsx）
//   offer    … ♡ から作ったおまかせの条件を1つ見せて、「はじめる」（OnboardingRule.tsx）
//              （2026-12-28 柴野の感想で作り直し。前は「何を」の表 rule → おまかせの画面のカード oma の順で、
//               おまかせが急に始まって見え、♡・スワイプができることも伝わらなかった）
//   like     … 探すで気になる予定の ♡ を押す。カードで ♡ が付かなかった人（選んだ作品に予定が無い・作品を選ばず
//              依頼だけ・ぜんぶスキップした・♡ を保存できなかった・予定が読めなかった）だけがここへ回る。
//              「あとで」で抜けた人は回さず、最後の1問へ
//   oma      … 前の作りの段（おまかせの画面のカードに ♡）。今は入らない。途中で閉じていた端末のためだけに残してある
//   calendar … 自動でカレンダーへ移り、いいねした予定がその日に入ったのを見せる
//   bell     … そのままベルを押して通知をONにする（ここで初めて通知の許可を聞く）
//   done     … 「これで通知が届きます！」（何日前に届くか・どこで変えられるか）
//   （2026-12-16 柴野: 投稿・自分だけの予定・アカウントの説明はここから外した。最初に覚えてもらうのは「♡・カレンダー・ベル」だけ。
//    投稿は初めて＋を押したときの案内（post/PostGuide）、ほかは場面ごとのヒント（Hints.tsx・1日1つ）で伝える）
//   source   … 「FanHiveをどこで知りましたか？」の1問（2026-11-13）。1回押せば終わる。ここだけ「スキップ」がある。
//              答えは user_acquisition に残す（lib/acquisition.ts）。良さを感じる前に聞くと離れる人が増えるので最後に置く
// **スキップは無い**。下のタブは押せなくしてある（index.css の body[data-tour-step]）。
// 押してほしいボタン（data-tour="like" / "bell"）は同じ CSS で光らせる。
// 終わったら ONBOARDING_KEY を立て、トラッキングの許可(ATT)を聞く（通知の許可と重ならないよう、そのあと）。
//
// 段階は端末に残す（途中でアプリを閉じても、次の起動で続きから）。

export type TourStep = 'cards' | 'offer' | 'oma' | 'like' | 'calview' | 'calendar' | 'bell' | 'done' | 'source';

const STEPS: readonly string[] = ['cards', 'offer', 'oma', 'like', 'calview', 'calendar', 'bell', 'done', 'source'] satisfies TourStep[];

function readStep(): TourStep | null {
  try {
    const v = localStorage.getItem(TOUR_STEP_KEY);
    if (v && STEPS.includes(v)) return v as TourStep;
    // 前の作りの「何を」の表で閉じた人は、カードから
    if (v === 'rule') return 'cards';
    // 前の版の途中（投稿・自分だけの予定・アカウントの説明）で閉じた人は、最後の1問から
    return v === 'post' || v === 'personal' || v === 'account' ? 'source' : null;
  } catch { return null; }
}

function writeStep(step: TourStep | null): void {
  try {
    if (step) localStorage.setItem(TOUR_STEP_KEY, step);
    else { localStorage.removeItem(TOUR_STEP_KEY); localStorage.removeItem(TOUR_EVENT_KEY); localStorage.removeItem(TOUR_CARDS_KEY); }
  } catch { /* 残せなくても、この起動の間は続けられる */ }
  if (step !== current) logScreen(`/tour/${step ?? 'end'}`);
  current = step;
  window.dispatchEvent(new Event(TOUR_EVENT));
}

let current: TourStep | null = readStep();

function subscribe(fn: () => void): () => void {
  window.addEventListener(TOUR_EVENT, fn);
  return () => window.removeEventListener(TOUR_EVENT, fn);
}

/** 今の段階（案内中でなければ null） */
export function useTourStep(): TourStep | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

/** 案内の中でいいねした予定の id（カレンダーでその日を開くため） */
export function tourEventId(): string | null {
  try { return localStorage.getItem(TOUR_EVENT_KEY); } catch { return null; }
}

// 案内を終えてから、課金の案内へ移り終えるまでの間か（トラッキングの許可を待っている間は、まだタブの画面に居る）
let finishing = false;
/** 案内が終わりきったときの知らせ（途中に受けた共有を開く合図・App.tsx） */
export const TOUR_FINISHED_EVENT = 'fan-tour-finished';
/** 案内の途中か（終えた直後、課金の案内へ移り終えるまでを含む）。
 *  案内は決まった画面へ連れ戻すので、途中に受けた共有はここで止めておき、終わってから開く（App.tsx の NativeShareHandler） */
export function tourBusy(): boolean {
  return current !== null || finishing;
}

const FINISH_EVENT = 'fan-tour-finish';
/** 案内をここで終える。いいねできる予定が1件も無いとき（探すが空）の逃げ道。ふだんは使わない */
export function finishTourNow(): void {
  window.dispatchEvent(new Event(FINISH_EVENT));
}

/** いいねの知らせ（LIKED_EVENT）の中身。カードからは予定そのものも付けて、保存の通信を待たずに知らせる */
export type LikedDetail = { id: string; event?: CalendarEvent };

// 案内の中でいいねした予定。カレンダーは保存済みの予定を取り直して描くが、いいねの保存がまだ届いていなくても
// その予定を出せるように持っておく（この起動の間だけ）
let likedEvent: CalendarEvent | null = null;
/** 案内の中でいいねした予定（持っていれば）。カレンダーが取り直しを待たずに出すため */
export function tourLikedEvent(): CalendarEvent | null {
  return likedEvent;
}

// 作品を1つも選ばず、追加の依頼だけで進んだ人か（探すには予定の多い作品が出るので、そのわけを伝える）
let noWorkPicked = false;

// 作品選びで選んだ作品（選んだ順）と、そこで読み終えていた予定（この起動の間だけ。フォローの保存や取り直しを待たずに使う）
let pickedWorks: Work[] | null = null;
let pickedEvents: CalendarEvent[] | null = null;

/** 作品を選び終えたら呼ぶ。works は選んだ順。次の画面へ移るのは OnboardingTour が段階を見てやる */
export function startTour(works: Work[], events: CalendarEvent[] | null): void {
  noWorkPicked = works.length === 0;
  pickedWorks = works.length ? works : null;
  pickedEvents = events;
  if (works.length) patchTourCards({ works: works.map((w) => w.id), ids: null, done: [], likes: [], touched: false, later: false });
  writeStep(works.length ? 'cards' : 'like');
}

/** 条件の提案のあと。♡ した予定があれば、カレンダーで見せる1件を決めてそこへ */
function afterOffer(events: CalendarEvent[] | null): void {
  if (current !== 'offer') return;
  const { likes, later } = loadTourCards();
  if (!likes.length) { writeStep(later ? 'source' : 'like'); return; }
  // カレンダーのその日に並ぶ物を見せたいので、日付の決まった予定を先に
  const liked = likes.map((id) => events?.find((e) => e.id === id)).filter((e): e is CalendarEvent => !!e);
  const show = liked.find((e) => e.date && !e.dateLabel && e.date >= todayStr()) ?? liked[0];
  likedEvent = show ? { ...show, likedByMe: true } : null;
  try { localStorage.setItem(TOUR_EVENT_KEY, show?.id ?? likes[0]); } catch { /* 無くてもカレンダーは開ける */ }
  writeStep('calview');
}

/** おまかせに ♡ できるカードが無い（全部スキップしたときも）。探すで ♡ してもらう */
export function tourToExplore(): void {
  if (current === 'oma') writeStep('like');
}

const OnboardingCards = lazy(() => import('./OnboardingCards'));
const OnboardingRule = lazy(() => import('./OnboardingRule'));
/** おまかせの画面が出てこないときに、探すへ回すまで */
const OMA_WAIT_MS = 10000;

// 段階ごとの吹き出し。本文は短く（長いと読まれない）
// 2026-11-07 柴野「文章が長くてAIくさい」→ 見出しだけで分かるように短く。本文は無くてよいものは無し
type BubbleStep = Exclude<TourStep, 'cards' | 'offer'>;
const COPY: Record<BubbleStep, { icon: typeof Heart; title: string; body?: string }> = {
  oma: { icon: Heart, title: '気になる予定に ♡', body: 'カレンダーに入ります' },
  like: { icon: Heart, title: '気になる予定に ♡', body: 'カレンダーに入ります' },
  calview: { icon: CalendarDays, title: '予定はここに並びます' },
  calendar: { icon: CalendarCheck, title: '♡した予定が入りました' },
  bell: { icon: Bell, title: '右へ払って、通知をON' },
  // 本文は通知の設定（何日前か）に合わせて Bubble で組み立てる
  done: { icon: BellRing, title: '通知がONになりました' },
  source: { icon: Megaphone, title: 'FanHiveをどこで知りましたか？' },
};

// 知ったきっかけの選択肢と、残す値（user_acquisition の answer）。スキップは 'skipped'
const SOURCES: { label: string; value: string }[] = [
  { label: 'X', value: 'x' },
  { label: '友だちの共有・リンク', value: 'friend' },
  { label: 'TikTok', value: 'tiktok' },
  { label: 'Instagram', value: 'instagram' },
  { label: '検索', value: 'search' },
  { label: 'LLP・イベント', value: 'event' },
  { label: 'その他', value: 'other' },
];

// ベルを押したあと、通知が許可されなかったか（「これで通知が届きます」と言わないため）
let notifyDenied = false;

/** 「これで通知が届きます」の本文。いつ届くかは通知の設定（何日前）に合わせる */
function doneBody(): string {
  const lead = loadNotifyLeadDays();
  const when = lead > 0 ? `${lead}日前と当日の朝` : '当日の朝';
  return `${when}にお知らせします`;
}

export default function OnboardingTour() {
  const step = useTourStep();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [leaving, setLeaving] = useState(false);
  // 条件の提案の「ほかの作品も」から、プレミアムの案内を見ている間（戻ると続きから）
  const onPremium = step === 'offer' && pathname.startsWith('/premium');

  // 光らせる・タブを止めるのは CSS に任せる（どの画面の部品にも手を入れずに済む）
  useEffect(() => {
    if (step) document.body.dataset.tourStep = step;
    else delete document.body.dataset.tourStep;
  }, [step]);

  // 案内の間はバナーを出さない（吹き出しと重なる・押し間違える）
  useEffect(() => {
    if (step) setAdsSuppressed(true);
  }, [step]);

  // 段階に合った画面へ連れていく。予定詳細（/item/…）は開いてよい（詳細の ♡・ベルでも進める）
  useEffect(() => {
    if (!step || pathname.startsWith('/item/') || onPremium) return;
    const want = step === 'cards' || step === 'offer' ? '/' : step === 'oma' ? '/auto-add' : step === 'like' ? '/explore' : '/saved';
    if (pathname !== want) navigate(want, { replace: true });
  }, [step, pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // 通信が遅い・読み込めないなどで候補のカードが出てこなければ、探すへ（閉じ込めない）
  useEffect(() => {
    if (step !== 'oma') return;
    const t = setTimeout(() => { if (!document.querySelector('[data-tour="oma-deck"]')) tourToExplore(); }, OMA_WAIT_MS);
    return () => clearTimeout(t);
  }, [step]);

  // ♡ を押したら、少し待って（♡ の動きを見せてから）カレンダーへ
  useEffect(() => {
    if (step !== 'like' && step !== 'oma') return;
    const onLiked = (e: Event) => {
      const { id, event } = (e as CustomEvent<LikedDetail>).detail;
      try { localStorage.setItem(TOUR_EVENT_KEY, id); } catch { /* 無くてもカレンダーは開ける */ }
      if (event) likedEvent = { ...event, likedByMe: true };
      // ♡ の動きが見える分だけ待つ。カード（ItemCard）は保存の通信を待たずに知らせてくるので、ここが待ち時間のすべて
      setLeaving(true);
      // 前は 400ms 待っていて、♡からカレンダーが出るまでが重く感じた（柴野）
      setTimeout(() => { setLeaving(false); writeStep('calview'); navigate('/saved'); }, 220);
    };
    window.addEventListener(LIKED_EVENT, onLiked);
    return () => window.removeEventListener(LIKED_EVENT, onLiked);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // ベルを押して、通知の許可を聞き終えたら「これで通知が届きます」へ（「カレンダーに登録されました」の途中で押しても進む）
  useEffect(() => {
    if (step !== 'calendar' && step !== 'bell') return;
    const onBell = () => {
      // 許可されなかった（または端末で切られている）ときは「届きます」と言わない
      // 行が右へ飛んで戻ってくる（約1.1秒）のを待ってから次へ。途中で進むと、吹き出しが動いている行に合わせて出てしまう
      const wait = new Promise((r) => setTimeout(r, 1100));
      Promise.all([notificationPermission().then((p) => { notifyDenied = p === 'denied' || p === 'prompt'; }).catch(() => {}), wait])
        .finally(() => writeStep('done'));
    };
    window.addEventListener(BELL_EVENT, onBell);
    return () => window.removeEventListener(BELL_EVENT, onBell);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!step) return;
    const onFinish = () => { void finish(); };
    window.addEventListener(FINISH_EVENT, onFinish);
    return () => window.removeEventListener(FINISH_EVENT, onFinish);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = async () => {
    finishing = true;
    try { localStorage.setItem(ONBOARDING_KEY, '1'); } catch { /* ignore */ }
    // 案内を終えた日は、場面ごとのヒントを出さない（続けて出ると、案内がまだ続いているように見える）
    markHintShownToday();
    // 投稿の声かけ（post/PostNudge）も、案内を終えた日は出さない
    markTourDoneToday();
    writeStep(null);
    setAdsSuppressed(false);
    try {
      // トラッキングの許可は案内が終わってから（通知の許可のダイアログは閉じ終わっている）
      await requestTracking();
      // 決済が繋がるまでは買えない案内を出さない方針なので FEATURE_PREMIUM で止めてある
      if (FEATURE_PREMIUM) navigate('/premium?from=tour');
    } finally {
      finishing = false;
      window.dispatchEvent(new Event(TOUR_FINISHED_EVENT));
    }
  };

  // 予定詳細では出さない（上の「戻る」に重なる）。詳細の ♡・ベルでも先へ進む
  if (!step || pathname.startsWith('/item/') || onPremium) return null;
  if (step === 'cards' || step === 'offer') {
    return (
      <Suspense fallback={<div className="fixed inset-0 z-[300] max-w-app mx-auto" style={{ backgroundColor: 'var(--bg-primary)' }} />}>
        {step === 'cards'
          ? <OnboardingCards picked={pickedWorks} events={pickedEvents} onDone={() => { if (current === 'cards') writeStep('offer'); }} />
          : <OnboardingRule picked={pickedWorks} events={pickedEvents} onDone={afterOffer} />}
      </Suspense>
    );
  }
  if (step === 'source') {
    return <SourceQuestion onAnswer={(value) => {
      haptic.select();
      recordAcquisition('answer', value);
      void finish();
    }} />;
  }
  return <TourLayer step={step} leaving={leaving}
    onNext={() => {
      haptic.select();
      if (step === 'calview') writeStep('calendar');
      else if (step === 'calendar') writeStep('bell');
      else if (step === 'done') writeStep('source');
    }} />;
}

// ── 見せ方 ──────────────────────────────────────────────────────
// 評価の高いアプリの案内（コーチマーク）にならう（NN/g "Instructional Overlays and Coach Marks" ほか）:
//  - 押してほしいところだけを明るく残し、ほかは暗い幕で覆う（後ろの見出し・検索欄が透けて見えない）
//  - 1画面に1つだけ・文は短く・絵（アイコン）を添える
//  - 吹き出しはアプリの部品と見た目を変える（暗い地に白い文字）。部品と見間違えて押されないように
//  - 幕は指を止める。明るく残したところだけ押せる
//
//   like     … 上の見出しと下のタブを幕で覆い、予定の一覧だけ明るく残す（スクロールして選んでもらう）
//   oma      … 候補のカードとボタンを抜く（ここだけ触れる）。吹き出しは下に置いて ♡ のボタンを指す
//   calendar … 同じく見出しとタブを覆い、カレンダー（その日に色が付いている）と日のパネルを見せる。「次へ」で進む
//   bell     … その予定の行を抜く（ここだけ触れる）。右へ払うと通知がONになって次へ

// 後ろの見出し・検索欄が透けて読めない濃さにする（薄いと「後ろが見えていてダサい」）
const DIM = 'rgba(0,0,0,0.8)';

type Rect = { top: number; left: number; width: number; height: number };

/** 目印の要素の位置を毎フレーム追う（シートが下から出てくる・スクロールする・画像で高さが変わる） */
function useRect(find: () => Element | null): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const el = find();
      const r = el?.getBoundingClientRect();
      const next = r && r.width > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      const key = next ? `${Math.round(next.top)},${Math.round(next.left)},${Math.round(next.width)},${Math.round(next.height)}` : '';
      if (key !== last) { last = key; setRect(next); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [find]);
  return rect;
}

const findHeader = () => document.querySelector('[data-skin-bar="main"]');
const findNav = () => document.querySelector('[data-bottom-nav] > *');
const findDayHeading = () => document.querySelector('[data-tour="day-heading"]');
const findCalendar = () => document.querySelector('[data-tour="calendar"]');
const findDeck = () => document.querySelector('[data-tour="oma-deck"]');
const findDeckLike = () => document.querySelector('[data-tour="oma-like"]');

function TourLayer({ step, leaving, onNext }: { step: BubbleStep; leaving: boolean; onNext: () => void }) {
  const id = tourEventId();
  const framed = step === 'like' || step === 'calendar' || step === 'done';
  const header = useRect(framed ? findHeader : nothing);
  const nav = useRect(framed ? findNav : nothing);
  // カレンダーに登録されました・これで通知が届きます: 吹き出しを日のパネルの予定のすぐ上に置く（上の見出しの位置だと、見てほしい予定から遠い）
  const findTourCard = useCallback(() => (id ? document.querySelector(`[data-card-id="${CSS.escape(id)}"]`) : null), [id]);
  const findCardBox = useCallback(() => { const el = findTourCard(); return el?.closest('[data-swipe-row]') ?? el; }, [findTourCard]);
  const card = useRect(step === 'calendar' || step === 'done' ? findCardBox : nothing);
  // 日のパネルの見出し（日付）。吹き出しはこれより上に置く（どの日に入ったかを隠さない）
  const dayHeading = useRect(step === 'calendar' || step === 'done' ? findDayHeading : nothing);
  // 右へ払う段階は、払っても動かない外側の箱（SwipeRow）を抜く（行と一緒に枠が動くと、下から出る「通知ON」が暗いままになる）
  const findSwipeBox = useCallback(() => { const el = findTourCard(); return el?.closest('[data-swipe-row]') ?? el; }, [findTourCard]);
  const target = useRect(step === 'bell' ? findSwipeBox : step === 'calview' ? findCalendar : step === 'oma' ? findDeck : nothing);
  const deckLike = useRect(step === 'oma' ? findDeckLike : nothing);

  // カレンダーは、画面が一番上へ戻ってから光らせる（少し待つ）
  const [settled, setSettled] = useState(step !== 'calview');
  useEffect(() => {
    if (step !== 'calview') { setSettled(true); return; }
    setSettled(false);
    const t = setTimeout(() => setSettled(true), 380);
    return () => clearTimeout(t);
  }, [step]);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fade = { opacity: leaving ? 0 : 1, transition: 'opacity 0.3s ease' };

  if (framed) {
    const top = Math.max(header ? header.top + header.height : 0, 0);
    const bottom = nav ? nav.top - 10 : vh;
    // 予定のカードが見えていれば、吹き出しはその上に（矢印でカード、通知の段はベルを指す）
    const nearCard = step !== 'like' && card && card.top > top + 120;
    return (
      <div className="fixed inset-0 z-[250] pointer-events-none" style={fade}>
        {/* 見せるだけの段階（♡した予定・通知がONに）は、真ん中も触れないようにする（予定を押して詳細へ行く・払う、などで案内が崩れる）。
            ♡ の段階はスクロールして選ぶので塞がない（カードは ♡ だけ押せる・index.css） */}
        {step !== 'like' && <div className="absolute inset-x-0 pointer-events-auto" style={{ top, bottom: vh - bottom, touchAction: 'none' }} />}
        {/* 上の幕。見出し・検索欄・作品の並びを覆う。探すの段は、その上に案内を載せる */}
        <div className="absolute inset-x-0 top-0 pointer-events-auto flex flex-col justify-end px-4 pb-3"
          // 高さは見出しの下端まで。吹き出しの方が高ければ伸ばす（上にはみ出して見出しが切れないように）
          style={{ minHeight: `max(${Math.max(top, 0)}px, calc(var(--sat) + ${nearCard ? 0 : 96}px))`, paddingTop: nearCard ? undefined : 'calc(var(--sat) + 8px)', backgroundColor: DIM }}>
          {!nearCard && <Bubble step={step} arrow={step === 'done' ? undefined : 'down'} onNext={step === 'like' ? undefined : onNext} />}
        </div>
        {nearCard && (
          <div className="absolute inset-x-0 px-4" style={{ bottom: vh - Math.min(card.top, dayHeading?.top ?? card.top) + 10 }}>
            <Bubble step={step} arrow="down"
              // 矢印は予定のカードの真ん中へ（ベルの真上を狙うと、パネルの「＋」を指しているように見えた）
              arrowX={card.left + card.width / 2}
              onNext={onNext} />
          </div>
        )}
        {/* 下の幕。タブを覆う（押せない） */}
        <div className="absolute inset-x-0 bottom-0 pointer-events-auto" style={{ top: bottom, backgroundColor: DIM }} />
      </div>
    );
  }

  // bell: その予定の行を抜く（ここだけ触れる）。calview: カレンダーを抜く（押させない。「次へ」で進む）。
  // 見つかるまで（シートが出てくる途中など）は全体を暗くして吹き出しだけ出す
  const pad = 2;
  const hole = settled && target && {
    top: target.top - pad, left: target.left - pad,
    // 候補のカードは、下のボタンの名前が縁にくっつかないように少し広く
    width: target.width + pad * 2, height: target.height + pad * 2 + (step === 'oma' ? 8 : 0),
  };
  const radius = 12;
  // 吹き出しは、抜いたところの上に余裕があれば上、無ければ下
  const above = hole ? hole.top > 190 : true;
  const arrowX = deckLike ? deckLike.left + deckLike.width / 2 : hole ? hole.left + hole.width / 2 : vw / 2;
  // おまかせの画面が出てくるまでは、触れないようにするだけ（真っ暗にして待たせない）
  if (step === 'oma' && !hole) return <div className="fixed inset-0 z-[250]" />;

  return (
    <div className="fixed inset-0 z-[250] pointer-events-none" style={fade}>
      {hole ? (
        <>
          {/* 暗い幕（抜いた穴のまわりを大きな影で塗る。影は指を通すので、下の4枚で止める） */}
          <div className="absolute" style={{ ...hole, borderRadius: radius, boxShadow: `0 0 0 200vmax ${DIM}`, transition: 'all 0.25s ease' }} />
          <div className="absolute inset-x-0 top-0 pointer-events-auto" style={{ height: Math.max(hole.top, 0) }} />
          <div className="absolute inset-x-0 bottom-0 pointer-events-auto" style={{ top: hole.top + hole.height }} />
          <div className="absolute left-0 pointer-events-auto" style={{ top: hole.top, height: hole.height, width: Math.max(hole.left, 0) }} />
          <div className="absolute right-0 pointer-events-auto" style={{ top: hole.top, height: hole.height, left: hole.left + hole.width }} />
          {/* 押させない段階（見せるだけ。「次へ」で進む） */}
          {step === 'calview' && <div className="absolute pointer-events-auto" style={hole} />}
          {/* 右へ払う段階: 行の上に「→」を流して、払う向きを見せる */}
          {step === 'bell' && (
            <div className="absolute overflow-hidden pointer-events-none" style={{ ...hole, borderRadius: radius }}>
              <span className="absolute top-1/2 -mt-5 w-10 h-10 rounded-full flex items-center justify-center text-[20px] font-bold"
                style={{ backgroundColor: 'color-mix(in srgb, var(--label-primary) 70%, transparent)', color: 'var(--bg-primary)', animation: 'tourSwipeHint 1.6s ease-in-out infinite' }}>→</span>
            </div>
          )}
        </>
      ) : (
        <div className="absolute inset-0 pointer-events-auto" style={{ backgroundColor: DIM }} />
      )}
      {settled && <div className="absolute inset-x-0 px-4"
        style={hole
          ? (above ? { bottom: vh - hole.top + 12 } : { top: hole.top + hole.height + 12 })
          : { top: 'calc(var(--sat) + 16px)' }}>
        <Bubble step={step} arrow={hole ? (above ? 'down' : 'up') : undefined} arrowX={arrowX} onNext={step === 'calview' ? onNext : undefined} />
      </div>}
    </div>
  );
}

const nothing = () => null;

/** 案内の最後の1問「FanHiveをどこで知りましたか？」。暗い幕の上に、吹き出しと同じ見た目のカードで出す。
 *  選ぶかスキップを1回押せば終わる（押したら二度押しできないようにする） */
function SourceQuestion({ onAnswer }: { onAnswer: (value: string) => void }) {
  const [done, setDone] = useState(false);
  const pick = (value: string) => {
    if (done) return;
    setDone(true);
    onAnswer(value);
  };
  const { icon: Icon, title } = COPY.source;
  return (
    <div className="fixed inset-0 z-[250] flex items-center px-4" style={{ backgroundColor: DIM }}>
      <div className="w-full max-w-app mx-auto rounded-[16px] px-4 py-4 shadow-float"
        style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'tourBubbleIn 0.35s cubic-bezier(0.32,0.72,0,1) both' }}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: 'var(--accent-color)' }}>
            <Icon size={20} style={{ color: 'var(--accent-on)' }} />
          </div>
          <p className="flex-1 min-w-0 text-[15px] font-bold leading-snug">{title}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3.5">
          {SOURCES.map((s) => (
            <button key={s.value} onClick={() => pick(s.value)} disabled={done}
              className="pressable min-h-[44px] px-2 py-2 rounded-[12px] text-[13px] font-bold leading-snug"
              style={{ backgroundColor: 'color-mix(in srgb, var(--bg-primary) 14%, transparent)', color: 'var(--bg-primary)' }}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex justify-center mt-2">
          <button onClick={() => pick('skipped')} disabled={done}
            className="pressable tap-44 px-4 py-2 text-[13px] font-bold" style={{ opacity: 0.7 }}>
            スキップ
          </button>
        </div>
      </div>
    </div>
  );
}

/** 案内の吹き出し。アプリの部品と見間違えないよう、暗い地に白い文字で出す */
function Bubble({ step, arrow, arrowX, onNext }: { step: BubbleStep; arrow?: 'up' | 'down'; arrowX?: number; onNext?: () => void }) {
  const denied = step === 'done' && notifyDenied;
  const { icon: Icon, title } = denied ? { icon: BellOff, title: '通知はあとからONにできます' } : COPY[step];
  const body = denied ? '端末の設定で通知を許可すると届きます'
    : step === 'done' ? doneBody()
    : step === 'like' && noWorkPicked ? '予定の多い作品を表示しています'
    // 日付未定（下旬・春頃など）の予定は「日付未定」の欄に入る
    : step === 'calendar' && likedEvent && (!likedEvent.date || likedEvent.dateLabel) ? '日付が決まると、その日に並びます'
    : COPY[step].body;
  const ref = useRef<HTMLDivElement>(null);
  // 矢印は目印の真上（真下）に。吹き出しの端からはみ出さないように寄せる
  const [left, setLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || arrowX === undefined) { setLeft(null); return; }
    setLeft(Math.min(Math.max(arrowX - r.left, 24), r.width - 24));
  }, [arrowX]);
  const tip = (dir: 'up' | 'down') => (
    <div className="absolute w-3.5 h-3.5 rotate-45"
      style={{
        backgroundColor: 'var(--label-primary)',
        left: (left ?? 0) - 7,
        visibility: left === null && arrowX !== undefined ? 'hidden' : 'visible',
        ...(dir === 'down' ? { bottom: -6 } : { top: -6 }),
        ...(left === null && arrowX === undefined ? { left: 'calc(50% - 7px)' } : {}),
      }} />
  );
  return (
    <div ref={ref} key={step} className="pointer-events-auto relative rounded-[16px] px-4 py-3.5 shadow-float"
      style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'tourBubbleIn 0.35s cubic-bezier(0.32,0.72,0,1) both' }}>
      {arrow === 'up' && tip('up')}
      <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: 'var(--accent-color)' }}>
        <Icon size={20} style={{ color: 'var(--accent-on)' }} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[15px] font-bold leading-snug">{title}</p>
        {body && <p className="text-[13px] leading-snug mt-0.5" style={{ opacity: 0.75 }}>{body}</p>}
      </div>
      </div>
      {/* 「次へ」は文の下に置く（横に並べると文が細切れに折り返す） */}
      {onNext && (
        <div className="flex justify-end mt-2.5">
          <button onClick={onNext}
            className="pressable px-5 py-2 rounded-full text-[13px] font-bold"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
            次へ
          </button>
        </div>
      )}
      {arrow === 'down' && tip('down')}
    </div>
  );
}
