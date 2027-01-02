import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

// 最初の案内の吹き出しと暗い幕。本物の画面の段（OnboardingTour）と、画面いっぱいの段（OnboardingRule・OnboardingCards）で
// 同じ見た目を使う（前半と後半が、ひと続きの案内に見えるように）

// 後ろの見出し・検索欄が透けて読めない濃さにする（薄いと「後ろが見えていてダサい」）
export const DIM = 'rgba(0,0,0,0.8)';

export type Rect = { top: number; left: number; width: number; height: number };

/** 目印の要素の位置を毎フレーム追う（シートが下から出てくる・スクロールする・画像で高さが変わる） */
export function useRect(find: () => Element | null): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const el = find();
      const r = el?.getBoundingClientRect();
      const next = r && r.width > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      const key = next ? `${Math.round(next.top)},${Math.round(next.left)},${Math.round(next.width)},${Math.round(next.height)}` : '';
      if (key !== last) { last = key; setRect(next); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [find]);
  return rect;
}

const roundRect = ({ top, left, width, height }: Rect, r: number): string =>
  `M${left + r} ${top}h${width - r * 2}a${r} ${r} 0 0 1 ${r} ${r}v${height - r * 2}a${r} ${r} 0 0 1 ${-r} ${r}h${r * 2 - width}a${r} ${r} 0 0 1 ${-r} ${-r}v${r * 2 - height}a${r} ${r} 0 0 1 ${r} ${-r}z`;

/** 暗い幕。hole だけ明るく抜く（抜いた穴のまわりを大きな影で塗る。影は指を通すので、4枚で止める）。
 *  block なら、抜いた所も押させない。also … もう1か所明るく抜く（抜くだけで押せない。影では2つ抜けないので、幕を絵で描く） */
export function Spotlight({ hole, radius = 12, block, also }: { hole: Rect; radius?: number; block?: boolean; also?: Rect | null }) {
  return (
    <>
      {also ? (
        <svg className="absolute inset-0 w-full h-full" aria-hidden>
          <path fillRule="evenodd" fill={DIM} d={`M0 0H${window.innerWidth}V${window.innerHeight}H0Z${roundRect(hole, radius)}${roundRect(also, radius)}`} />
        </svg>
      ) : <div className="absolute" style={{ ...hole, borderRadius: radius, boxShadow: `0 0 0 200vmax ${DIM}`, transition: 'all 0.25s ease' }} />}
      <div className="absolute inset-x-0 top-0 pointer-events-auto" style={{ height: Math.max(hole.top, 0) }} />
      <div className="absolute inset-x-0 bottom-0 pointer-events-auto" style={{ top: hole.top + hole.height }} />
      <div className="absolute left-0 pointer-events-auto" style={{ top: hole.top, height: hole.height, width: Math.max(hole.left, 0) }} />
      <div className="absolute right-0 pointer-events-auto" style={{ top: hole.top, height: hole.height, left: hole.left + hole.width }} />
      {block && <div className="absolute pointer-events-auto" style={hole} />}
    </>
  );
}

/** 案内の吹き出し。アプリの部品と見間違えないよう、暗い地に白い文字で出す */
export default function TourBubble({ icon: Icon, title, body, arrow, arrowX, onNext }: {
  icon: LucideIcon; title: ReactNode; body?: ReactNode; arrow?: 'up' | 'down'; arrowX?: number; onNext?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // 矢印は目印の真上（真下）に。吹き出しの端からはみ出さないように寄せる
  const [left, setLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || arrowX === undefined) { setLeft(null); return; }
    setLeft(Math.min(Math.max(arrowX - r.left, 24), r.width - 24));
  }, [arrowX]);
  const tip = (dir: 'up' | 'down') => (
    <div className="absolute w-3.5 h-3.5 rotate-45"
      style={{
        backgroundColor: 'var(--label-primary)',
        left: (left ?? 0) - 7,
        visibility: left === null && arrowX !== undefined ? 'hidden' : 'visible',
        ...(dir === 'down' ? { bottom: -6 } : { top: -6 }),
        ...(left === null && arrowX === undefined ? { left: 'calc(50% - 7px)' } : {}),
      }} />
  );
  return (
    <div ref={ref} data-tour-bubble className="pointer-events-auto relative rounded-[16px] px-4 py-3.5 shadow-float"
      style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'tourBubbleIn 0.35s cubic-bezier(0.32,0.72,0,1) both' }}>
      {arrow === 'up' && tip('up')}
      <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: 'var(--accent-color)' }}>
        <Icon size={20} style={{ color: 'var(--accent-on)' }} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[15px] font-bold leading-snug">{title}</p>
        {body && <p className="text-[13px] leading-snug mt-0.5" style={{ opacity: 0.75 }}>{body}</p>}
      </div>
      </div>
      {/* 「次へ」は文の下に置く（横に並べると文が細切れに折り返す） */}
      {onNext && (
        <div className="flex justify-end mt-2.5">
          <button onClick={onNext}
            className="pressable px-5 py-2 rounded-full text-[13px] font-bold"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
            次へ
          </button>
        </div>
      )}
      {arrow === 'down' && tip('down')}
    </div>
  );
}
