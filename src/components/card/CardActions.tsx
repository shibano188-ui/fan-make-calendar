import { useState } from 'react';
import { canShareImage } from '../../lib/shareImage';
import { cardImage, type CardLook } from '../../lib/card';
import { keepCard, shareCard } from '../../lib/card/share';
import type { Art } from '../../lib/card/types';
import { haptic } from '../../lib/haptics';
import { LAB } from '../../lib/lab';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/Toast';

const PILL = 'pressable rounded-full px-5 h-11 text-[15px] font-bold whitespace-nowrap disabled:opacity-40';
/** 副のボタン（線だけ） */
export function SubButton(p: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...p} className={PILL} style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)', color: 'var(--label-primary)' }} />;
}

/** 絵の下の操作。主役は絵なので、横いっぱいにはしない */
export default function CardActions({ art, look, ready, from, onBefore, buy, children }: { art: Art | null; look: CardLook; ready: boolean; from: string; onBefore?: () => void; buy?: { price: number; onBuy: () => void }; children?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast(), confirm = useConfirm();
  const run = (f: typeof shareCard) => async () => {
    if (!art || !ready || busy) return;
    haptic.select(); setBusy(true); onBefore?.();
    try {
      // 直した直後に押しても、前の絵を渡さない（描き終わっていれば、すぐ返る）
      const blob = await cardImage(art, look, from === 'mypage').catch(() => null);
      if (blob) await f(art, blob, from, { toast, confirm }); else toast('画像を作れませんでした。通信を確かめてください', 'error');
    } finally { setBusy(false); }
  };
  // 買っていない色を試している間は、共有と保存の代わりにこれ1つ
  if (LAB && buy) return (
    <div className="flex justify-center"><button onClick={buy.onBuy} className={PILL} style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>¥{buy.price}で使う</button></div>
  );
  // 画像を渡す部品が無い古いアプリでは出さない（Matome と同じ）
  if (!canShareImage()) return <div className="text-center">{children}<p className="pt-1 text-[13px] text-label-secondary">アプリを最新にすると、ここから共有・保存できます</p></div>;
  // マイページでは字だけ（2026-12-27 柴野「ボタンが目立ちすぎる」）。作る画面はボタン
  if (from === 'mypage') return (
    <div className="flex items-center justify-center gap-7">
      {children}
      <button data-hint="my-card-share" onClick={run(shareCard)} disabled={!ready || busy} className="pressable tap-44 py-2 text-[15px] font-bold disabled:opacity-40">X で共有</button>
    </div>
  );
  return (
    <div className="flex items-center justify-center gap-2">
      <button onClick={run(shareCard)} disabled={!ready || busy} className={PILL}
        style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>X で共有</button>
      <SubButton onClick={run(keepCard)} disabled={!ready || busy}>画像を保存</SubButton>
      {children}
    </div>
  );
}
