import { useEffect, useState } from 'react';
import { storageShim } from '../memoryStorage';
import { blocked } from '../stubs/supabase';

/** ?debug=1 の確認用。置き換え・通信を出す（実機の確認が済んだら外す） */
export default function DebugPanel() {
  const [, tick] = useState(0);
  useEffect(() => {
    // localStorage に書いて、外枠（本物の localStorage）から見えないかを外枠に確かめてもらう
    try { localStorage.setItem('guide_probe', String(Date.now())); } catch { /* noop */ }
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const external = performance.getEntriesByType('resource').map((r) => r.name)
    .filter((n) => !n.startsWith(location.origin) || n.includes('/api/'));
  const report = { shim: storageShim, blockedCalls: blocked.calls, lastBlocked: blocked.last, external };
  useEffect(() => { parent.postMessage({ type: 'guide-debug', report }, location.origin); });
  return (
    <pre className="fixed left-1 right-1 bottom-1 z-[999] text-[10px] leading-tight p-2 rounded whitespace-pre-wrap break-all pointer-events-none"
      style={{ background: 'rgba(0,0,0,.8)', color: '#0f0', maxHeight: '30%', overflow: 'auto' }}>
      {JSON.stringify(report, null, 1)}
    </pre>
  );
}
