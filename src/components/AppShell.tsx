import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import BottomNav from './nav/BottomNav';
import SupportNoticeSheet from './SupportNoticeSheet';
import SurveySheet from './SurveySheet';
import { useNotificationScheduler } from '../hooks/useNotificationScheduler';
import { loadExploreRange } from '../lib/onboardingPreload';
import { loadCachedLarge, EXPLORE_EVENTS_KEY } from '../lib/swrCache';
import { refreshBirthdayMemo } from '../lib/birthdayMemoRefresh';
import { FOLLOWS_EVENT } from '../lib/constants';
import { useAuth } from '../contexts/AuthContext';

// ホーム・探すの全予定の一覧を、起動して少ししたら裏で読んでおく（2026-10-04 柴野「カレンダーを開いている間に読み込んでおく」）。
// アプリはカレンダーで起動するので、今まではホーム・探すを開いた時点で初めて数秒の取得が始まっていた。
// 前回の一覧を IndexedDB からメモリへ上げ、続けて最新を取る（api 側が2分覚えているので、画面を開いても取り直さない）。
// カレンダーの読み込みと取り合わないよう、少し待ってから始める
const PREFETCH_DELAY_MS = 800;

/** 新IAの共通シェル。コンテンツ(Outlet) + 下部ナビ。 */
export default function AppShell() {
  useNotificationScheduler();
  useEffect(() => {
    const t = setTimeout(() => {
      void loadCachedLarge(EXPLORE_EVENTS_KEY).then(() => loadExploreRange());
      void import('../pages/AutoAdd').catch(() => {});
      void import('../pages/Explore').catch(() => {});
      void import('../pages/Home').catch(() => {});
    }, PREFETCH_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  // ロード画面の誕生日の控え。どのタブから始めても1日1回作る。最初の案内で作品を選んだら、その作品で作り直す
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (authLoading) return;
    const make = () => { void refreshBirthdayMemo(userId).catch(() => { /* 次の起動でまた */ }); };
    const t = setTimeout(make, PREFETCH_DELAY_MS + 200);
    window.addEventListener(FOLLOWS_EVENT, make);
    return () => { clearTimeout(t); window.removeEventListener(FOLLOWS_EVENT, make); };
  }, [authLoading, userId]);
  return (
    <div className="min-h-[100dvh]" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app min-h-[100dvh] flex flex-col">
        {/* 下端は浮遊バーの下をコンテンツが流れる。バー高さ+余白ぶんの逃げを確保 */}
        <main className="flex-1 pb-24">
          <Outlet />
        </main>
        <BottomNav />
        {/* 運営からのお知らせ（問い合わせへの返事など）を、開いたときに1回だけカードで出す */}
        <SupportNoticeSheet />
        {/* アンケートの案内 */}
        <SurveySheet />
      </div>
    </div>
  );
}
