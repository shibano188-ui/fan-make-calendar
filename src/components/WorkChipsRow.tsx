import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronsDown, ChevronsUp } from 'lucide-react';
import type { Work } from '../lib/api';
import { haptic } from '../lib/haptics';
import { useBackToClose } from '../lib/backStack';

// 上部の作品の並び（TimeTree 風）。カレンダーと探すで共通。
// 全部見えている時に押すと、その作品だけにする（もう一度で全部に戻る）。入りきらない分は横にスクロールするか、右端の︾で広げて選ぶ。
// 広げたときは下の中身を縮めず、上に重ねる。ここだけスクロールできる。

/** 札を押した後の、隠す作品の集まり。1作品だけ見るのにほかを1つずつ隠していたので、最初の1回で「その作品だけ」にする（2027-01）。
 *  そこから先は1つずつ: 薄い札は出す・出ている札は隠す・最後の1つなら全部に戻す。
 *  札が全部出たら集まりは空にする（フォローを外して札の無くなった作品が、隠れたまま残らないように） */
export function nextExcluded(excluded: Set<string>, id: string, ids: string[]): Set<string> {
  const shown = ids.filter((x) => !excluded.has(x));
  const next = new Set(excluded);
  if (excluded.has(id)) { next.delete(id); if (!ids.some((x) => next.has(x))) return new Set(); }
  else if (ids.length > 1 && shown.length === ids.length) { for (const x of ids) if (x !== id) next.add(x); }
  else if (shown.length === 1 && excluded.size > 0) return new Set();
  else next.add(id);
  return next;
}

export default function WorkChipsRow({ works, colors, images, excluded, onToggle, onShowAll, trailing }: {
  works: Work[];
  colors: Map<string, string>;
  images: Record<string, string>;
  excluded: Set<string>;
  onToggle: (id: string) => void;
  onShowAll: () => void;
  /** 並びの最後に足すもの（探すの「＋作品」など） */
  trailing?: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Android の戻るで閉じる（前は、ホーム・探す・カレンダー・マイページの上で開いているとアプリごと終わっていた）
  useBackToClose(open, () => setOpen(false));
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    if (open && rowRef.current) setTop(rowRef.current.getBoundingClientRect().top);
  }, [open]);

  const chips = works.map((w) => (
    <WorkChip key={w.id} work={w} color={colors.get(w.id)} image={images[w.id]}
      hidden={excluded.has(w.id)} onClick={() => onToggle(w.id)} />
  ));

  return (
    <>
      <div ref={rowRef} className="flex items-center gap-1 mt-1.5">
        {/* 上下の5は、札の押せる広さ（44）が段の端で切れないぶん。並びの高さは変えない */}
        <div className="flex-1 min-w-0 flex gap-1.5 py-[5px] -my-[5px] overflow-x-auto no-scrollbar overscroll-x-contain">
          {chips}
          {trailing}
        </div>
        <button onClick={() => { haptic.select(); setOpen(true); }} aria-label="作品をすべて表示"
          className="pressable tap-44 flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-label-secondary">
          <ChevronsDown size={18} />
        </button>
      </div>

      {open && createPortal(
        <>
          <div className="fixed inset-0" style={{ zIndex: 90, top, backgroundColor: 'rgba(0,0,0,0.25)' }}
            onClick={() => setOpen(false)} />
          <div className="fixed inset-x-0 max-w-app mx-auto px-3 pt-0.5 pb-3 rounded-b-[16px] shadow-float flex flex-col"
            style={{ zIndex: 91, top, maxHeight: `calc(100dvh - ${top}px - 110px)`, backgroundColor: 'var(--bg-primary)' }}>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {chips}
                {trailing}
              </div>
            </div>
            <div className="flex items-center gap-3 pt-2.5 text-[13px] font-normal">
              {excluded.size > 0 && (
                <button onClick={() => { haptic.select(); onShowAll(); }} className="pressable" style={{ color: 'var(--accent-color)' }}>
                  すべて表示
                </button>
              )}
              <button onClick={() => { haptic.select(); setOpen(false); }} aria-label="閉じる"
                className="pressable tap-44 ml-auto w-7 h-7 rounded-full flex items-center justify-center text-label-secondary">
                <ChevronsUp size={18} />
              </button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/** 作品の並びの1つ。左に作品の画像（無ければ作品カラーの四角）。隠している作品は薄くする */
function WorkChip({ work, color, image, hidden, onClick }: {
  work: Work; color?: string; image?: string; hidden: boolean; onClick: () => void;
}) {
  return (
    <button onClick={onClick} aria-pressed={!hidden} title={work.name}
      // 2026-11-07 デザインの一新: 地の塗りをやめて細い線の輪に。作品の色は小さな丸（画像があれば丸い画像）で
      className="pressable tap-h44 flex-shrink-0 flex items-center gap-1.5 h-[34px] pl-2 pr-3.5 rounded-full max-w-[12rem]"
      style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)', opacity: hidden ? 0.4 : 1 }}>
      {image
        ? <img src={image} alt="" className="w-[22px] h-[22px] rounded-full object-cover flex-shrink-0" />
        : <span aria-hidden className="w-2.5 h-2.5 mx-1 rounded-full flex-shrink-0" style={{ backgroundColor: color ?? 'var(--accent-color)' }} />}
      <span className={`text-[13px] font-bold truncate ${hidden ? 'line-through' : ''}`}>{work.name}</span>
    </button>
  );
}
