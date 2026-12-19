import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { X } from 'lucide-react';
import { useBackToClose } from '../../lib/backStack';
import { haptic } from '../../lib/haptics';
import { autoCut, canAutoCut, dieCut, lassoCut, readPhoto } from '../../lib/stickers';
import { useToast } from '../ui/Toast';

/** 写真から1つ切り抜く画面。アプリでは物を押すだけ、使えない端末では指で囲む */
export default function Cutter({ src, onDone, onClose }: { src: string; onDone: (cut: HTMLCanvasElement) => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [auto, setAuto] = useState(false);
  const [trace, setTrace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cut, setCut] = useState<{ canvas: HTMLCanvasElement; url: string } | null>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const path = useRef<[number, number][]>([]);
  useBackToClose(true, onClose);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Android は切り抜きの部品が後から入る。入るまでは指で囲み、入ったら「押して選ぶ」を出す
    const look = (first: boolean) => void canAutoCut().then((ok) => {
      if (!live) return;
      setAuto(ok); if (first) setTrace(!ok);
      if (!ok && Capacitor.isPluginAvailable('FanCutout')) timer = setTimeout(() => look(false), 4000);
    });
    look(true);
    readPhoto(src).then((c) => { if (live) setPhoto(c); }, () => { if (live) { toast('この写真は使えませんでした。別の写真でお試しください', 'error'); onClose(); } });
    return () => { live = false; clearTimeout(timer); };
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  const draw = () => {
    const c = view.current, g = c?.getContext('2d');
    if (!c || !g || !photo) return;
    g.clearRect(0, 0, c.width, c.height); g.drawImage(photo, 0, 0);
    const p = path.current;
    if (p.length < 2) return;
    const unit = photo.width / Math.max(1, c.getBoundingClientRect().width);
    g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 6 * unit; g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 3 * unit; g.stroke();
  };
  useEffect(() => { path.current = []; draw(); }, [photo, cut, trace]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = (c: HTMLCanvasElement) => { const d = dieCut(c); haptic.success(); setCut({ canvas: d, url: d.toDataURL('image/png') }); };
  const at = (e: PointerEvent): [number, number] => {
    const r = view.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * photo!.width, Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * photo!.height];
  };
  const down = (e: PointerEvent) => { if (!photo || busy || !trace || !e.isPrimary) return; view.current!.setPointerCapture(e.pointerId); path.current = [at(e)]; draw(); };
  const move = (e: PointerEvent) => { if (!trace || !e.isPrimary || !path.current.length) return; path.current.push(at(e)); draw(); };
  const up = (e: PointerEvent) => {
    if (!photo || !trace || !e.isPrimary || !path.current.length) return;
    const c = lassoCut(photo, path.current);
    path.current = []; draw();
    if (c) show(c);
  };
  const tap = async (e: PointerEvent) => {
    if (!photo || trace || busy) return;
    const [x, y] = at(e);
    setBusy(true);
    try { show(await autoCut(photo, [x / photo.width, y / photo.height])); }
    catch (err) {
      const none = (err as { code?: string })?.code === 'NO_SUBJECT';
      toast(none ? 'ここでは切り抜けませんでした。指で囲んでください' : '自動の切り抜きを準備中です。指で囲んでください');
      setTrace(true);
    } finally { setBusy(false); }
  };
  const paste = async () => {
    if (!cut || busy) return;
    setBusy(true);
    try { await onDone(cut.canvas); } catch { toast('保存できませんでした。端末の空き容量を確かめてください', 'error'); } finally { setBusy(false); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="ステッカーを作る" className="fixed inset-0 z-[400] flex flex-col" style={{ backgroundColor: '#17181b', color: '#fff', paddingTop: 'var(--sat)', paddingBottom: 'calc(var(--sab, env(safe-area-inset-bottom)) + 16px)' }}>
      <div className="flex items-center px-2 h-[52px] shrink-0">
        <button onClick={onClose} aria-label="閉じる" className="pressable tap-44 p-2.5"><X size={22} /></button>
        <p className="flex-1 text-center text-[15px] font-bold pr-11">{cut ? '' : trace ? '指で囲む' : '切り抜く物を押す'}</p>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-4">
        {cut ? <img src={cut.url} alt="切り抜いたステッカー" className="max-w-[76%] max-h-[76%] object-contain" style={{ filter: 'drop-shadow(0 2px 5px rgba(0,0,0,.5))' }} />
          : photo && <canvas ref={view} width={photo.width} height={photo.height} className="max-w-full max-h-full rounded-[12px]" style={{ touchAction: 'none', opacity: busy ? 0.5 : 1 }}
            onPointerDown={down} onPointerMove={move} onPointerCancel={() => { path.current = []; draw(); }} onPointerUp={(e) => { if (trace) up(e); else void tap(e); }} />}
      </div>
      <div className="px-4 shrink-0 flex gap-3 min-h-[52px]">
        {cut ? (
          <>
            <button onClick={() => { haptic.select(); setCut(null); }} className="pressable flex-1 h-[52px] rounded-full text-[15px] font-bold" style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.35)' }}>やり直す</button>
            <button onClick={() => void paste()} disabled={busy} className="pressable flex-1 h-[52px] rounded-full text-[15px] font-bold disabled:opacity-50" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>貼る</button>
          </>
        ) : auto && (
          <button onClick={() => { haptic.select(); setTrace(!trace); }} className="pressable mx-auto h-[44px] px-5 rounded-full text-[15px] font-bold" style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.35)' }}>{trace ? '押して選ぶ' : '指で囲む'}</button>
        )}
      </div>
    </div>
  );
}
