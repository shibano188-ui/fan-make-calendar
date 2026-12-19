import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { X } from 'lucide-react';
import { useBackToClose } from '../../lib/backStack';
import { haptic } from '../../lib/haptics';

// ウィジェットの背景に使う範囲を選ぶ画面（2026-12-20 柴野「写真を敷いたとき、どの領域を使うか選べない」）。
// 正方形の枠の中で、写真を指で動かす・2本の指で広げる。枠は小さいウィジェット・カレンダー・目安の形。
// 横長のウィジェット（締切）は枠の真ん中の帯だけが出るので、点線で重ねて見せる。
// 選んだ範囲だけを切って返す。ネイティブ側は受け取った写真を枠の真ん中で切るので、選んだ所がそのまま真ん中に来る。

/** 返す画像の一辺（px）。大きいウィジェット（iPhone で約 1100px）でもぼけない大きさ */
const OUT = 1200;
/** 横長のウィジェットの縦横比（iPhone の中の大きさ 338×158 ≒ Android の 4×2） */
const WIDE = 158 / 338;
/** 広げられる上限（枠いっぱいの何倍まで） */
const MAX_ZOOM = 5;

type View = { s: number; x: number; y: number };

export default function PhotoFrame({ src, onDone, onClose }: { src: string; onDone: (dataUrl: string) => void; onClose: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [size, setSize] = useState(0);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number; cx: number; cy: number; v: View } | null>(null);
  useBackToClose(true, onClose);

  useEffect(() => {
    let live = true;
    const i = new Image();
    i.src = src;
    i.decode().then(() => { if (live) setImg(i); }, () => { if (live) onClose(); });
    return () => { live = false; };
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  // 枠の一辺は画面の幅と高さに合わせる
  useEffect(() => {
    const fit = () => { const r = box.current?.getBoundingClientRect(); if (r) setSize(Math.floor(Math.min(r.width - 48, r.height - 48, 420))); };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  /** 枠いっぱいになる倍率（これより小さくはしない＝枠に空きを作らない） */
  const cover = img && size ? Math.max(size / img.naturalWidth, size / img.naturalHeight) : 1;
  /** 枠から写真がはみ出さないように、位置と倍率を収める */
  const clamp = (v: View): View => {
    if (!img) return v;
    const s = Math.min(cover * MAX_ZOOM, Math.max(cover, v.s));
    const w = img.naturalWidth * s, h = img.naturalHeight * s;
    return { s, x: Math.min(0, Math.max(size - w, v.x)), y: Math.min(0, Math.max(size - h, v.y)) };
  };
  // 写真か枠が変わったら、真ん中で枠いっぱいにする
  useEffect(() => {
    if (!img || !size) return;
    setView({ s: cover, x: (size - img.naturalWidth * cover) / 2, y: (size - img.naturalHeight * cover) / 2 });
  }, [img, size]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 枠の中の点 (cx, cy) を動かさずに、倍率を s にする */
  const zoomAt = (v: View, s: number, cx: number, cy: number): View => {
    const k = s / v.s;
    return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.querySelector('[data-frame]')!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const down = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, local(e));
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, v: view };
    }
  };
  const move = (e: PointerEvent) => {
    const before = pts.current.get(e.pointerId);
    if (!before) return;
    const now = local(e);
    pts.current.set(e.pointerId, now);
    if (pts.current.size >= 2 && pinch.current) {
      const [a, b] = [...pts.current.values()];
      const p = pinch.current;
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const z = zoomAt(p.v, p.s * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, p.d)), p.cx, p.cy);
      setView(clamp({ ...z, x: z.x + cx - p.cx, y: z.y + cy - p.cy }));
    } else if (pts.current.size === 1) {
      setView((v) => clamp({ ...v, x: v.x + now.x - before.x, y: v.y + now.y - before.y }));
    }
  };
  const up = (e: PointerEvent) => {
    pts.current.delete(e.pointerId);
    pinch.current = null;
  };
  const wheel = (e: WheelEvent) => {
    const p = local(e);
    setView((v) => clamp(zoomAt(v, v.s * Math.exp(-e.deltaY / 400), p.x, p.y)));
  };

  const done = () => {
    if (!img) return;
    // 枠に入っている写真の範囲（写真の画素で）。元の写真より大きくはしない
    const side = size / view.s;
    const out = Math.max(1, Math.round(Math.min(OUT, side)));
    const c = document.createElement('canvas');
    c.width = c.height = out;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, out, out);   // 透明な PNG の下が黒くならないように
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, -view.x / view.s, -view.y / view.s, side, side, 0, 0, out, out);
    haptic.success();
    onDone(c.toDataURL('image/jpeg', 0.9));
  };

  const band = size * WIDE;
  return (
    <div role="dialog" aria-modal="true" aria-label="写真の範囲を選ぶ" className="fixed inset-0 z-[400] flex flex-col" style={{ backgroundColor: '#17181b', color: '#fff', paddingTop: 'var(--sat)', paddingBottom: 'calc(var(--sab, env(safe-area-inset-bottom)) + 16px)' }}>
      <div className="flex items-center px-2 h-[52px] shrink-0">
        <button onClick={onClose} aria-label="閉じる" className="pressable tap-44 p-2.5"><X size={22} /></button>
        <p className="flex-1 text-center text-[15px] font-bold pr-11">範囲を選ぶ</p>
      </div>
      <div ref={box} className="flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        {img && size > 0 && (
          <div data-frame className="relative" style={{ width: size, height: size, touchAction: 'none' }}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
            {/* 枠の外も薄く見せる（どこまで動かせるか分かるように） */}
            <img src={src} alt="" draggable={false} className="absolute max-w-none select-none pointer-events-none"
              style={{ left: view.x, top: view.y, width: img.naturalWidth * view.s, height: img.naturalHeight * view.s }} />
            <div className="absolute inset-0 pointer-events-none rounded-[22px]" style={{ boxShadow: '0 0 0 9999px rgba(23,24,27,.72), inset 0 0 0 2px #fff' }} />
            <div className="absolute inset-x-0 pointer-events-none" style={{ top: (size - band) / 2, height: band, border: '1.5px dashed rgba(255,255,255,.85)', borderLeft: 0, borderRight: 0 }} />
            <span className="absolute left-3 pointer-events-none text-[12px] font-bold" style={{ top: (size - band) / 2 + 6, textShadow: '0 1px 3px rgba(0,0,0,.7)' }}>横長のウィジェット</span>
          </div>
        )}
      </div>
      <p className="px-6 pb-3 text-center text-[13px]" style={{ color: 'rgba(255,255,255,.7)' }}>指で動かす・2本の指で広げる</p>
      <div className="px-4 shrink-0 flex gap-3">
        <button onClick={onClose} className="pressable flex-1 h-[52px] rounded-full text-[15px] font-bold" style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.35)' }}>やめる</button>
        <button onClick={done} disabled={!img || !size} className="pressable flex-1 h-[52px] rounded-full text-[15px] font-bold disabled:opacity-50" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>この範囲にする</button>
      </div>
    </div>
  );
}
