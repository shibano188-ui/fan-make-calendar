import type { Ref } from 'react';
import { Heart, Undo2, X } from 'lucide-react';

// 1枚ずつ払うカードの、ホーム（SwipeCards）とおまかせ（autoadd/CandidateDeck）で同じにする部分（2026-12-28 に分けた）

/** 下に見えている次のカードの大きさと、下へずらす量 */
export const UNDER_SCALE = 0.94;
export const UNDER_DROP = 14;
/** ここまで引いたら、離すと決まる。w はカードの幅 */
export const swipeThreshold = (w: number) => Math.min(w * 0.32, 130);

/** 引いている間だけ、引いた向きの印が浮かぶ（濃さは引いた量。カードを動かす側が --like・--pass を入れる） */
export function SwipeMarks() {
  return (
    <>
      <span aria-hidden className="absolute inset-0 flex items-center justify-center pointer-events-none"
        style={{ opacity: 'var(--like, 0)', transform: 'scale(calc(0.7 + 0.3 * var(--like, 0)))' }}>
        <span className="w-[76px] h-[76px] rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          <Heart size={38} fill="currentColor" />
        </span>
      </span>
      <span aria-hidden className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none"
        style={{ opacity: 'var(--pass, 0)', transform: 'scale(calc(0.7 + 0.3 * var(--pass, 0)))' }}>
        <span className="w-[76px] h-[76px] rounded-full flex items-center justify-center text-white" style={{ backgroundColor: 'rgba(0,0,0,0.72)' }}>
          <X size={38} />
        </span>
        <span className="px-2.5 py-1 rounded-full text-[13px] font-bold text-white" style={{ backgroundColor: 'rgba(0,0,0,0.72)' }}>スキップ</span>
      </span>
    </>
  );
}

/** 払う代わりに押せるボタン。♡ だけ目立たせる */
export function DeckButtons({ onPass, onUndo, onLike, canUndo, liked, pulse, heartRef, tour }: {
  onPass: () => void; onUndo: () => void; onLike: () => void; canUndo: boolean;
  /** いま一番上の予定が ♡ 済みか */
  liked: boolean;
  /** 決まった側のボタンを一瞬はずませる */
  pulse: { dir: 1 | -1; n: number } | null;
  heartRef: Ref<HTMLButtonElement>;
  /** 案内・ヒントが指すための目印（♡ のボタンに付ける） */
  tour?: string;
}) {
  return (
    <>
      <div className="flex flex-col items-center gap-1.5">
        <button onClick={onPass} aria-label="スキップ"
          className="pressable w-[60px] h-[60px] rounded-full flex items-center justify-center border border-subtle" style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <span key={pulse?.dir === -1 ? pulse.n : 0} className="flex" style={pulse?.dir === -1 ? { animation: 'countPop .3s ease' } : undefined}><X size={28} /></span>
        </button>
        <span className="text-[11px] text-label-secondary leading-none">スキップ</span>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <button onClick={onUndo} disabled={!canUndo} aria-label="戻す"
          className="pressable w-11 h-11 rounded-full flex items-center justify-center border border-subtle disabled:opacity-[0.35]" style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <Undo2 size={20} />
        </button>
        <span className="text-[11px] text-label-secondary leading-none" style={!canUndo ? { opacity: 0.35 } : undefined}>戻す</span>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <button ref={heartRef} onClick={onLike} aria-label="いいね" aria-pressed={liked} data-tour={tour}
          className="pressable w-[60px] h-[60px] rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          <span key={pulse?.dir === 1 ? pulse.n : 0} className="flex" style={pulse?.dir === 1 ? { animation: 'countPop .3s ease' } : undefined}>
            <Heart size={28} fill={liked || pulse?.dir === 1 ? 'currentColor' : 'none'} />
          </span>
        </button>
        <span className="text-[11px] text-label-secondary leading-none">いいね</span>
      </div>
    </>
  );
}
