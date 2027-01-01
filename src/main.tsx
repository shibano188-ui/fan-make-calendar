import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { Analytics } from '@vercel/analytics/react';
// 数字の書体（あと○日・日付・値段）。英数字だけなので軽い（2026-11-07 デザインの一新）
import '@fontsource/line-seed-jp/400.css';
import '@fontsource/line-seed-jp/700.css';
import '@fontsource/line-seed-jp/800.css';
import '@fontsource/outfit/latin-700.css';
import '@fontsource/outfit/latin-800.css';
// 記録の1枚の小さな札（日付・No.・FANHIVE）の等幅の字（2026-11-19）。英数字だけ
import '@fontsource/dm-mono/latin-500.css';
import './index.css';
import './design/skins.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { cleanupLikeSessions, markBootAtStart, ONBOARDING_KEY, SHOW_ONBOARDING, START_PATH } from './lib/constants';
import { installAppUpdate } from './lib/appUpdate';

if (new URLSearchParams(window.location.search).get('reset') === 'true') {
  localStorage.clear();
  window.location.replace(window.location.pathname);
}

cleanupLikeSessions();
installAppUpdate();

// 旧IAの「カレンダーごとテーマ」残骸の掃除。このキーが残っていると起動時に
// 旧 cal_settings_<workId>（黒系アクセント等）が全画面に適用されてしまう。
// 新IAはグローバル設定のみ使う（旧 Calendar.tsx は非ルート・WidgetPreviewModal も PhoneFrame の開発用）。
localStorage.removeItem('last_calendar_workId');

// 起動したときの最初の画面をカレンダーにする（カレンダーが主役のアプリなので）。
// 行き先は START_PATH で切り替えられる。
//
// ⚠️ ここでやるのは、**React を描き始める前に URL を決めるため**。
//    アプリの中から navigate() で飛ばすと、react-router が history の購読を
//    始めるより先に書き換わってしまい、URLだけ /saved になって画面はホームのまま、
//    という食い違いが起きる（実測で確認済み）。
// ⚠️ オンボーディングが済んでいない人はホームに残す。案内(Onboarding)は
//    pathname === '/' のときにしか出ないので、飛ばすと初回の説明が丸ごと消える。
// ⚠️ 差し替えるのは素の '/' で開いたときだけ。共有・ウィジェット・直リンクは触らない。
if (
  START_PATH !== '/' &&
  window.location.pathname === '/' &&
  !window.location.search &&
  !(SHOW_ONBOARDING && !localStorage.getItem(ONBOARDING_KEY))
) {
  window.history.replaceState(null, '', START_PATH);
  markBootAtStart();
}

// 最初に出す画面のプログラムを、枠（AppShell）を待たずに読み始める（12/19 軽量化）。
// App.tsx の lazy() と同じ文字列なので、読み込みは1回にまとまる。違う画面を当てても、1つ余分に読むだけ
{
  const p = window.location.pathname;
  if (p === '/saved') void import('./pages/Saved');
  else if (p === '/') void import('./pages/Home');
  else if (p === '/auto-add') void import('./pages/AutoAdd');
  else if (p === '/explore') void import('./pages/Explore');
}

// ブラウザで初めて来た人が予定の直リンク（fanhive.jp/item/<id>）を開いたら、共有ページ（/e/<id>）に差し替える
// （2026-11-28 柴野「アプリを入れていない人が、いいねや通知を使えちゃうと変」。X に /item/ のリンクを載せていた）。
// 共有ページは押せる物を減らし、アプリへ案内する。アプリ（Android・iOS）と、案内を終えた Web の人は今までどおり
const itemLink = /^\/item\/([^/]+)\/?$/.exec(window.location.pathname);
if (
  itemLink &&
  !Capacitor.isNativePlatform() &&
  SHOW_ONBOARDING && !localStorage.getItem(ONBOARDING_KEY)
) {
  window.history.replaceState(null, '', `/e/${itemLink[1]}`);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    {/* Web（ブラウザ）アクセスのみ計測。ネイティブアプリでは送らない */}
    {!Capacitor.isNativePlatform() && <Analytics />}
  </StrictMode>
);
