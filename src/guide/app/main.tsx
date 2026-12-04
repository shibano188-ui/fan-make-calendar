// ⚠️ 1行目に置く。アプリの部品が localStorage を読む前に、メモリだけのものへ置き換える（memoryStorage.ts）
import { storageShim } from '../memoryStorage';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EyeOff, Heart } from 'lucide-react';
import '@fontsource/outfit/latin-700.css';
import '@fontsource/outfit/latin-800.css';
import '../../index.css';
import '../../design/skins.css';
import { applySettingsToCSS, loadCalendarSettings } from '../../contexts/ThemeContext';
import { ToastProvider, useToast } from '../../components/ui/Toast';
import SwipeRow from '../../components/ui/SwipeRow';
import ItemCard from '../../components/item/ItemCard';
import { sampleNewItems } from '../sample';
import { blocked } from '../stubs/supabase';
import type { CalendarEvent } from '../../types';

// 体験ページの iframe の中（試作: 探すのカードを払うところだけ）。
// 見た目はアプリの既定（設定を何も変えていない人と同じ）。localStorage は空なので既定の値が入る
applySettingsToCSS(loadCalendarSettings(''));

const debug = new URLSearchParams(location.search).has('debug');

function Explore() {
  const toast = useToast();
  const [items, setItems] = useState<CalendarEvent[]>(() => sampleNewItems('推し'));
  const onDismiss = (e: CalendarEvent) => {
    setItems((xs) => xs.filter((x) => x.id !== e.id));
    toast('探すから非表示にしました', 'success', { label: '元に戻す', onClick: () => setItems(sampleNewItems('推し')) });
  };
  return (
    <div>
      <div className="px-4 pb-2 sticky top-0 z-20" style={{ backgroundColor: 'var(--bg-primary)' }}>
        <div className="flex items-center h-11"><h1 className="text-[24px] font-extrabold">探す</h1></div>
      </div>
      <div className="flex flex-col">
        {items.map((e) => (
          <div key={e.id}>
            <SwipeRow label="非表示" icon={<EyeOff size={16} />} color="#8e8e93" onSwipe={() => onDismiss(e)}
              right={{ label: 'カレンダーに追加', icon: <Heart size={16} fill="currentColor" />, color: 'var(--accent-color)', onSwipe: () => toast('カレンダーに追加しました') }}>
              <ItemCard event={e} layout="wide" workColor="var(--accent-color)" />
            </SwipeRow>
          </div>
        ))}
      </div>
    </div>
  );
}

/** ?debug=1 の確認用。置き換え・通信・UA を出す（試作の確認が済んだら外す） */
function DebugPanel() {
  const [, tick] = useState(0);
  useEffect(() => {
    // localStorage に書いて、外枠（本物の localStorage）から見えないかを外枠に確かめてもらう
    try { localStorage.setItem('guide_probe', String(Date.now())); } catch { /* noop */ }
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const res = performance.getEntriesByType('resource').map((r) => r.name)
    .filter((n) => !n.startsWith(location.origin) || n.includes('/api/'));
  const report = { shim: storageShim, blockedCalls: blocked.calls, lastBlocked: blocked.last, external: res };
  useEffect(() => { parent.postMessage({ type: 'guide-debug', report }, location.origin); });
  return (
    <pre className="fixed left-1 right-1 bottom-1 z-[999] text-[10px] leading-tight p-2 rounded whitespace-pre-wrap break-all"
      style={{ background: 'rgba(0,0,0,.8)', color: '#0f0', maxHeight: '40%', overflow: 'auto' }}>
      {JSON.stringify(report, null, 1)}
    </pre>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <Explore />
      {debug && <DebugPanel />}
    </ToastProvider>
  </StrictMode>,
);
