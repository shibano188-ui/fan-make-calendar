import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { Crown, X } from 'lucide-react';
import { useTourStep } from './OnboardingTour';
import { newsPending, newsShownThisLaunch } from './AppNews';
import { postNudgeDue } from '../lib/postNudge';
import { haptic } from '../lib/haptics';
import { ONBOARDING_KEY, LIKED_EVENT, NOTIFY_CHANGE_EVENT, BELL_EVENT } from '../lib/constants';
import { usePremium, PREMIUM_FEATURES } from '../lib/premium';
import { loadHintsSeen, markHintsSeen, hintShownToday, markHintShownToday, tourDoneToday, usedBeforeOmakase, daysSinceOmakase } from '../lib/hintsSeen';
import { loadMoments, noteAppDay, noteExploreDeep, recent, type Moments } from '../lib/moments';
import { todayStr } from '../design/tokens';
import { hasAutoAddRules, noAutoAddRules } from '../lib/autoAdd';
import { hasOshiCards } from '../lib/nextOne';
import { widgetSupported } from '../lib/widget';
import { IS_AUTOMATED, logMoment } from '../lib/screenLog';
import { shouldAskSurvey, surveyShownThisLaunch } from '../lib/survey';
import { useAuth } from '../contexts/AuthContext';
import { accountState } from '../lib/account';
import { leftFirstScreen } from '../lib/firstScreen';
import { peekSaved } from '../lib/savedStore';
import type { CalendarEvent } from '../types';

// 場面ごとのヒント（2026-11-07 柴野）。最初の案内（OnboardingTour）は「♡・カレンダー・ベル」だけにして、ほかはここで1回ずつ。
//   ・**1日に1つだけ**（2026-12-16 柴野「連続でヒントが出るならそれはオンボーディングと同じ」）。最初の案内を終えた日も出さない
//   ・2026-12-17 柴野: 場所に来たら出すのではなく、**その機能が要る・無料だと不便だと感じる瞬間**に出す。
//     その瞬間は lib/moments.ts が数える（♡ の数・使った日数・探すでどこまで見たか・検索の回数・同じ作品×種類の ♡ など）
//     - 無料で使える機能: きっかけが来たらその場で。来なくても、使い始めて数日のうちに順に必ず1回は目に入るよう、
//       使った日数（day）でも出す（気づかれないまま終わらないように）
//     - プレミアムの機能: 無料の人にだけ、不便を感じたきっかけのときだけ。押すとプレミアムの案内へ。3日に1つまで
//     - 出す順: きっかけの来た無料 → きっかけの来たプレミアム → 日数で来た無料
//   ・案内の途中・シート・投稿の声かけ（PostNudge）が出ているときは出さない
//   ・指している部品やそのまわり（32px）・吹き出しに触れたら、「OK」を押さなくても閉じる（教えた操作をそのまま
//     やってもらえばよい。触れた操作はそのまま部品に届く）
//   ・見たものは端末に覚える（lib/hintsSeen.ts）。今使っている人にも出す
//   ・2027-01-02 閉じなくても、2.5秒見えたら「見た」にして1回で終える。前は OK を押すまで見た事にならず、
//     押さない人には画面を移るたびに同じ帯が出ていた。下に浮く物は、画面を送ったら引っ込む
//   ・2026-12-28 触ってほしい2つ（おまかせ・推しカード）を先に出す（メンバーのメモ「1つ、2つに絞って確実に使わせる」）。
//     ほかの無料のヒントは、きっかけが来ても使い始めて REST_FROM 日目からにし、日数（day）も後ろへずらした
//   ・2026-12-29 初めの1週間の順を決め直した。アプリはカレンダーから開くので、カレンダーに出せる物が毎日その日の1つを使い、
//     ホームや予定の詳細でしか出せない物（探す・日めくり・誕生日）が何日も出なかった
//     - 2〜3日目 … おまかせに条件を作る（無い人）・推しカード。前から使っている人は、2日目だけ「探すのは、ここから」に空けておく
//     - 4〜6日目 … カレンダーでは出さずに、場所の決まった物を待つ（HOLD_UNTIL）。投稿の声かけ（PostNudge）もここから。その日の1つに数える
//     - 7日目から … ほかの物を順に
//   ・2026-12-29（2）柴野「何回も開いてくれるかは分からないので、最初にすぐ表示した方がいい」。先に出す物（first）は日を待たず、
//     1日1つにも数えない。**その画面に来たら出す。1つの画面にいる間は1つまで**（更新の知らせ・アンケートが出た画面では出さない）。
//     最初の案内を終えた日だけは、カレンダー・ホームに浮かせる物（HOME_FLOAT）を次の日に回す。場所の決まった物は、その日でも出す。
//     ほかの物（first でない物）は、前のまま1日1つ・REST_FROM 日目から
//   ・2026-12-17 外した: 探すの「右へ払うと追加、左へ払うと非表示」（ホームの新着のカードで同じ操作を覚えるので）

type Hint = {
  id: string;
  /** その画面のパス。'/' で終わるものは前方一致（'/item/' は予定の詳細すべて）、それ以外は一致 */
  path: string | string[];
  /** 指す部品。省くと、下のタブの上に浮かせて出す。指定して見えていないときは出さない */
  find?: () => Element | null;
  text: (m: Moments) => string;
  /** きっかけ。無料の機能は、無くても day 日目からは出す */
  when?: (m: Moments) => boolean;
  /** 無料の機能: 使い始めて何日目から（きっかけが無くても）出すか */
  day?: number;
  /** プレミアムの機能（/premium?from= に渡す名前）。無料の人にだけ、きっかけのときだけ出す */
  premium?: string;
  /** プレミアムの案内のボタンの名前 */
  action?: string;
  /** 無料の機能で、その画面へ送るボタンを付けるときの行き先（名前は action）。今の画面のパスから決めるものは関数 */
  go?: string | ((pathname: string) => string);
  /** 同じことを教えるヒント。これを出したら、そちらも見たことにする（2回言わない） */
  also?: string[];
  /** メールを登録済みの人には出さない */
  guestOnly?: boolean;
  /** 先に出すヒント（おまかせ・推しカード・日めくりと、場所が替わった探す）。REST_FROM を待たない */
  first?: boolean;
  /** プレミアムの人にだけ出す（使えるのに気づかれていない機能。2026-12-16） */
  memberOnly?: boolean;
  /** 無料の人にだけ出す */
  freeOnly?: boolean;
};

/** 画面に実際に見えている（真ん中がほかの物に隠れていない・下のナビより上にある）最初の要素 */
const visible = (sel: string) => () => {
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.top < 0 || r.bottom > window.innerHeight - 100) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 24));
    if (hit && el.contains(hit)) return el;
  }
  return null;
};

const maxOf = (r: Record<string, number>) => Math.max(0, ...Object.values(r));
const thisMonth = () => todayStr().slice(0, 7);
// ♡ した予定のある画面（きっかけのすぐあとに、その場で出す）
const LIKE_PLACES = ['/', '/auto-add', '/explore', '/item/', '/saved'];

/** 先に出す物（first）以外のヒントを、使い始めて（前からの人は、おまかせの版にして）何日目から出すか */
const REST_FROM = 4;
/** カレンダーでほかのヒントを出すのは、場所の決まった物（探す・日めくり・誕生日）を見てから。見ないままでもこの日からは出す */
const HOLD_UNTIL = 7;
const PLACED = ['home-search', 'item-himekuri', 'ex-birthday'];
/** カレンダー・ホームに浮かせて、ほかの画面へ送る物。最初の案内を終えた日には出さない */
const HOME_FLOAT = ['oma-go', 'm-autoadd', 'card-go'];
/** 何日目か。前から使っている人は、使った日数ではなく、おまかせの版にしてから数える */
const age = (m: Moments): number => (usedBeforeOmakase() ? daysSinceOmakase() + 1 : m.days);

// 無料で使えるのに気づかれていない機能（上から順に。きっかけの来た物 → day の来た物、を1日に1つずつ）
const FREE: Hint[] = [
  // 作った推しカードを見ている、その場で続けて言う
  { id: 'my-card-share', path: '/mypage', find: visible('[data-hint="my-card-share"]'), first: true, when: hasOshiCards, text: () => '推しカードを X で共有' },
  // 探すが下のバーから無くなった人へ。場所が替わった話なので、いちばん先
  { id: 'home-search', path: '/', find: visible('[data-hint="home-search"]'), first: true, when: usedBeforeOmakase, text: () => '探すのは、ここから' },
  { id: 'oma-add', path: '/auto-add', find: visible('[data-hint="oma-add"]'), first: true, also: ['oma-go', 'm-autoadd'], when: () => !hasAutoAddRules(), text: () => '作品と種類を選ぶだけ' },
  // おまかせの画面を開かない人にも届くように、条件が無い人へカレンダー・ホームで言う（2026-12-29）。
  // カレンダーの「はじめる」の行（AutoAddNudge）が見えているときは、そちらに任せる
  { id: 'm-autoadd', path: ['/', '/saved', '/explore'], memberOnly: true, go: '/auto-add', action: '選ぶ', first: true, also: ['oma-add'],
    when: () => noAutoAddRules() && !visible('[data-autoadd-nudge]')(), text: () => '新しい予定を、自動でカレンダーに入れられます' },
  { id: 'oma-go', path: ['/', '/saved'], freeOnly: true, go: '/auto-add', action: '選ぶ', first: true, also: ['oma-add'],
    when: () => noAutoAddRules() && !visible('[data-autoadd-nudge]')(), text: () => '作品と種類を選ぶと、新しい予定が届く' },
  { id: 'card-go', path: ['/', '/saved'], go: '/card', action: 'つくる', first: true,
    when: (m) => m.days >= 2 && !hasOshiCards(), text: () => '推しカードをつくれます' },
  { id: 'my-card', path: '/mypage', find: visible('[data-hint="my-card-edit"]'), first: true,
    when: () => hasOshiCards() && loadHintsSeen().has('my-card-share'), text: () => 'デザインや色を変えられます' },
  // 目印は、発売・締切の前の予定を ♡ しているときにだけ付く
  { id: 'item-himekuri', path: '/item/', find: visible('[data-hint="item-himekuri"]'), first: true, also: ['himekuri-go'], when: () => true, text: () => '日めくりカレンダーにして X で共有' },
  // 絵が大きい予定では、共有のボタンが画面の下に隠れている。開いただけで伝わるように、そのときは下に浮かせて出す（2026-12-29）
  { id: 'himekuri-go', path: '/item/', first: true, also: ['item-himekuri'], action: 'つくる', go: (p) => p.replace('/item/', '/himekuri/'),
    when: () => !loadHintsSeen().has('item-himekuri') && !!document.querySelector('[data-hint="item-himekuri"]'), text: () => '日めくりカレンダーをつくれます' },
  { id: 'cal-personal', path: '/saved', find: () => visible('[data-tour="personal"]')() ?? visible('button[aria-label="その他"]')(), day: 5, text: () => '自分だけの予定も入れられます' },
  { id: 'cal-custom', path: '/saved', find: visible('button[aria-label="その他"]'), day: 6, text: () => 'テーマや作品の色を変えられます' },
  // 予定の詳細の右下「＋α」（日付・リンク・在庫・詳細を、だれでも足したり直したりできる）。丸いボタンだけで言葉が無く、
  // 最初の案内にも出てこないので、気づかれていなかった（2026-12-17 柴野）。画面の一番下にあるので visible() は使わない。
  // 「共有」などに重なって引っこんでいる間は、指す物が無いので出さない
  { id: 'item-alpha', path: '/item/', find: () => { const el = document.querySelector('button[aria-label="情報を追加・修正"]'); return el && getComputedStyle(el).visibility !== 'hidden' ? el : null; }, day: 5,
    text: () => '日付やリンクが違っていたら、ここから直せます' },
  // 前は探すの「誕生日」を指していた。ホームに誕生日のパネルができたので、そちらへ（id はそのまま。前に見た人には出さない）
  { id: 'ex-birthday', path: '/', find: visible('[data-hint="home-birthday"]'), when: () => true, text: () => '推しの誕生日はここに' },
  { id: 'cal-matome', path: '/saved', find: visible('[data-hint="cal-matome"]'), day: 8,
    when: (m) => (m.byMonth[thisMonth()] ?? 0) >= 3, text: () => 'その月の予定を1枚の画像にできます' },
  { id: 'widget', path: ['/', '/saved'], go: '/widgets', action: '見る', when: (m) => widgetSupported() && m.likes >= 3, text: () => 'ホーム画面に締切を置けます' },
  // カレンダー連携の行はプレミアムの人にだけある（無料の人には下の p-sync）
  { id: 'my-sync', path: '/mypage', find: visible('[data-hint="my-sync"]'), day: 9,
    when: (m) => m.likes >= 5, text: () => 'いつものカレンダーに予定を入れられます' },
  // マイページにしか無い2つは、マイページを開かない人には届かなかった（2026-12-17）。きっかけの場所でも1回言う
  { id: 'my-notify-now', path: LIKE_PLACES, when: (m) => recent(m, 'bellOn', 7), go: '/notifications', action: '変える', also: ['my-notify'],
    text: () => '何日前に知らせるか' },
  { id: 'my-account-now', path: '/', when: (m) => m.likes >= 10, go: '/mypage', action: '登録する', also: ['my-account'], guestOnly: true,
    text: () => 'メールを登録すると、機種変更しても引き継げます' },
  { id: 'my-notify', path: '/mypage', find: visible('[data-hint="my-notify"]'), day: 10, also: ['my-notify-now'],
    when: (m) => !!m.flags.bellOn, text: () => '何日前に知らせるか、ここで変えられます' },
  { id: 'my-account', path: '/mypage', find: visible('[data-tour="account"]'), day: 11, also: ['my-account-now'],
    when: (m) => m.likes >= 10, text: () => 'メールを登録すると、機種変更しても引き継げます' },
];

// プレミアムの機能。無料だと不便を感じる瞬間に
const PREMIUM: Hint[] = [
  { id: 'p-filters', premium: 'filters', path: '/explore', find: visible('button[aria-label="絞り込み"]'),
    when: (m) => !!m.flags.exploreDeep || m.searches.length >= 2, text: () => '受付中・カテゴリ・地域で絞り込み' },
  // おまかせの画面には、候補を見終えると同じことを言う箱（AutoAddDemo）が出るので出さない
  { id: 'p-autoadd', premium: 'autoAdd', path: LIKE_PLACES.filter((p) => p !== '/auto-add'),
    // おまかせ登録（PR #130）が入るまでは出さない（機能が無いのにすすめない）
    when: (m) => 'autoAdd' in PREMIUM_FEATURES && recent(m, 'sameKind'), text: () => '同じ種類の新しい予定を、自動でカレンダーに' },
  { id: 'p-instant', premium: 'instantAlerts', path: LIKE_PLACES,
    when: (m) => recent(m, 'preorderSoon'), text: () => '受付開始の瞬間に通知' },
  // 売り切れの詳細には同じ案内の行が出ているので、詳細では重ねない
  { id: 'p-restock', premium: 'priceAlerts', path: ['/', '/auto-add', '/explore', '/saved'],
    when: (m) => recent(m, 'soldout'), text: () => '再入荷したら通知' },
  // 新着が9時まで待つことは、ホームの上に「あと◯件は、明日9時に表示されます」がいつも出ているので、ヒントでは言わない
  { id: 'p-sync', premium: 'calendarAutoSync', path: '/saved',
    when: (m) => m.likes >= 5, text: () => '♡ した予定を、いつものカレンダーにも自動で' },
  { id: 'p-style', premium: 'eventStyle', path: '/saved',
    when: (m) => maxOf(m.byMonth) >= 10, text: () => '予定ごとに色とアイコンを付ける' },
  { id: 'p-visit', premium: 'visits', path: '/saved',
    when: (m) => recent(m, 'span', 7), text: () => '行く日だけカレンダーに' },
];

const PREMIUM_GAP = 3 * 86400000;
const PREMIUM_AT_KEY = 'fan_hint_premium_at';
const premiumRested = () => {
  try { return Date.now() - Number(localStorage.getItem(PREMIUM_AT_KEY) ?? 0) >= PREMIUM_GAP; } catch { return false; }
};
const markPremiumShown = () => { try { localStorage.setItem(PREMIUM_AT_KEY, String(Date.now())); } catch { /* 出さない側に倒れる */ } };

/** 探すで、何件分下まで見たか（画面の上へ抜けた予定の数）。40件を超えたら「絞り込み」のきっかけ */
function useExploreDepth(on: boolean) {
  useEffect(() => {
    // もうきっかけが付いていたら数えない（探すを開き直すたびに測り直さない）
    if (!on || loadMoments().flags.exploreDeep) return;
    let done = false, last = 0;
    const check = () => {
      // 全部の予定の位置を測るので、0.2秒に1回まで
      if (done || Date.now() - last < 200) return;
      last = Date.now();
      let n = 0;
      for (const el of document.querySelectorAll('[data-event-id]')) if (el.getBoundingClientRect().bottom < 0) n++;
      if (n >= 40) { done = true; noteExploreDeep(); }
    };
    const onScroll = () => requestAnimationFrame(check);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, [on]);
}

/** 今日が締切か受付開始の予定があるか。見方はカレンダーの行（board/boardModel の momentsOf の 〆・受）と同じ
 *  （あちらは起動で読む束に入れたくないので、ここに小さく持つ） */
function dueToday(events: CalendarEvent[], today: string): boolean {
  return events.some((e) => {
    // 自分の予定は、当日と同じ日の締切・受付を分けて出さない
    if (e.personal) return e.date !== today && (e.preorderStart === today || e.preorderEnd === today);
    const pre = (e.schedules ?? []).filter((s) => s.kind === 'preorder');
    return pre.length ? pre.some((s) => s.start === today || s.end === today) : e.preorderStart === today || e.preorderEnd === today;
  });
}

type Shown = { h: Hint; el: Element | null };
/** 読めるだけ出ていた＝見た事にする。その前に画面を移った・送った時も、目に入るだけ（GLANCE_MS）出ていたら同じ */
const SEEN_AFTER_MS = 2500;
const GLANCE_MS = 600;
const TICK_MS = 200;
const SCROLL_OFF = 24;
/** 保存・投稿する画面 */
const SAVED_FROM = ['/post', '/personal/', '/birthday'];

export default function HintLayer() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const tour = useTourStep();
  const premiumUser = usePremium();
  const { user } = useAuth();
  const guest = accountState(user) !== 'email';
  const [hint, setHint] = useState<Shown | null>(null);
  useEffect(() => { noteAppDay(); }, []);
  // この画面でもう1つ出したか（知らせ・アンケートが出た時も）。画面を移ったら数え直す
  const here = useRef(false);
  // 出ているヒントが、前に出ていた時間（アプリを裏にした間は数えない）と、見た事にしたか
  const hintRef = useRef(hint);
  hintRef.current = hint;
  const shownMs = useRef(0);
  const marked = useRef(false);
  const markSeen = () => {
    const h = hintRef.current?.h;
    if (!h || marked.current) return;
    marked.current = true;
    if (!h.first) markHintShownToday();
    if (h.premium) markPremiumShown();
    markHintsSeen(h.id, ...(h.also ?? []));
  };
  /** 消す。目に入るだけの間は出ていたら、見た事にする（同じ物を画面ごとにくり返さない） */
  const retire = () => { if (shownMs.current >= GLANCE_MS) markSeen(); setHint(null); };
  // 保存・投稿してすぐの画面では出さない（入れた物を見ている所にかぶせない）
  const prevPath = useRef(pathname);
  useEffect(() => {
    retire();
    here.current = prevPath.current !== pathname && SAVED_FROM.some((p) => prevPath.current.startsWith(p));
    prevPath.current = pathname;
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // 出ている間にカード・シート・「その他」が開いたら引っ込める（見たことにはしない。上に重なったまま残っていた）。
  // 下に浮く物は、同じ所に出るトーストにもゆずる。読めるだけ出ていたら、閉じなくても見た事にする（帯は出たまま）
  useEffect(() => {
    shownMs.current = 0;
    marked.current = false;
    if (!hint) return;
    const over = `[role="dialog"], [role="menu"]${hint.el ? '' : ', [data-toast]'}`;
    const t = setInterval(() => {
      if (document.querySelector(over)) { setHint(null); return; }
      if (document.visibilityState === 'visible') shownMs.current += TICK_MS;
      if (shownMs.current >= SEEN_AFTER_MS) markSeen();
    }, TICK_MS);
    return () => clearInterval(t);
  }, [hint]);
  // 下に浮く物は、画面を送り始めたら引っ込める（読んでいる行に重なったままにしない）
  useEffect(() => {
    if (!hint || hint.el) return;
    const y = window.scrollY;
    const on = () => { if (Math.abs(window.scrollY - y) > SCROLL_OFF) retire(); };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [hint]);
  // ♡・通知を押したら引っ込める（次にやる事へ進んでいる）
  useEffect(() => {
    if (!hint) return;
    const acts = [LIKED_EVENT, NOTIFY_CHANGE_EVENT, BELL_EVENT];
    acts.forEach((a) => window.addEventListener(a, retire));
    return () => acts.forEach((a) => window.removeEventListener(a, retire));
  }, [hint]);
  useExploreDepth(pathname === '/explore' && !premiumUser);

  // 出せるヒントを探す（画面に部品が見えるまで・きっかけが来るまで待つ）。この画面でもう出していたら探さない
  useEffect(() => {
    if (tour || hint || here.current) return;
    let onboarded = false;
    try { onboarded = localStorage.getItem(ONBOARDING_KEY) === '1'; } catch { /* 出さない */ }
    if (!onboarded) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      // 起動して最初のカレンダーで、今日に締切か受付開始がある日は出さない（下に浮く帯が、その行に重なる）。ほかの画面では、その日のうちに出る
      if (!leftFirstScreen() && pathname === '/saved' && user && dueToday(peekSaved(user.id) ?? [], todayStr())) { here.current = true; return; }
      // シート・ダイアログ・検索の候補・案内・投稿の声かけが出ている間は待つ
      // （起動画面が覆っている間も。部品が隠れて見えず、あとの順のヒントが先に今日の1つを使ってしまう）
      // アンケートが開く前にも出さない（一瞬だけ見えて隠れる）。下のバーの画面で開いた時だけ出るので、ほかの画面では待たない
      // 更新の知らせを出した起動では、アンケートは出ない（SurveySheet）ので、ヒントも止めない
      const survey = !!user && !IS_AUTOMATED && !newsShownThisLaunch() && !!document.querySelector('[data-bottom-nav]') && !surveyShownThisLaunch() && shouldAskSurvey(user.created_at);
      // 知らせ・アンケート・新着を見終えた所の「つぎの1つ」・「〜しました」の一言が出た画面では、閉じた後も続けて出さない
      if (survey || document.querySelector('[data-toast], [data-next-one], [role="dialog"][aria-label="新しくなったところ"], [role="dialog"][aria-label="アップデートのお知らせ"], [role="dialog"][aria-label="アンケート"]')) { here.current = true; return; }
      if (document.querySelector('[role="dialog"], [role="menu"], [data-search-suggest], [data-post-nudge], [data-launch-splash]') || document.body.dataset.tourStep || newsPending()) { timer = setTimeout(look, 1000); return; }
      const used = hintShownToday();
      const tourDay = tourDoneToday();
      const seen = loadHintsSeen();
      const m = loadMoments();
      const days = age(m);
      const onPath = (h: Hint) => (Array.isArray(h.path) ? h.path : [h.path])
        .some((p) => (p.length > 1 && p.endsWith('/') ? pathname.startsWith(p) : p === pathname));
      const ready = (h: Hint): Shown | null => {
        if (seen.has(h.id) || !onPath(h) || (h.guestOnly && !guest) || (h.memberOnly && !premiumUser) || (h.freeOnly && premiumUser)) return null;
        if (!h.find) return { h, el: null };
        const el = h.find();
        return el ? { h, el } : null;
      };
      const pick = (list: Hint[]) => list.map(ready).find((x): x is Shown => !!x);
      const hold = pathname === '/saved' && days < HOLD_UNTIL && PLACED.some((id) => !seen.has(id) && (id !== 'home-search' || usedBeforeOmakase()));
      // 投稿の声かけが出る日は、そちらが今日の1つ
      const rest = !used && !tourDay && days >= REST_FROM && !postNudgeDue();
      const free = FREE.filter((h) => (h.first ? !(tourDay && HOME_FLOAT.includes(h.id)) : rest && !hold));
      const found = pick(free.filter((h) => h.when?.(m)))
        ?? (rest && !hold && !premiumUser && premiumRested() ? pick(PREMIUM.filter((h) => h.when?.(m))) : undefined)
        ?? pick(free.filter((h) => h.day != null && h.day <= m.days));
      if (found) {
        logMoment(`/hint/${found.h.id}`);
        here.current = true;
        setHint(found);
        return;
      }
      timer = setTimeout(look, 1000);
    };
    // 開いてすぐは少し待つ（画面を見る間）
    timer = setTimeout(look, 900);
    return () => clearTimeout(timer);
  }, [pathname, tour, hint, premiumUser, guest, user]);

  if (!hint || tour) return null;
  const close = () => { haptic.select(); markSeen(); setHint(null); };
  const dest = hint.h.premium ? `/premium?from=${hint.h.premium}` : typeof hint.h.go === 'function' ? hint.h.go(pathname) : hint.h.go;
  // 推しカードは、作り終えたらカードのあるマイページへ帰る（作らずに戻れば、ここへ。OshiCardEdit の back）
  const open = dest ? () => { close(); logMoment(`/hint/${hint.h.id}/go`); navigate(dest, dest === '/card' ? { state: { from: 'next' } } : undefined); } : undefined;
  const text = hint.h.text(loadMoments());
  return hint.el
    ? <HintBubble key={hint.h.id} hint={hint.h} text={text} el={hint.el} onClose={close} onOpen={open} />
    : <HintCard key={hint.h.id} hint={hint.h} text={text} onClose={close} onOpen={open} />;
}

/** プレミアムの印（王冠と「プレミアム」） */
function PremiumTag() {
  return (
    <span className="inline-flex items-center gap-0.5 px-1.5 h-[18px] rounded-full text-[11px] font-bold flex-shrink-0"
      style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
      <Crown size={11} aria-hidden />プレミアム
    </span>
  );
}

/** 吹き出しの右のボタン。プレミアムは「見る」で案内へ・× で閉じる。無料は OK */
function Actions({ hint, onClose, onOpen }: { hint: Hint; onClose: () => void; onOpen?: () => void }) {
  if (onOpen) {
    return (
      <>
        <button className="pressable flex-shrink-0 px-3 h-8 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}
          onClick={(ev) => { ev.stopPropagation(); onOpen(); }}>{hint.action ?? '見る'}</button>
        <button aria-label="閉じる" className="pressable flex-shrink-0 w-8 h-8 flex items-center justify-center opacity-70"
          onClick={(ev) => { ev.stopPropagation(); onClose(); }}><X size={16} /></button>
      </>
    );
  }
  return (
    <button className="pressable flex-shrink-0 px-3 h-8 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}
      onClick={(ev) => { ev.stopPropagation(); onClose(); }}>OK</button>
  );
}

function Body({ hint, text }: { hint: Hint; text: string }) {
  return (
    <div className="flex-1 min-w-0">
      {hint.premium && <div className="mb-1"><PremiumTag /></div>}
      {/* 2行になる時は読点で折る（最後の1字だけが落ちないように） */}
      <p className="text-[13px] font-bold leading-snug">{(text.match(/[^、]+、?/g) ?? [text]).map((t) => <span key={t} className="inline-block">{t}</span>)}</p>
    </div>
  );
}

/** 指す部品が無いヒント。下のバーのすぐ上に浮かせる（カレンダーの1件目の値段と「お店を見る」を隠さない高さ）。
 *  バーの無い予定の詳細では、購入の帯をよける */
function HintCard({ hint, text, onClose, onOpen }: { hint: Hint; text: string; onClose: () => void; onOpen?: () => void }) {
  const bottom = document.querySelector('[data-bottom-nav]') ? 61 : 84;
  return createPortal(
    <div className="fixed inset-x-0 flex justify-center px-3 pointer-events-none" style={{ zIndex: 241, bottom: `calc(var(--sab) + ${bottom}px)` }}>
      <div data-hint-bubble className="pointer-events-auto w-full max-w-[400px] rounded-[16px] pl-3.5 pr-2 py-2.5 shadow-float flex items-center gap-2"
        style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'tourBubbleIn 0.3s cubic-bezier(0.32,0.72,0,1) both' }}>
        <Body hint={hint} text={text} />
        <Actions hint={hint} onClose={onClose} onOpen={onOpen} />
      </div>
    </div>,
    document.body,
  );
}

function HintBubble({ hint, text, el, onClose, onOpen }: { hint: Hint; text: string; el: Element; onClose: () => void; onOpen?: () => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  // 部品の位置を追う。スクロールで見えなくなったら閉じる（覚えないので、次に見えたときにまた出る）
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      // 部品が隠れている間（推しカードを横へ送って「＋」のページにした時など）は、何も無い所を指さない
      const r = el.isConnected && getComputedStyle(el).visibility !== 'hidden' ? el.getBoundingClientRect() : null;
      setRect((prev) => (r && prev && Math.abs(prev.top - r.top) < 0.5 && Math.abs(prev.left - r.left) < 0.5 ? prev : r));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [el]);
  const ref = useRef<HTMLDivElement>(null);
  // 部品のまわり・吹き出しに触れたら閉じる（教えた操作をやってもらえば、OK を押さなくてよい）。
  // 触れた操作は止めない（スワイプ・長押し・タップはそのまま部品に届く）
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const PAD = 32;
    const onDown = (ev: PointerEvent) => {
      if (ref.current?.contains(ev.target as Node)) return; // 吹き出しの中はボタンで扱う（下で）
      const r = el.isConnected ? el.getBoundingClientRect() : null;
      if (r && ev.clientX >= r.left - PAD && ev.clientX <= r.right + PAD && ev.clientY >= r.top - PAD && ev.clientY <= r.bottom + PAD) closeRef.current();
    };
    document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    return () => document.removeEventListener('pointerdown', onDown, { capture: true });
  }, [el]);
  const [h, setH] = useState(0);
  useLayoutEffect(() => { setH(ref.current?.offsetHeight ?? 0); }, [rect === null]);
  // 下のバーに隠れたら出さない。バーの無い画面（予定の詳細）では、いちばん下にある「＋α」も指せるように端まで
  const floor = window.innerHeight - (document.querySelector('[data-bottom-nav]') ? 90 : 0);
  if (!rect || rect.bottom < 0 || rect.top > floor) return null;

  const vw = window.innerWidth;
  // 部品の上に余裕があれば上、無ければ下
  const above = rect.top - h - 14 > 70;
  const top = above ? rect.top - h - 12 : rect.bottom + 12;
  const arrowX = Math.min(Math.max(rect.left + rect.width / 2, 28), vw - 28);
  return createPortal(
    <>
      {/* 指している部品の縁取り（押すのは邪魔しない） */}
      <div className="fixed pointer-events-none rounded-[12px]"
        style={{ zIndex: 240, top: rect.top - 3, left: rect.left - 3, width: rect.width + 6, height: rect.height + 6, boxShadow: '0 0 0 2px var(--accent-color)', animation: 'tourPulse 1.4s ease-out infinite' }} />
      <div ref={ref} data-hint-bubble onClick={onOpen ? undefined : onClose} className="fixed left-4 right-4 max-w-[360px] mx-auto rounded-[16px] pl-3.5 pr-2 py-2.5 shadow-float flex items-center gap-2"
        style={{ zIndex: 241, top, backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'tourBubbleIn 0.3s cubic-bezier(0.32,0.72,0,1) both' }}>
        <span className="absolute w-3 h-3 rotate-45"
          style={{ backgroundColor: 'var(--label-primary)', left: `calc(${arrowX}px - 6px - ${ref.current?.getBoundingClientRect().left ?? 16}px)`, ...(above ? { bottom: -5 } : { top: -5 }) }} />
        <Body hint={hint} text={text} />
        <Actions hint={hint} onClose={onClose} onOpen={onOpen} />
      </div>
    </>,
    document.body,
  );
}
