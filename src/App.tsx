import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useNavigationType } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { ConfirmProvider } from './components/ui/ConfirmDialog';
import { ActionSheetProvider } from './components/ui/ActionSheet';
import { ToastProvider } from './components/ui/Toast';
import PhoneFrame from './components/PhoneFrame';
import Onboarding from './components/Onboarding';
import OnboardingTour, { useTourStep, tourBusy, TOUR_FINISHED_EVENT } from './components/OnboardingTour';
import HintLayer from './components/Hints';
import AppNews from './components/AppNews';
import BirthdayHint from './components/birthday/BirthdayHint';
import { splashBirthdayPeople } from './lib/birthdayMemo';
import LaunchSplash, { markPageLoading } from './components/LaunchSplash';
import { Capacitor } from '@capacitor/core';
import { initAdMob, showBanner, hideBanner, removeLeftoverBanner } from './lib/admob';
import { installExternalLinkHandler } from './lib/openExternal';
import LikeFailToast from './components/LikeFailToast';
import { useFeature } from './lib/premium';
import { useAdsSuppressed } from './lib/adSuppress';
import { LAB } from './lib/lab';
import { SHOW_ONBOARDING, ONBOARDING_KEY } from './lib/constants';
import { BANNER_ADS } from './lib/ads';
import { requestTracking } from './lib/att';
import { closeTopOverlay } from './lib/backStack';
import { entryReferrer, logScreen, screenName } from './lib/screenLog';
import { recordAcquisition } from './lib/acquisition';
import { eventIdFromUrl, widgetPathFromUrl, setPendingEvent, takePendingEvent, hasPendingEvent, readInstallReferrer } from './lib/deepLink';
import { ScrollMemory } from './lib/scrollMemory';
import { noteScreen } from './lib/firstScreen';

// ピボット後IA（feat/pivot-rebuild）。旧 Calendar 中心の画面は順次置換。
const AppShell        = lazy(() => import('./components/AppShell'));
// 通知を押したときの受け手（どの画面でも働くように、ルートの外に置く）
const NotificationTapHandler = lazy(() => import('./components/NotificationTapHandler'));
const Home            = lazy(() => import('./pages/Home'));
const Explore         = lazy(() => import('./pages/Explore'));
const Saved           = lazy(() => import('./pages/Saved'));
const MyPage          = lazy(() => import('./pages/MyPage'));
const PostNew         = lazy(() => import('./pages/PostNew'));
const BirthdayPost    = lazy(() => import('./pages/BirthdayPost'));
const Feedback        = lazy(() => import('./pages/Feedback'));
const Matome          = lazy(() => import('./pages/Matome'));
const OshiCardEdit    = lazy(() => import('./pages/OshiCardEdit'));
const Himekuri        = lazy(() => import('./pages/Himekuri'));
const Survey          = lazy(() => import('./pages/Survey'));
const ItemDetail      = lazy(() => import('./pages/ItemDetail'));
const Customize       = lazy(() => import('./pages/Customize'));
const PriceDrops      = lazy(() => import('./pages/PriceDrops'));
const Follows         = lazy(() => import('./pages/Follows'));
const NotificationSettings = lazy(() => import('./pages/NotificationSettings'));
const Notices         = lazy(() => import('./pages/Notices'));
const AutoAdd         = lazy(() => import('./pages/AutoAdd'));
const Widgets         = lazy(() => import('./pages/Widgets'));
const Stickers        = lazy(() => import('./pages/Stickers'));
const Premium         = lazy(() => import('./pages/Premium'));
const PremiumWelcome  = lazy(() => import('./pages/PremiumWelcome'));
const WidgetCountdown = lazy(() => import('./pages/WidgetCountdown'));
const WidgetToday     = lazy(() => import('./pages/WidgetToday'));
const WidgetMonth     = lazy(() => import('./pages/WidgetMonth'));
const ShareTarget     = lazy(() => import('./pages/ShareTarget'));
const SharedItem      = lazy(() => import('./pages/SharedItem'));
// web版のデモ（design/panel ブランチ限定・PhoneFrame の外で全画面に描く）
const NotFound        = lazy(() => import('./pages/NotFound'));
// 買い切りのお試しの切り替え。VITE_LAB=1 のビルドにだけ入る
const LabRoot = LAB ? lazy(() => import('./components/lab/LabRoot')) : null;

function PageLoader() {
  // 起動画面は、これが出ている間は消えずに待つ（グルグルを見せない）
  useEffect(() => markPageLoading(), []);
  const [people] = useState(splashBirthdayPeople);
  return (
    <div className="relative flex items-center justify-center min-h-screen" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div
        className="w-6 h-6 rounded-full border-2 animate-spin"
        style={{ borderColor: 'var(--label-tertiary)', borderTopColor: 'var(--label-primary)' }}
      />
      {/* 誕生日。すぐ終わる読み込みでは一瞬だけ光って見えるので、少し待ってから出す */}
      <div className="absolute left-1/2 -translate-x-1/2" style={{ top: 'calc(50vh + 52px)' }}>
        <BirthdayHint people={people} delayMs={300} />
      </div>
    </div>
  );
}

// Capacitorネイティブ上でのシェア受け取り。
// Android は send-intent プラグイン（インテントを直接受ける）、
// iOS は Share Extension が `fanhive://?title=…&url=…` で本体を開くので
// @capacitor/app の appUrlOpen で受ける。出口はどちらも /post で同じ。
//
// iOS で send-intent の iOS 実装を使わないのは、AppDelegate から
// `import SendIntent` が要るが、Capacitor の SPM 構成では App ターゲットから
// その依存を解決できないため（CapApp-SPM 経由の間接依存になる）。
//
// 最初の案内（探すで ♡ → カレンダー → 通知）の途中に受けた共有は、すぐには開かない。
// 案内は決まった画面へ連れ戻すので、投稿画面へ行ってもすぐ戻され、共有が消えていた（2026-12-16）。
// 行き先を覚えておき、案内が終わってタブの画面に戻ってから開く（下の DeepLinkHandler と同じ形）。
// 覚えるのは同じ画面の続きの間だけ（sessionStorage。読み込み直しでは残り、アプリを起動し直せば消える）
const HELD_SHARE_KEY = 'fanhive_held_share';
function NativeShareHandler() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tourStep = useTourStep();
  const [heldTick, setHeldTick] = useState(0);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const isIOS = Capacitor.getPlatform() === 'ios';

    const goPost = (url: string, text: string, title: string) => {
      if (!url && !text && !title) return;
      const params = new URLSearchParams();
      if (url)   params.set('url',   url);
      if (text)  params.set('text',  text);
      if (title) params.set('title', title);
      const to = `/post?${params.toString()}`;
      if (tourBusy()) {
        try { sessionStorage.setItem(HELD_SHARE_KEY, to); } catch { /* 覚えられなければ開かないだけ */ }
        setHeldTick((n) => n + 1);
        return;
      }
      navigate(to, { replace: true });
    };

    // ── Android: send-intent ──
    // fromEvent: アプリが動いている間に共有された（MainActivity の onNewIntent）。false は画面を読み込んだとき。
    // 受けた共有は Activity に残り続けるので、画面を読み込み直すたび（新しい版への切り替え）に同じ共有がまた返ってくる。
    // 読み込み直しのときは、もう受けた共有では投稿画面へ飛ばさない（別の画面を見ていたのに投稿画面に戻される）。
    // 解析の途中で読み込み直されたときは URL が /post のままなので、PostNew が続きから解析する
    const CONSUMED_KEY = 'fanhive_share_intent';
    const handleAndroid = async (fromEvent: boolean) => {
      try {
        const { SendIntent } = await import('send-intent');
        const result = await SendIntent.checkSendIntentReceived();
        const r = result as Record<string, string | undefined>;
        const key = `${r.url ?? ''}|${r.text ?? ''}|${r.title ?? ''}`;
        if (!fromEvent) {
          let reloaded = false;
          try { reloaded = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload'; } catch { /* 起動として扱う */ }
          let seen: string | null = null;
          try { seen = sessionStorage.getItem(CONSUMED_KEY); } catch { /* 受ける */ }
          if (reloaded && seen === key) return;
        }
        try { sessionStorage.setItem(CONSUMED_KEY, key); } catch { /* 覚えられなくても動く */ }
        goPost(r.url ?? '', r.text ?? '', r.title ?? '');
      } catch (e) { console.error('[ShareHandler]', e); }
    };

    // ── iOS: Share Extension → fanhive:// ──
    // 拡張機能はURLの共有なら url に、本文だけの共有なら title に入れてくる。
    // 本文だけのときは text として渡す（/post 側は text からURLを拾える）。
    const handleIOSUrl = (rawUrl: string) => {
      try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'fanhive:') return;
        const url = u.searchParams.get('url') ?? '';
        const title = u.searchParams.get('title') ?? '';
        if (url) goPost(url, '', title === url ? '' : title);
        else if (title) goPost('', title, '');
      } catch (e) { console.error('[ShareHandler:ios]', e); }
    };

    if (isIOS) {
      let remove: (() => void) | undefined;
      (async () => {
        const { App: CapApp } = await import('@capacitor/app');
        // 起動中に共有された場合
        const sub = await CapApp.addListener('appUrlOpen', (e) => handleIOSUrl(e.url));
        remove = () => { sub.remove(); };
        // コールドスタート（共有でアプリが起動された）場合はリスナー登録が間に合わない
        const launch = await CapApp.getLaunchUrl();
        if (launch?.url && firstUseOfLaunchUrl(launch.url, 'share')) handleIOSUrl(launch.url);
      })();
      return () => remove?.();
    }

    void handleAndroid(false);
    const onIntent = () => { void handleAndroid(true); };
    window.addEventListener('sendIntentReceived', onIntent);
    return () => window.removeEventListener('sendIntentReceived', onIntent);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 案内が終わりきったら（課金の案内へ移らない場合もここで分かる）、覚えている共有を見に行く
  useEffect(() => {
    const onFinished = () => setHeldTick((n) => n + 1);
    window.addEventListener(TOUR_FINISHED_EVENT, onFinished);
    return () => window.removeEventListener(TOUR_FINISHED_EVENT, onFinished);
  }, []);
  // 覚えている共有を開く。案内の途中・課金の案内などタブ以外の画面にいる間は待つ
  useEffect(() => {
    if (tourStep || tourBusy() || !TAB_ROOTS.includes(pathname)) return;
    let to: string | null = null;
    try {
      to = sessionStorage.getItem(HELD_SHARE_KEY);
      if (to) sessionStorage.removeItem(HELD_SHARE_KEY);
    } catch { /* 開かないだけ */ }
    if (to) navigate(to);
  }, [pathname, tourStep, heldTick, navigate]);
  return null;
}

// 起動のきっかけになった URL（getLaunchUrl）は、画面を読み込み直すたびに同じものが返る。
// そのまま使うと、新しい版への切り替えで読み込み直すたびに、前の予定・前の共有へ戻される（2026-12-17）。
// 同じ画面の続き（sessionStorage が残っている）なら、同じ URL は1回だけ使う。アプリを起動し直せば消えるので、次の起動は止めない
function firstUseOfLaunchUrl(url: string, who: string): boolean {
  try {
    const key = `fanhive_launch_url:${who}`;
    if (sessionStorage.getItem(key) === url) return false;
    sessionStorage.setItem(key, url);
  } catch { /* 使えなければ今までどおり開く */ }
  return true;
}

// 共有ページ（fanhive.jp/e/<id>）のリンク・Android のストアから来た予定を開く（lib/deepLink.ts）。
// 案内（オンボーディング）を終えた人はすぐ開く。途中の人は覚えておき、終わってタブの画面に戻ってから開く
// （案内のあとの課金の案内などを飛ばさないように）
// /explore は下のタブではなくなった（2026-12-28）が、下のバーの出る画面なので残す
const TAB_ROOTS = ['/', '/auto-add', '/explore', '/saved', '/mypage'];
function onboardingDone(): boolean {
  if (!SHOW_ONBOARDING) return true;
  try { return !!localStorage.getItem(ONBOARDING_KEY); } catch { return false; }
}
function DeepLinkHandler() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tourStep = useTourStep();
  const [pendingTick, setPendingTick] = useState(0);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const open = (id: string) => {
      if (onboardingDone()) navigate(`/item/${id}`);
      else { setPendingEvent(id); setPendingTick((n) => n + 1); }
    };
    let remove: (() => void) | undefined;
    (async () => {
      const { App: CapApp } = await import('@capacitor/app');
      const sub = await CapApp.addListener('appUrlOpen', (e) => {
        const path = widgetPathFromUrl(e.url);
        if (path) { if (onboardingDone()) navigate(path); return; }
        const id = eventIdFromUrl(e.url); if (id) open(id);
      });
      remove = () => { sub.remove(); };
      const launch = await CapApp.getLaunchUrl();
      const path = launch?.url ? widgetPathFromUrl(launch.url) : null;
      if (path && onboardingDone() && firstUseOfLaunchUrl(launch!.url, 'widget')) navigate(path);
      const id = launch?.url ? eventIdFromUrl(launch.url) : null;
      if (id && firstUseOfLaunchUrl(launch!.url, 'event')) open(id);
      const ref = await readInstallReferrer();
      if (ref) open(ref);
    })();
    return () => remove?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (tourStep || !onboardingDone() || !TAB_ROOTS.includes(pathname) || !hasPendingEvent()) return;
    const id = takePendingEvent();
    if (id) navigate(`/item/${id}`);
  }, [pathname, tourStep, pendingTick, navigate]);
  return null;
}

function AdMobController() {
  useEffect(() => {
    // 広告をやめた版でも、前の版（広告あり）から読み込み直して替わった Android には、バナーが残っていることがある。最初に1回だけ外す
    if (!BANNER_ADS) { removeLeftoverBanner(); return; }
    // トラッキングの許可(ATT)は、オンボーディングを見終えた人にだけ起動時に聞く（答え済みなら何も出ない）。
    // 見ている途中の人には、Onboarding が終わったときに聞く。広告SDKは回答が出るまで起動しない
    let done = !SHOW_ONBOARDING;
    try { done ||= !!localStorage.getItem(ONBOARDING_KEY); } catch { done = true; }
    if (done) void requestTracking();
    initAdMob();
  }, []);
  return null;
}

// 外部リンク（target="_blank"）をネイティブのブラウザで開く。
// Capacitor 標準の横取りは iPad の互換モードで無反応になるため（openExternal.ts のコメント参照）。
function ExternalLinkHandler() {
  useEffect(() => installExternalLinkHandler(), []);
  return null;
}

// バナー広告を出す画面はホーム・おまかせ・探すだけ（2つ目のタブが探すからおまかせに替わったので足した。2026-12-28）。
//
// ⚠️ 表示の可否は**ここ1か所**で決める。以前は各ページの useAdBanner が出し入れしていたが、
// バナーはWebViewの外側に出るネイティブのビューなので、制御していない画面
// （/premium など）に持ち越される。実際、オンボーディング終了時に
// 「広告抑制の解除」と「ホームの離脱」が同時に起きて show が hide を追い越し、
// プレミアムの案内画面にバナーが残って**×ボタンが押せなく**なっていた。
const AD_PATHS = ['/', '/auto-add', '/explore'];

/**
 * バナーを出さない画面へ移る**その瞬間**に消す（Reactの描画を待たない）。
 *
 * 下の AdBannerController は「新しい画面を描き終えて commit したあと」にしか動けない。
 * カレンダーやマイページは描画も初回データ取得も重く、その間バナーはWebViewの外側に
 * 残ったまま次の画面の上に居座る（実機Androidで「移動しても広告がしばらく消えない」の正体）。
 * react-router の遷移は必ず history.pushState / popstate を通るので、そこを捕まえれば
 * 描画より先に、しかもタブに限らずどの遷移でもネイティブへ hide を投げられる。
 *
 * ⚠️ ここで**出す**ことはしない。表示の判断は AdBannerController の一元管理のまま。
 *    早出しすると、昔の「show が hide を追い越して /premium にバナーが残る」に逆戻りする。
 */
function useHideBannerOnLeave(): void {
  useEffect(() => {
    if (!BANNER_ADS || !Capacitor.isNativePlatform()) return;
    const hideIfLeaving = (path: string) => { if (!AD_PATHS.includes(path)) hideBanner(); };
    const pathOf = (url: string | URL | null | undefined): string => {
      if (url == null) return window.location.pathname;
      try { return new URL(String(url), window.location.href).pathname; }
      catch { return window.location.pathname; }
    };
    const origPush = window.history.pushState;
    const origReplace = window.history.replaceState;
    window.history.pushState = function (...args) {
      hideIfLeaving(pathOf(args[2]));
      return origPush.apply(this, args);
    };
    window.history.replaceState = function (...args) {
      hideIfLeaving(pathOf(args[2]));
      return origReplace.apply(this, args);
    };
    const onPop = () => hideIfLeaving(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => {
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
      window.removeEventListener('popstate', onPop);
    };
  }, []);
}

function AdBannerController() {
  const { pathname } = useLocation();
  const premiumNoAds = useFeature('noAds');
  const suppressed = useAdsSuppressed();
  const show = Capacitor.isNativePlatform()
    && AD_PATHS.includes(pathname) && !premiumNoAds && !suppressed;
  useHideBannerOnLeave();
  // useEffect（描画後・後回しにされうる）ではなく useLayoutEffect。
  // 消すのが1フレームでも遅れると、次の画面の上にバナーが乗って見える。
  useLayoutEffect(() => {
    if (!BANNER_ADS) return;   // 一度も出さないので、消すための呼び出し（広告SDKの起動）もしない
    // nudge 0 = ステータスバー直下にフル表示（ステータスバーへ食い込ませない）
    if (show) showBanner(0); else hideBanner();
  }, [show]);
  return null;
}

// Androidの戻る（エッジスワイプ／ハードウェアキー）を購読し、
// 履歴があれば前の画面へ戻る。ルートタブ（ホーム/おまかせ/カレンダー/マイページ）では
// 戻り先が無いのでアプリを終了する。未購読だと既定で即終了してしまうため必須。
// 探すはおまかせ・ホームから開く画面になったので、戻るで前の画面へ（2026-12-28）
const ROOT_PATHS = ['/', '/auto-add', '/saved', '/mypage'];
function BackButtonHandler() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let remove: (() => void) | undefined;
    (async () => {
      const { App } = await import('@capacitor/app');
      const handle = await App.addListener('backButton', ({ canGoBack }) => {
        // 画面の上に重ねて開いているもの（新着を見る画面・シート・ダイアログなど）があれば、まずそれを閉じる
        if (closeTopOverlay()) return;
        const atRoot = ROOT_PATHS.includes(window.location.pathname);
        if (!atRoot && canGoBack) window.history.back();
        else App.exitApp();
      });
      remove = () => handle.remove();
    })();
    return () => { remove?.(); };
  }, []);
  return null;
}

// 起動して最初の画面から、ほかの画面へ移ったかを覚える（lib/firstScreen.ts。かぶせる物は、移ってから出す）
function FirstScreenWatch() {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  useLayoutEffect(() => { noteScreen(pathname, navType === 'REPLACE'); }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// 見た画面の記録（src/lib/screenLog.ts）。起動と、30分以上たって戻ってきたときは '/open' として数える
const RESUME_GAP_MS = 30 * 60_000;
// Web で最初に開いたときの来た元を送ったか（lib/acquisition.ts）。2回目の起動からは送らない
const WEB_ACQ_KEY = 'fan_acquisition_web_v1';
function ScreenLogger() {
  const { pathname } = useLocation();
  useEffect(() => {
    const ref = entryReferrer();
    logScreen('/open', ref);
    // 印が無くても 'direct' で残す（あとで ?src= 付きで来ても上書きしない＝最初に来たときの値）
    if (!Capacitor.isNativePlatform()) {
      try {
        if (!localStorage.getItem(WEB_ACQ_KEY)) {
          localStorage.setItem(WEB_ACQ_KEY, '1');
          recordAcquisition('web', ref ?? 'direct');
        }
      } catch { /* 覚えられない端末では送らない（毎回送ってしまう） */ }
    }
    let hiddenAt = 0;
    const onVisible = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > RESUME_GAP_MS) logScreen('/open');
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  useEffect(() => { logScreen(screenName(pathname)); }, [pathname]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ThemeProvider>
        <ConfirmProvider>
        <ActionSheetProvider>
        <ToastProvider>
          <NativeShareHandler />
          <DeepLinkHandler />
          <Suspense fallback={null}><NotificationTapHandler /></Suspense>
          <LikeFailToast />
          <ExternalLinkHandler />
          <AdMobController />
          <AdBannerController />
          <BackButtonHandler />
          <ScrollMemory />
          <FirstScreenWatch />
          <ScreenLogger />
          {/* 毎回の起動画面（ロゴが組み上がってふわっと消える）。案内より手前に出す。
              Suspense の外に置く＝画面の部品を読み込んでいる間も出ていて、その間のグルグルを覆う */}
          <LaunchSplash />
          <Suspense fallback={<PageLoader />}>
            <Routes>
              {/* ウィジェット・共有ターゲット（PhoneFrameなし） */}
              <Route path="/widget/countdown/:workId" element={<WidgetCountdown />} />
              <Route path="/widget/today/:workId"     element={<WidgetToday />} />
              <Route path="/widget/month/:workId"     element={<WidgetMonth />} />
              <Route path="/share"                    element={<ShareTarget />} />
              {/* X などで共有された予定（スマホの枠なし・ログインなしで見られる） */}
              <Route path="/e/:id"                    element={<SharedItem />} />

              {/* web版デモ。スマホの枠を通さず、そのまま画面幅を使う */}
              {/* 前のデモ画面。どこからもリンクしていないので閉じた（12/19 点検） */}
              <Route path="/web"                      element={<Navigate to="/" replace />} />

              {/* メインアプリ（新IA: ホーム/おまかせ/カレンダー/マイページ ＋ 中央＋） */}
              <Route path="/*" element={
                <PhoneFrame>
                  {LabRoot && <Suspense fallback={null}><LabRoot /></Suspense>}
                  {SHOW_ONBOARDING && <Onboarding />}
                  {SHOW_ONBOARDING && <OnboardingTour />}
                  {/* 場面ごとのヒント（最初の案内が終わった人に、1回ずつ） */}
                  {SHOW_ONBOARDING && <HintLayer />}
                  {/* 新しい版がストアにあるときのお知らせ・アップデートした人への新機能の紹介 */}
                  <AppNews />
                  <Routes>
                    <Route element={<AppShell />}>
                      <Route path="/"        element={<Home />} />
                      <Route path="/auto-add" element={<AutoAdd />} />
                      {/* 下のタブからは外したが、画面はそのまま（ホームのリンク・最初の案内・古いリンクが開く） */}
                      <Route path="/explore" element={<Explore />} />
                      <Route path="/saved"   element={<Saved />} />
                      <Route path="/mypage"  element={<MyPage />} />
                    </Route>
                    <Route path="/post"     element={<PostNew />} />
                    <Route path="/submit"   element={<Navigate to="/post" replace />} />
                    <Route path="/birthday" element={<BirthdayPost />} />
                    <Route path="/feedback" element={<Feedback />} />
                    <Route path="/survey" element={<Survey />} />
                    {/* 自分用の予定は、みんなへの投稿と同じフォーム（PostNew）を自分用に切り替えて使う */}
                    <Route path="/personal/:id" element={<PostNew personal />} />
                    <Route path="/item/:id" element={<ItemDetail />} />
                    <Route path="/matome" element={<Matome />} />
                    {/* 推しカード（?id= で直す・無ければ新しく作る）と日めくりカレンダー（2026-12-28） */}
                    <Route path="/card" element={<OshiCardEdit />} />
                    <Route path="/himekuri" element={<Himekuri />} />
                    <Route path="/himekuri/:id" element={<Himekuri />} />
                    <Route path="/customize" element={<Customize />} />
                    {/* AIテーマを作る画面は 2026-12-19 に外した（メンバーと相談）。古いリンクから来たらカスタマイズへ */}
                    <Route path="/customize/theme" element={<Navigate to="/customize" replace />} />
                    <Route path="/price-drops" element={<PriceDrops />} />
                    <Route path="/follows" element={<Follows />} />
                    {/* ランキングの画面は 2026-11-07 になくした（柴野）。ヌシの通知（api/metrics.ts）が /ranking?work= を開くので、マイページへ送る */}
                    <Route path="/ranking" element={<Navigate to="/mypage" replace />} />
                    <Route path="/notifications" element={<NotificationSettings />} />
                    <Route path="/notices" element={<Notices />} />
                    <Route path="/widgets" element={<Widgets />} />
                    <Route path="/stickers" element={<Stickers />} />
                    <Route path="/premium" element={<Premium />} />
                    <Route path="/premium/welcome" element={<PremiumWelcome />} />
                    <Route path="*"         element={<NotFound />} />
                  </Routes>
                </PhoneFrame>
              } />
            </Routes>
          </Suspense>
        </ToastProvider>
        </ActionSheetProvider>
        </ConfirmProvider>
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
