import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, ImagePlus, Shuffle, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import Cutter from '../components/stickers/Cutter';
import { haptic } from '../lib/haptics';
import { logMoment } from '../lib/screenLog';
import { todayStr } from '../design/tokens';
import { loadSaved, peekSaved } from '../lib/savedStore';
import { hasNativePhotoPicker, pickPhoto } from '../lib/pickPhoto';
import { canShareImage, saveImage } from '../lib/shareImage';
import { boardMode, pinWidget, sendBoard, syncWidget, widgetItems, widgetState, type WidgetState } from '../lib/widget';
import { BOARDS, LIDS, addSticker, canAutoCut, drawPlate, isDarkLid, layout, loadBoardConf, loadStickers, removeSticker, renderBoard, saveBoardConf, type BoardConf, type BoardSize, type Sticker } from '../lib/stickers';
import type { CalendarEvent } from '../types';

// ステッカーのボード（2026-12-17）。自分の写真を切り抜いて、天板いっぱいに貼る。予定は白い札に載る。
// 出来たボードは、ホーム画面のウィジェット（小・中・大）と、ロック画面の壁紙になる

const SIZES: [BoardSize, string][] = [['S', '小'], ['M', '中'], ['L', '大'], ['K', '壁紙']];
const line = 'inset 0 0 0 1px var(--border-default)';

function Pick<T extends string>({ label, list, value, onPick }: { label: string; list: [T, string][]; value: T; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex p-1 rounded-[14px]" style={{ backgroundColor: 'var(--bg-secondary)' }}>
      {list.map(([v, name]) => (
        <button key={v} role="radio" aria-checked={value === v} onClick={() => { haptic.select(); onPick(v); }}
          className="flex-1 h-10 rounded-[10px] text-[13px] font-bold" style={value === v ? { backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' } : undefined}>{name}</button>
      ))}
    </div>
  );
}

export default function Stickers() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const today = todayStr();
  const [events, setEvents] = useState<CalendarEvent[]>(() => (user && peekSaved(user.id)) || []);
  const [list, setList] = useState<Sticker[] | null>(null);
  const [conf, setConf] = useState<BoardConf>(loadBoardConf);
  const [size, setSize] = useState<BoardSize>('L');
  const [state, setState] = useState<WidgetState | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const view = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (user) loadSaved(user.id).then(setEvents).catch(() => {}); }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void canAutoCut(); }, []);   // Android: 切り抜きの部品を入れる要求を、写真を選ぶ前に出しておく
  useEffect(() => { loadStickers().then(setList, () => setList([])); }, []);
  useEffect(() => {
    const read = () => { if (document.visibilityState === 'visible') void widgetState().then(setState); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);

  const items = useMemo(() => widgetItems(events, today), [events, today]);
  const mode = boardMode(conf, !items.length);
  const on = useMemo(() => (list ?? []).filter((s) => !conf.off.includes(s.id)), [list, conf.off]);

  // 見本を描く
  const B = BOARDS[size];
  useEffect(() => {
    if (!list) return;
    let live = true;
    void (async () => {
      const c = await renderBoard(on, await layout(on, size, mode, conf.seed), size, conf.lid);
      await document.fonts?.ready;
      if (!live || !view.current) return;
      drawPlate(c, size, mode, items, today);
      view.current.width = c.width; view.current.height = c.height;
      view.current.getContext('2d')!.drawImage(c, 0, 0);
    })().catch(() => {});
    return () => { live = false; };
  }, [list, on, size, conf, mode, items, today]);

  // ウィジェットへ渡す。続けて変えている間は待つ
  const changed = useRef(false);
  useEffect(() => {
    if (!list || !changed.current) return;
    const t = setTimeout(() => {
      syncWidget(events);
      sendBoard(on, conf, !items.length).catch(() => toast('ウィジェットに反映できませんでした。もう一度お試しください', 'error'));
    }, 700);
    return () => clearTimeout(t);
  }, [list, on, conf]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (part: Partial<BoardConf>) => { changed.current = true; const next = { ...conf, ...part }; setConf(next); saveBoardConf(next); };
  const choose = async () => {
    haptic.select();
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    const r = await pickPhoto();
    if (r.status === 'picked') setSrc(r.dataUrl);
    else if (r.status === 'denied') toast('写真が許可されていません。端末の設定から許可してください', 'error');
  };
  const add = async (cut: HTMLCanvasElement) => {
    const s = await addSticker(cut);
    changed.current = true; setList([...(list ?? []), s]); setSrc(null); logMoment('/sticker/add');
  };
  const drop = async (s: Sticker) => {
    haptic.select();
    try { await removeSticker(s.id); } catch { toast('消せませんでした。もう一度お試しください', 'error'); return; }
    const rest = (list ?? []).filter((x) => x.id !== s.id);
    setList(rest); change({ off: conf.off.filter((x) => x !== s.id) });
    if (!rest.length) setEdit(false);
  };
  const wallpaper = async () => {
    haptic.select();
    const c = await renderBoard(on, await layout(on, 'K', mode, conf.seed), 'K', conf.lid);
    drawPlate(c, 'K', mode, items, today);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    if (!blob) { toast('画像を作れませんでした', 'error'); return; }
    logMoment('/sticker/wallpaper');
    if ((await saveImage(blob, 'fanhive-wallpaper.png')) === 'saved') toast('保存しました');
  };
  const place = async () => { haptic.select(); logMoment('/widget/pin/board'); if (!(await pinWidget('board'))) toast('ホーム画面の長押しから「ウィジェット」を選んでください'); };

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app">
        <div className="sticky top-0 z-20 flex items-center gap-1 px-2 py-2 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
          <button onClick={() => { haptic.select(); navigate(-1); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
          <span className="text-[17px] font-bold flex-1">ステッカーボード</span>
        </div>

        <div className="px-4 pb-12">
          <div className="pt-3"><Pick label="大きさ" list={SIZES} value={size} onPick={setSize} /></div>
          <div className="relative mt-4 flex items-center justify-center" style={{ height: 372 }}>
            <canvas ref={view} role="img" aria-label="ボードの見本" className="max-w-full max-h-full" style={{ aspectRatio: `${B.w} / ${B.h}`, width: size === 'K' ? undefined : B.w, height: size === 'K' ? '100%' : undefined, borderRadius: 24, boxShadow: '0 1px 2px rgba(0,0,0,.14), 0 8px 24px rgba(0,0,0,.14)' }} />
            {list?.length === 0 && size === 'L' && <p className="absolute inset-x-0 top-[68px] text-center text-[15px] font-bold leading-relaxed" style={{ color: isDarkLid(conf.lid) ? 'rgba(255,255,255,.8)' : 'rgba(0,0,0,.55)' }}>グッズの写真を切り抜いて<br />ここに貼る</p>}
          </div>

          <div className="mt-5 flex gap-2.5">
            <button onClick={() => void choose()} className="pressable flex-1 h-[52px] rounded-full flex items-center justify-center gap-2 text-[15px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}><ImagePlus size={19} aria-hidden />ステッカーを追加</button>
            {on.length > 1 && <button onClick={() => { haptic.select(); change({ seed: conf.seed + 1 }); }} className="pressable h-[52px] px-5 rounded-full flex items-center gap-2 text-[15px] font-bold" style={{ boxShadow: line }}><Shuffle size={17} aria-hidden />並べ直す</button>}
          </div>
          {size === 'K'
            ? on.length > 0 && canShareImage() && <button onClick={() => void wallpaper()} className="pressable mt-2.5 w-full h-[48px] rounded-full text-[15px] font-bold" style={{ boxShadow: line }}>壁紙を保存</button>
            : state?.hasBoard !== undefined && on.length > 0 && (state.installed.includes('board')
              ? <p className="mt-3 flex items-center justify-center gap-1 text-[13px] font-bold text-label-secondary"><Check size={15} aria-hidden />ホーム画面に配置済み</p>
              : state.canPin && <button onClick={() => void place()} className="pressable mt-2.5 w-full h-[48px] rounded-full text-[15px] font-bold" style={{ boxShadow: line }}>ホーム画面に置く</button>)}

          {!!list?.length && (
            <section className="mt-7">
              <div className="flex items-center min-h-[36px]">
                <h2 className="flex-1 text-[17px] font-extrabold">ステッカー<span className="num ml-1.5 text-[15px] text-label-secondary">{list.length}</span></h2>
                <button onClick={() => { haptic.select(); setEdit(!edit); }} className="pressable tap-44 text-[13px] font-bold text-label-secondary">{edit ? '完了' : '消す'}</button>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2.5">
                {[...list].reverse().map((s, i) => {
                  const used = !conf.off.includes(s.id);
                  return (
                    <button key={s.id} aria-label={edit ? `ステッカー${list.length - i}を消す` : `ステッカー${list.length - i}`} aria-pressed={edit ? undefined : used}
                      onClick={() => { if (edit) { void drop(s); return; } haptic.select(); change({ off: used ? [...conf.off, s.id] : conf.off.filter((x) => x !== s.id) }); }}
                      className="pressable relative aspect-square rounded-[16px] p-2" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                      <img src={s.url} alt="" className="w-full h-full object-contain" style={{ opacity: used || edit ? 1 : 0.3, filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,.3))' }} />
                      {(edit || used) && (
                        <span className="absolute top-1 right-1 w-[20px] h-[20px] rounded-full flex items-center justify-center" style={{ backgroundColor: edit ? 'var(--color-destructive)' : 'var(--label-primary)', color: edit ? '#fff' : 'var(--bg-primary)' }}>
                          {edit ? <X size={13} strokeWidth={3} aria-hidden /> : <Check size={13} strokeWidth={3} aria-hidden />}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="mt-7">
            <h2 className="text-[17px] font-extrabold mb-2.5">大きく見せる方</h2>
            <Pick label="大きく見せる方" list={[['plan', '予定'], ['stk', 'ステッカー']]} value={conf.mode} onPick={(mode) => change({ mode })} />
          </section>
          <section className="mt-7">
            <h2 className="text-[17px] font-extrabold mb-2.5">地の色</h2>
            <div role="radiogroup" aria-label="地の色" className="flex gap-3">
              {LIDS.map(([c, name]) => (
                <button key={c} role="radio" aria-checked={conf.lid === c} aria-label={name} onClick={() => { haptic.select(); change({ lid: c }); }} className="pressable w-11 h-11 rounded-full"
                  style={{ backgroundColor: c, boxShadow: conf.lid === c ? '0 0 0 2px var(--bg-primary), 0 0 0 4px var(--label-primary)' : line }} />
              ))}
            </div>
          </section>
        </div>
      </div>
      {!hasNativePhotoPicker() && (
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (!f) return;
          const r = new FileReader(); r.onload = () => setSrc(r.result as string); r.readAsDataURL(f);
        }} />
      )}
      {src && <Cutter src={src} onDone={add} onClose={() => setSrc(null)} />}
    </div>
  );
}
