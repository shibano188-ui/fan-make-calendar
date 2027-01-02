import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarCheck, ChevronRight, IdCard, Images } from 'lucide-react';
import TrayIcon from './nav/TrayIcon';
import Sheet from './ui/Sheet';
import { appVersion, newer, platform, storeUrl, storeVersion, type Platform } from '../lib/storeUpdate';
import { openInApp } from '../lib/openExternal';
import { logMoment } from '../lib/screenLog';
import { SHOW_ONBOARDING, ONBOARDING_KEY } from '../lib/constants';
import { markHintShownToday, markHintsSeen, markNewsShownToday } from '../lib/hintsSeen';
import { hasAutoAddRules } from '../lib/autoAdd';
import { CALENDAR, leftFirstScreen, takeOverlay, useLeftFirstScreen } from '../lib/firstScreen';
import { hasOshiCards } from '../lib/nextOne';
import { peekSaved } from '../lib/savedStore';
import { nextDateOf } from '../lib/story';
import { isBirthdayEvent } from '../lib/birthday';
import { useAuth } from '../contexts/AuthContext';
import { tourBusy } from './OnboardingTour';

// アプリを開いたときに1つだけ出す知らせ（2026-12-20 柴野）。
// ・ストアに新しい版がある → 「最新版が利用可能です」（1日1回まで）
// ・新しい版で使い始めた人 → 新機能の紹介（1回だけ）。くどくならないよう、1枚に短く並べて、押せばその画面へ
// 2027-01-02: カレンダーの上には出さず、起動して最初の画面からほかのタブへ移ってから出す（lib/firstScreen.ts）
// 最初の案内（オンボーディング）の途中・まだの人には出さない。案内で同じことを見せているので、案内の前に入れた人は「見た」にする

/** 新機能の紹介の番号。次の紹介を作るときは変える（変えると、もう一度全員に1回出る） */
const NEWS_ID = '2026-12-omakase';
const NEWS_KEY = 'fan_news_seen';
const UPDATE_KEY = 'fan_update_asked';
const DAY = 24 * 60 * 60 * 1000;
const TAB_ROOTS = ['/', '/auto-add', '/explore', '/saved', '/mypage'];

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 出しすぎるだけ */ } };
const onboarded = () => !SHOW_ONBOARDING || !!get(ONBOARDING_KEY);

// この起動で、知らせを出すかどうかを決め終えたか・出したか
let decided = false;
// 出すと決めて、出せる画面を待っているか
let waiting = false;
let shown = false;
let featureShown = false;
/** この起動で知らせを出したか。運営からのお知らせ（SupportNoticeSheet）は、続けて出さずに次の起動へ回す */
export const newsShownThisLaunch = (): boolean => shown;
/** そのうち、新機能の紹介を出したか（「最新版が利用可能です」は含まない）。ホームの自動のプレミアムの案内は、続けて出さずに次の起動へ回す */
export const featureNewsShownThisLaunch = (): boolean => featureShown;
/** 知らせを出すか確かめているところ（下のバーの出る画面で）。ヒント（Hints.tsx）はこの間は待つ。
 *  待たないと、先に出たヒントが知らせに隠れて、その日の1つを使ってしまう。紹介がまだの人は、ほかの画面へ移っている間も待つ（同じ日に2つにしない） */
export const newsPending = (): boolean => !decided && !!platform() && (TAB_ROOTS.includes(window.location.pathname) || (onboarded() && get(NEWS_KEY) !== NEWS_ID));

/** newsPending のうち、ヒントも止める間。待っているだけなら、カレンダーと予定の詳細では止めない
 *  （その2つしか見ない人には、知らせもヒントもずっと出なかった）。起動して最初のカレンダーには、今までどおり何もかぶせない */
export const newsHoldsHints = (): boolean => {
  const at = window.location.pathname;
  return newsPending() && !(waiting && (at === CALENDAR ? leftFirstScreen() : !TAB_ROOTS.includes(at)));
};

// 知らせに並べる物。押せばその画面へ（2027-01-02 柴野「3、4つくらいまでなら入れて、そこで動線を作っていい」。前は2つ）
const ROWS: { icon: ReactNode; title: string; text: string; to: string; name: string }[] = [
  { icon: <TrayIcon size={24} />, title: 'おまかせ', text: '作品と種類を選ぶと、新しい予定が届く', to: '/auto-add', name: 'omakase' },
  { icon: <CalendarCheck size={22} />, title: '当落・支払い・届く日', text: '買った後の日も、同じ予定に', to: '/saved', name: 'own' }, // ♡ した予定があれば、その詳細へ
  { icon: <IdCard size={22} />, title: '推しカード', text: '推しを1枚にして、X で共有', to: '/mypage', name: 'card' }, // まだ無い人は作る画面へ
  { icon: <Images size={22} />, title: '日めくり', text: '締切までの日を1枚にして、X で共有', to: '/himekuri', name: 'himekuri' },
];
/** ♡ した予定のうち、これからの日が一番近い物の詳細。無ければカレンダー。誕生日と自分だけの予定の詳細には、日を入れる行が無い */
function ownPath(userId: string | undefined): string {
  const near = (userId ? peekSaved(userId) ?? [] : []).filter((e) => !e.personal && !isBirthdayEvent(e))
    .flatMap((e) => nextDateOf(e) ?? []).sort((a, b) => a.date.localeCompare(b.date))[0];
  return near ? `/item/${near.event.id}` : '/saved';
}
// 前の知らせ（'2026-12-big'・2026-12-20）に並べていた物。ウィジェットとステッカーは、描ける版のアプリ（widgetSupported）だけ
//   ホーム画面にウィジェット「開かなくても、締切まであと何日か分かる」/widgets（LayoutGrid）
//   ステッカーボード「推しの写真で、ホーム画面を自分だけのボードに」/stickers（Sticker）
//   今月の目安「今月いくら要るか、カレンダーでひと目で」/saved（Wallet）
//   フォローは無料で5作品まで「好きな作品の新作を、もっと逃さない」/follows（Heart）

type Show = { kind: 'update'; p: Platform; latest: string } | { kind: 'news' };

export default function AppNews() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [show, setShow] = useState<Show | null>(null);
  // 1回の起動で1回だけ確かめる。state にすると、立てたときに下の effect が片付けられて、確かめた結果を捨ててしまう
  const checked = useRef(false);
  const found = useRef(false);
  // 出すと決めた物。最初の画面からほかのタブへ移るまで持っておく
  const [due, setDue] = useState<Show | null>(null);
  const left = useLeftFirstScreen();
  const atTab = TAB_ROOTS.includes(pathname);
  // おまかせへ誘う知らせなので、おまかせの上には出さない（すすめから来て、始まった直後にかぶさっていた）
  const canShow = atTab && left && pathname !== CALENDAR && !(due?.kind === 'news' && pathname === '/auto-add');

  useEffect(() => {
    // 案内の前に入れた人（新しく入れた人）は、紹介を見たことにする
    if (!onboarded()) set(NEWS_KEY, NEWS_ID);
  }, []);

  useEffect(() => {
    if (checked.current || !atTab) return;
    const p = platform();
    if (!p) return;
    let live = true;
    // 開いた直後の画面の動き（広告・ヒント）と重ならないよう、少し待つ
    const timer = setTimeout(async () => {
      if (!live) return;
      if (!onboarded() || tourBusy()) { decided = true; return; }
      checked.current = true;
      const [mine, latest] = await Promise.all([appVersion(), storeVersion(p)]);
      if (!live) return;
      if (mine && latest && newer(latest, mine)) {
        const last = Number(get(UPDATE_KEY)?.split('@')[1] ?? 0);
        if (get(UPDATE_KEY)?.startsWith(`${latest}@`) && Date.now() - last < DAY) { decided = true; return; }
        found.current = true;
        waiting = true;
        setDue({ kind: 'update', p, latest });
        return;
      }
      if (get(NEWS_KEY) === NEWS_ID) { decided = true; return; }
      found.current = true;
      waiting = true;
      setDue({ kind: 'news' });
    }, 1500);
    // 決める前に予定の詳細などへ移ったら、下のバーの画面に戻った時にもう一度確かめる
    return () => { live = false; clearTimeout(timer); if (!decided && !found.current) checked.current = false; };
  }, [atTab]);

  useEffect(() => {
    if (!due || !canShow) return;
    let timer = 0;
    const open = () => {
      // カード・シートが開いていれば、閉じるのを待つ（重ねて出さない）
      if (tourBusy() || document.querySelector('[role="dialog"]') || new URLSearchParams(window.location.search).has('story')) { timer = window.setTimeout(open, 1000); return; }
      decided = true;
      setDue(null);
      if (!takeOverlay(due.kind)) return;
      // 同じ日に、投稿の声かけ（PostNudge）を続けて出さない
      markNewsShownToday();
      shown = true;
      featureShown = due.kind === 'news';
      setShow(due);
    };
    timer = window.setTimeout(open, 400);
    return () => clearTimeout(timer);
  }, [due, canShow]);

  if (!show) return null;

  if (show.kind === 'update') {
    const close = () => { set(UPDATE_KEY, `${show.latest}@${Date.now()}`); setShow(null); };
    return (
      <Sheet onClose={close} showClose={false} maxHeight="60dvh" ariaLabel="アップデートのお知らせ">
        <div className="px-5 pt-2 pb-5 text-center">
          <p className="text-[20px] font-extrabold">最新版が利用可能です</p>
          <p className="mt-2 text-[15px] text-label-secondary leading-relaxed">{show.p === 'ios' ? 'App Store' : 'Google Play'} からアップデートしてください</p>
          <button onClick={() => { logMoment('/news/update'); close(); void openInApp(storeUrl(show.p)); }}
            className="pressable mt-5 w-full h-[52px] rounded-full text-[15px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>アップデート</button>
          <button onClick={() => close()} className="pressable mt-1 w-full h-[44px] text-[15px] font-bold text-label-secondary">あとで</button>
        </div>
      </Sheet>
    );
  }

  // 知らせを見た日は、ヒントを続けて出さない
  const close = () => { set(NEWS_KEY, NEWS_ID); markHintShownToday(); setShow(null); };
  // 「あとで」の人に、同じおまかせの話を下の帯でもう1回しない（カレンダーの下の行は残る）
  const later = () => { markHintsSeen('oma-go', 'm-autoadd'); close(); };
  const hasRules = hasAutoAddRules();
  const go = (to: string, name: string) => { logMoment(`/news/${name}`); close(); navigate(to, to === '/card' ? { state: { from: 'next' } } : name === 'own' ? { state: { quiet: true } } : undefined); };
  // 読み上げの名前は、ヒント（Hints.tsx）がこの知らせを見分けるのに使っているので変えない
  return (
    <Sheet onClose={later} showClose={false} maxHeight="85dvh" ariaLabel="新しくなったところ">
      <div className="px-5 pt-1 pb-5">
        <p className="text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>アップデート</p>
        <p className="mt-1 text-[24px] font-extrabold leading-tight">探さなくても届く。<span className="block">推しは1枚で共有</span></p>
        <div className="mt-3">
          {ROWS.map((r) => (
            <button key={r.name} onClick={() => go(r.name === 'card' && !hasOshiCards() ? '/card' : r.name === 'own' ? ownPath(user?.id) : r.to, r.name)} className="pressable w-full flex items-center gap-3.5 min-h-[64px] text-left border-b border-subtle last:border-b-0">
              <span className="w-11 h-11 rounded-[14px] flex-shrink-0 flex items-center justify-center" style={{ backgroundColor: 'var(--fill-tertiary)' }} aria-hidden>{r.icon}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[15px] font-bold">{r.title}</span>
                <span className="block text-[13px] text-label-secondary">{r.text}</span>
              </span>
              <ChevronRight size={16} className="text-label-tertiary flex-shrink-0" aria-hidden />
            </button>
          ))}
        </div>
        {/* 一番押されるボタンで、いちばん触ってほしい所へ（2027-01-02。前は閉じるだけだった） */}
        {!hasRules && <button onClick={() => go('/auto-add', 'start')} className="pressable mt-4 w-full h-[52px] rounded-full text-[15px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>おまかせをはじめる</button>}
        <button onClick={() => later()} className="pressable mt-1 w-full h-[44px] text-[15px] font-bold text-label-secondary">{hasRules ? '閉じる' : 'あとで'}</button>
      </div>
    </Sheet>
  );
}
