import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Heart, Bell, BellOff, CalendarCheck, CalendarDays, Megaphone, Search, type LucideIcon } from 'lucide-react';
import { recordAcquisition } from '../lib/acquisition';
import { notificationPermission, upcomingNotices } from '../lib/notifications';
import type { CalendarEvent } from '../types';
import type { Work } from '../lib/api';
import { setAdsSuppressed } from '../lib/adSuppress';
import { requestTracking } from '../lib/att';
import { haptic } from '../lib/haptics';
import { logMoment, logScreen } from '../lib/screenLog';
import { markHintShownToday, markHintsSeen, markTourDoneToday } from '../lib/hintsSeen';
import { todayStr } from '../design/tokens';
import { loadTourCards, resetTourCards } from '../lib/tourCards';
import { usePremium } from '../lib/premium';
import TrayIcon from './nav/TrayIcon';
import TourBubble, { DIM, Spotlight, useRect } from './TourBubble';
import { ONBOARDING_KEY, TOUR_STEP_KEY, TOUR_EVENT_KEY, TOUR_CARDS_KEY, TOUR_EVENT, LIKED_EVENT, BELL_EVENT, FEATURE_PREMIUM } from '../lib/constants';

// オンボーディングの続き: **本物の画面**で、これから使う操作を1回ずつやってもらう（2026-09-29 柴野）。
//   rule     … おまかせの条件を1つ決める（聞くのは「何を」だけ。OnboardingRule.tsx）
//   cards    … 条件に合う今ある予定を、画面いっぱいのカードで ♡・スキップ（OnboardingCards.tsx）
//   home     … ホームの作品カードの「この作品を探す」と虫めがねを1回だけ見せる（種類を絞った人が「選ばなかった物はもう見られない」と
//              思わないように。2027-01-02 柴野）。カードが無ければ飛ばす
//   tray     … 新しい予定が届く所（下の「おまかせ」）を1回だけ指す。プレミアムの人は自動で入るので「カレンダー」
//              （2026-12-29 柴野「唐突だから、これから何するのか・何が便利なのかを、くどくなりすぎない程度にガイドしつつ」。
//               rule と cards の初めにも、後半と同じ吹き出しを1つずつ置く）
//   like     … 探すで気になる予定の ♡ を押す。カードで ♡ が付かなかった人（選んだ作品に予定が無い・作品を選ばず
//              依頼だけ・ぜんぶスキップした・♡ を保存できなかった・予定が読めなかった）だけがここへ回る。
//              「あとで」で抜けた人は回さず、最後の1問へ
//   oma      … 前の作りの段（おまかせの画面のカードに ♡）。今は入らない。途中で閉じていた端末のためだけに残してある
//   calendar … 自動でカレンダーへ移り、いいねした予定がその日に入ったのを見せる
//   （calview … 前の段「予定はここに並びます」。次の calendar と同じ画面で2枚続いていたので、2027-01-02 に1枚にした。名前だけ残す）
//   bell     … そのままベルを押して通知をONにする（ここで初めて通知の許可を聞く）。
//              ONにしても届かない人（bellSkip）には出さず、許可も聞かない
//   （done … 前の段「通知がONになりました」。次へを押すだけだったので、2027-01-02 に無くした。名前だけ残し、許可されなかった時の一言に使う）
//   （2026-12-16 柴野: 投稿・自分だけの予定・アカウントの説明はここから外した。最初に覚えてもらうのは「♡・カレンダー・ベル」だけ。
//    投稿は初めて＋を押したときの案内（post/PostGuide）、ほかは場面ごとのヒント（Hints.tsx・1日1つ）で伝える）
//   source   … 「FanHiveをどこで知りましたか？」の1問（2026-11-13）。1回押せば終わる。ここだけ「スキップ」がある。
//              答えは user_acquisition に残す（lib/acquisition.ts）。良さを感じる前に聞くと離れる人が増えるので最後に置く
// **スキップは無い**。下のタブは押せなくしてある（index.css の body[data-tour-step]）。
// 押してほしいボタン（data-tour="like" / "bell"）は同じ CSS で光らせる。
// 終わったら ONBOARDING_KEY を立て、トラッキングの許可(ATT)を聞く（通知の許可と重ならないよう、そのあと）。
//
// 段階は端末に残す（途中でアプリを閉じても、次の起動で続きから）。

export type TourStep = 'rule' | 'cards' | 'home' | 'tray' | 'oma' | 'like' | 'calview' | 'calendar' | 'bell' | 'done' | 'source';

const STEPS: readonly string[] = ['rule', 'cards', 'home', 'tray', 'oma', 'like', 'calview', 'calendar', 'bell', 'done', 'source'] satisfies TourStep[];

function readStep(): TourStep | null {
  try {
    const v = localStorage.getItem(TOUR_STEP_KEY);
    // 途中の作りで閉じた人（♡ から条件を提案していた段・条件を決めずにカードへ進んでいた段）は、条件から
    if (v === 'offer' || (v === 'cards' && !loadTourCards().rule)) return 'rule';
    if (v === 'calview') return 'calendar';
    if (v === 'done') return 'source';
    if (v && STEPS.includes(v)) return v as TourStep;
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

/** カレンダーで見せる・払ってもらう行。発売が「下旬」の予定は、日付未定の欄にも同じ予定が出るので、締切などの日の行を先に */
export function tourRow(id: string): Element | null {
  const row = `[data-card-id="${CSS.escape(id)}"]`;
  return document.querySelector(`[data-board-day] ${row}`) ?? document.querySelector(row);
}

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
  if (works.length) resetTourCards(works.map((w) => w.id));
  writeStep(works.length ? 'rule' : 'like');
}

/** 締切がこれから（今日を含む）の予定か */
const hasDue = (e: CalendarEvent): boolean => !!e.preorderEnd && e.preorderEnd >= todayStr();

/** カードのあと。♡ した予定があれば、カレンダーで見せる1件を決めてそこへ。events は、この起動で読めている予定 */
function afterCards(events: CalendarEvent[]): void {
  if (current !== 'cards') return;
  const { likes, later, ruleSaved, done } = loadTourCards();
  // もうカードを払った人に、ホームの新着のカードで同じ手本（story/SwipeCards の幕）を出さない
  if (done.length) markHintsSeen('swipe-cards');
  if (!likes.length) { writeStep(later ? 'source' : 'like'); return; }
  // 通知を入れてもらうのは、締切の一番近い予定（急ぐ物に入れてもらう。前は発売日の決まった物を先に選んでいて、あと2日の締切が
  // 吹き出しの下に隠れていた）。締切のある物が無ければ、カレンダーのその日に並ぶ、日付の決まった予定を先に
  const all = likes.map((id) => events.find((e) => e.id === id)).filter((e): e is CalendarEvent => !!e);
  // これから鳴る通知がある予定の中から（今日の朝を過ぎた締切などは、ONにしても届かない）。1つも無ければ全部から
  const ring = all.filter((e) => upcomingNotices(e).length);
  const liked = ring.length ? ring : all;
  const due = liked.filter(hasDue).sort((a, b) => a.preorderEnd!.localeCompare(b.preorderEnd!))[0];
  const show = due ?? liked.find((e) => e.date && !e.dateLabel && e.date >= todayStr()) ?? liked[0];
  likedEvent = show ? { ...show, likedByMe: true } : null;
  try { localStorage.setItem(TOUR_EVENT_KEY, show?.id ?? likes[0]); } catch { /* 無くてもカレンダーは開ける */ }
  // 条件を保存できていないときは「届きます」と言わない。「あとで」の人は、早く終わりたいので飛ばす
  writeStep(ruleSaved && !later ? 'home' : 'calendar');
}

/** 通知をONにしても届かないわけ。届くなら null。開き直して予定の中身がまだ無い時は、届くものとして進める */
async function bellSkip(): Promise<'unsupported' | 'denied' | 'silent' | null> {
  const p = await notificationPermission();
  if (p === 'unsupported' || p === 'denied') return p;
  return likedEvent && likedEvent.id === tourEventId() && !upcomingNotices(likedEvent).length ? 'silent' : null;
}
/** 払う段へ。届かない人は最後の1問へ（嘘の「ONになりました」も、効かない許可の窓も出さない） */
async function toBell(): Promise<void> {
  const from = current;
  const skip = await bellSkip();
  if (current !== from) return;
  if (skip) logMoment(`/tour/bell/skip-${skip}`);
  if (skip) writeStep('source'); else if (from !== 'bell') writeStep('bell');
}

/** おまかせに ♡ できるカードが無い（全部スキップしたときも）。探すで ♡ してもらう */
export function tourToExplore(): void {
  if (current === 'oma') writeStep('like');
}

const OnboardingCards = lazy(() => import('./OnboardingCards'));
const OnboardingRule = lazy(() => import('./OnboardingRule'));
/** ホームに作品カードが出てこないときに、次の段へ進めるまで */
const HOME_WAIT_MS = 1500;
/** おまかせの画面が出てこないときに、探すへ回すまで */
const OMA_WAIT_MS = 10000;

// 段階ごとの吹き出し。本文は短く（長いと読まれない）
// 2026-11-07 柴野「文章が長くてAIくさい」→ 見出しだけで分かるように短く。本文は無くてよいものは無し
type BubbleStep = Exclude<TourStep, 'rule' | 'cards' | 'calview'>;
const COPY: Record<BubbleStep, { icon: LucideIcon; title: string; body?: ReactNode }> = {
  oma: { icon: Heart, title: '気になる予定に ♡', body: 'カレンダーに入ります' },
  like: { icon: Heart, title: '気になる予定に ♡', body: 'カレンダーに入ります' },
  home: { icon: Search, title: '探すのは、ここから', body: <>選ばなかった種類も、ほかの作品も<span className="block">誕生日とイベントも、ここから</span></> },
  tray: { icon: TrayIcon, title: '新しく出たら、ここに届きます' },
  calendar: { icon: CalendarCheck, title: '♡した予定が入りました' },
  bell: { icon: Bell, title: '右へ払って、通知をON' },
  // 許可されなかった時だけ（ONになった事は、払った行の「通知ON」で見ている）
  done: { icon: BellOff, title: '通知はあとからONにできます', body: '端末の設定で通知を許可すると届きます' },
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

// いまベルを押して、通知が許可されなかったか（最後の1問の上に一言。開き直して質問から始まった人には出さない）
let notifyDenied = false;

/** 払う予定で、最初に鳴る日時（2/5（金）9:00）。開き直して予定の中身がまだ無い時は出さない */
function firstRing(): string | undefined {
  const at = likedEvent && likedEvent.id === tourEventId() ? upcomingNotices(likedEvent)[0]?.at : undefined;
  return at && `${at.getMonth() + 1}/${at.getDate()}（${'日月火水木金土'[at.getDay()]}）${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
}

export default function OnboardingTour() {
  const step = useTourStep();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [leaving, setLeaving] = useState(false);
  // 条件の「ほかの作品も」から、プレミアムの案内を見ている間（戻ると続きから）
  const onPremium = step === 'rule' && pathname.startsWith('/premium');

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
    const want = step === 'rule' || step === 'cards' || step === 'home' || step === 'tray' ? '/' : step === 'oma' ? '/auto-add' : step === 'like' ? '/explore' : '/saved';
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
      setTimeout(() => { setLeaving(false); writeStep('calendar'); navigate('/saved'); }, 220);
    };
    window.addEventListener(LIKED_EVENT, onLiked);
    return () => window.removeEventListener(LIKED_EVENT, onLiked);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // 払う段で閉じていた人が、開き直すまでに端末で切っていることもある
  useEffect(() => { if (step === 'bell') void toBell(); }, [step]);

  // ベルを押して、通知の許可を聞き終えたら、最後の1問へ（許可されなかった時だけ、その上に一言。「カレンダーに登録されました」の途中で押しても進む）
  useEffect(() => {
    if (step !== 'calendar' && step !== 'bell') return;
    // 払う前の許可。ここで端末の窓が出た人と、もう許していた人を分けて数える
    const before = notificationPermission().catch(() => 'unsupported' as const);
    const onBell = () => {
      void before.then(async (b) => logMoment(`/tour/notify/${b === 'prompt' ? 'ask/' : ''}${await notificationPermission()}`)).catch(() => {});
      // 行が右へ飛んで戻ってくる（約1.1秒）のを待ってから次へ。途中で進むと、吹き出しが動いている行に合わせて出てしまう
      const wait = new Promise((r) => setTimeout(r, 1100));
      Promise.all([notificationPermission().then((p) => { notifyDenied = p === 'denied' || p === 'prompt'; }).catch(() => {}), wait])
        .finally(() => writeStep('source'));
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
    // 案内で送った分を戻す（カレンダーは、消える時の位置を覚えていて、上の切れた所から始まっていた）
    window.scrollTo(0, 0);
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
  if (!step || step === 'calview' || step === 'done' || pathname.startsWith('/item/') || onPremium) return null;
  if (step === 'rule' || step === 'cards') {
    return (
      <Suspense fallback={<div className="fixed inset-0 z-[300] max-w-app mx-auto" style={{ backgroundColor: 'var(--bg-primary)' }} />}>
        {step === 'rule'
          ? <OnboardingRule picked={pickedWorks} events={pickedEvents} onDone={() => { if (current === 'rule') writeStep('cards'); }} />
          : <OnboardingCards picked={pickedWorks} events={pickedEvents} onDone={afterCards} />}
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
      if (step === 'home') writeStep('tray');
      else if (step === 'tray') writeStep('calendar');
      else if (step === 'calendar') void toBell();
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
//   home     … 作品カードの「この作品を探す」と、右上の虫めがねを抜く（押させない）。「次へ」で進む
//   tray     … 下のタブの1つを抜く（押させない）。「次へ」で進む
//   calendar … 同じく見出しとタブを覆い、カレンダー（その日に色が付いている）と日のパネルを見せる。「次へ」で進む
//   bell     … その予定の行を抜く（ここだけ触れる）。右へ払うと通知がONになって次へ

const findHeader = () => document.querySelector('[data-skin-bar="main"]');
const findNav = () => document.querySelector('[data-bottom-nav] > *');
const findDayHeading = () => document.querySelector('[data-tour="day-heading"]');
const findWorkSearch = () => document.querySelector('[data-tour="work-search"]');
const findHomeSearch = () => document.querySelector('[data-hint="home-search"]');
const findTray = () => document.querySelector('[data-bottom-nav] [aria-label="おまかせ"]');
const findCalendarTab = () => document.querySelector('[data-bottom-nav] [data-nav-cal]');
const findDeck = () => document.querySelector('[data-tour="oma-deck"]');
const findDeckLike = () => document.querySelector('[data-tour="oma-like"]');

function TourLayer({ step, leaving, onNext }: { step: Exclude<BubbleStep, 'done' | 'source'>; leaving: boolean; onNext: () => void }) {
  const id = tourEventId();
  const premium = usePremium();
  const framed = step === 'like' || step === 'calendar';
  const header = useRect(framed ? findHeader : nothing);
  const nav = useRect(framed ? findNav : nothing);
  // カレンダーに登録されました: 吹き出しを日のパネルの予定のすぐ上に置く（上の見出しの位置だと、見てほしい予定から遠い）
  const findTourCard = useCallback(() => (id ? tourRow(id) : null), [id]);
  const findCardBox = useCallback(() => { const el = findTourCard(); return el?.closest('[data-swipe-row]') ?? el; }, [findTourCard]);
  const card = useRect(step === 'calendar' ? findCardBox : nothing);
  // 日のパネルの見出し（日付）。吹き出しはこれより上に置く（どの日に入ったかを隠さない）
  const dayHeading = useRect(step === 'calendar' ? findDayHeading : nothing);
  // 右へ払う段階は、払っても動かない外側の箱（SwipeRow）を抜く（行と一緒に枠が動くと、下から出る「通知ON」が暗いままになる）
  const findSwipeBox = useCallback(() => { const el = findTourCard(); return el?.closest('[data-swipe-row]') ?? el; }, [findTourCard]);
  const target = useRect(step === 'bell' ? findSwipeBox : step === 'home' ? findWorkSearch : step === 'tray' ? (premium ? findCalendarTab : findTray) : step === 'oma' ? findDeck : nothing);
  const homeSearch = useRect(step === 'home' ? findHomeSearch : nothing);
  const deckLike = useRect(step === 'oma' ? findDeckLike : nothing);

  // 作品カードが無い・読めていない時は、指す物が無いので次の段へ
  const noCard = step === 'home' && !target;
  useEffect(() => {
    if (!noCard) return;
    const t = setTimeout(() => { logMoment('/tour/home/skip'); writeStep('tray'); }, HOME_WAIT_MS);
    return () => clearTimeout(t);
  }, [noCard]);

  // フォローを読み終えて作品カードが増えると、カードの並びが右へ送られたままになり、指すカードが画面の外へ出る。先頭へ戻す
  const targetX = step === 'home' && target ? Math.round(target.left) : null;
  useEffect(() => {
    if (targetX === null) return;
    const row = findWorkSearch()?.closest('.snap-x');
    if (row) row.scrollLeft = 0;
  }, [targetX]);

  // 予定を見せる・払う段の間は、縦に動かさない（動かすと、払う行が見出しの裏へ入る）。画面の側から送る分は止まらない
  const still = step === 'home' || step === 'calendar' || step === 'bell';
  useEffect(() => {
    if (!still) return;
    const stop = (e: Event) => { if (e.cancelable) e.preventDefault(); };
    window.addEventListener('touchmove', stop, { passive: false });
    window.addEventListener('wheel', stop, { passive: false });
    return () => { window.removeEventListener('touchmove', stop); window.removeEventListener('wheel', stop); };
  }, [still]);

  // 入った予定の行が見つかって、真ん中へ送り終わる（Saved が約0.4秒で送る）まで、吹き出しを出さない（出してから動くと読めない）。長くても0.8秒
  const [stopped, setStopped] = useState(false);
  const settled = step !== 'calendar' || stopped;
  const cardTop = card ? Math.round(card.top) : null;
  useEffect(() => {
    if (step !== 'calendar' || cardTop === null) return;
    const t = setTimeout(() => setStopped(true), 360);
    return () => clearTimeout(t);
  }, [step, cardTop]);
  useEffect(() => {
    if (step !== 'calendar') return;
    const t = setTimeout(() => setStopped(true), 800);
    return () => clearTimeout(t);
  }, [step]);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fade = { opacity: leaving ? 0 : 1, transition: 'opacity 0.3s ease' };

  if (framed) {
    const top = Math.max(header ? header.top + header.height : 0, 0);
    const bottom = nav ? nav.top - 10 : vh;
    // 予定のカードが見えていれば、吹き出しはその上に（矢印でカードを指す）
    const nearCard = step !== 'like' && card && card.top > top + 120;
    return (
      <div className="fixed inset-0 z-[250] pointer-events-none" style={fade}>
        {/* 見せるだけの段階（♡した予定）は、真ん中も触れないようにする（予定を押して詳細へ行く・払う、などで案内が崩れる）。
            ♡ の段階はスクロールして選ぶので塞がない（カードは ♡ だけ押せる・index.css） */}
        {step !== 'like' && <div className="absolute inset-x-0 pointer-events-auto" style={{ top, bottom: vh - bottom, touchAction: 'none' }} />}
        {/* 上の幕。見出し・検索欄・作品の並びを覆う。探すの段は、その上に案内を載せる */}
        <div className="absolute inset-x-0 top-0 pointer-events-auto flex flex-col justify-end px-4 pb-3"
          // 高さは見出しの下端まで。吹き出しの方が高ければ伸ばす（上にはみ出して見出しが切れないように）
          style={{ minHeight: `max(${Math.max(top, 0)}px, calc(var(--sat) + ${nearCard || !settled ? 0 : 96}px))`, paddingTop: nearCard || !settled ? undefined : 'calc(var(--sat) + 8px)', backgroundColor: DIM }}>
          {!nearCard && settled && <Bubble step={step} arrow="down" onNext={step === 'like' ? undefined : onNext} />}
        </div>
        {nearCard && settled && (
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

  // bell: その予定の行を抜く（ここだけ触れる）。tray: 下のタブを抜く（押させない。「次へ」で進む）。
  // 見つかるまで（シートが出てくる途中など）は全体を暗くして吹き出しだけ出す
  const pad = 2;
  const hole = target && {
    top: target.top - pad, left: target.left - pad,
    // 候補のカードは、下のボタンの名前が縁にくっつかないように少し広く
    width: target.width + pad * 2, height: target.height + pad * 2 + (step === 'oma' ? 8 : 0),
  };
  const also = homeSearch && {
    top: homeSearch.top - pad, left: homeSearch.left - pad, width: homeSearch.width + pad * 2, height: homeSearch.height + pad * 2,
  };
  const radius = 12;
  // 吹き出しは、抜いたところの上に余裕があれば上、無ければ下
  const above = hole ? hole.top > 190 : true;
  const arrowX = deckLike ? deckLike.left + deckLike.width / 2 : hole ? hole.left + hole.width / 2 : vw / 2;
  // おまかせの画面・作品カードが出てくるまでは、触れないようにするだけ（真っ暗にして待たせない）
  if ((step === 'oma' || step === 'home') && !hole) return <div className="fixed inset-0 z-[250]" />;

  return (
    <div className="fixed inset-0 z-[250] pointer-events-none" style={fade}>
      {hole ? (
        <>
          {/* 見せるだけの段階は押させない。「次へ」で進む */}
          <Spotlight hole={hole} radius={radius} block={step === 'home' || step === 'tray'} also={also} />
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
      <div className="absolute inset-x-0 px-4"
        style={hole
          ? (above ? { bottom: vh - hole.top + 12 } : { top: hole.top + hole.height + 12 })
          : { top: 'calc(var(--sat) + 16px)' }}>
        <Bubble step={step} arrow={hole ? (above ? 'down' : 'up') : undefined} arrowX={arrowX} onNext={step === 'home' || step === 'tray' ? onNext : undefined} />
      </div>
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
    <div className="fixed inset-0 z-[250] flex flex-col justify-center gap-3 px-4" style={{ backgroundColor: DIM }}>
      {notifyDenied && <div className="w-full max-w-app mx-auto"><Bubble step="done" /></div>}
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
  // プレミアムの人は自動で入るので、カレンダーのタブを指している
  const premium = usePremium();
  const { icon: Icon, title } = step === 'tray' && premium ? { ...COPY.tray, icon: CalendarDays } : COPY[step];
  const body = step === 'bell' ? firstRing()
    : step === 'like' && noWorkPicked ? '予定の多い作品を表示しています'
    // 日付未定（下旬・春頃など）の予定は「日付未定」の欄に入る
    : step === 'calendar' && likedEvent && !hasDue(likedEvent) && (!likedEvent.date || likedEvent.dateLabel) ? '日付が決まると、その日に並びます'
    : COPY[step].body;
  return <TourBubble key={step} icon={Icon} title={title} body={body} arrow={arrow} arrowX={arrowX} onNext={onNext} />;
}
