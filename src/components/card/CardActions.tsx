import { useState } from 'react';
import { canShareImage } from '../../lib/shareImage';
import { keepCard, shareCard } from '../../lib/card/share';
import type { Art } from '../../lib/card/types';
import { haptic } from '../../lib/haptics';

/** 絵の下の操作。主役は絵なので、枠も色も付けず字だけにする */
export default function CardActions({ art, blob, from, onBefore, children }: { art: Art | null; blob: Blob | null; from: string; onBefore?: () => void; children?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const run = (f: typeof shareCard) => async () => {
    if (!art || !blob || busy) return;
    haptic.select(); setBusy(true); onBefore?.();
    try { await f(art, blob, from); } finally { setBusy(false); }
  };
  const cls = 'pressable tap-44 py-2 text-[15px] font-bold disabled:opacity-40';
  // 画像を渡す部品が無い古いアプリでは出さない（Matome と同じ）
  if (!canShareImage()) return <div className="text-center">{children}<p className="pt-1 text-[13px] text-label-secondary">アプリを最新にすると、ここから共有・保存できます</p></div>;
  return (
    <div className="flex items-center justify-center gap-9">
      {children}
      <button data-hint={from === 'mypage' ? 'my-card-share' : undefined} onClick={run(shareCard)} disabled={!blob || busy} className={cls}>X で共有</button>
      {from !== 'mypage' && <button onClick={run(keepCard)} disabled={!blob || busy} className={`${cls} text-label-secondary`}>画像を保存</button>}
    </div>
  );
}
