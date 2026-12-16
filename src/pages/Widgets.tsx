import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { ArrowLeft, Check, ImagePlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import Sheet from '../components/ui/Sheet';
import { haptic } from '../lib/haptics';
import { logMoment } from '../lib/screenLog';
import { todayStr } from '../design/tokens';
import { loadSaved, peekSaved } from '../lib/savedStore';
import { hasNativePhotoPicker, pickPhoto } from '../lib/pickPhoto';
import { clearWidgetPhoto, focusOf, gridOf, loadWidgetFocus, loadWidgetPreview, pinWidget, saveWidgetFocus, setWidgetPhoto, syncWidget, widgetItems, widgetState, type WidgetItem, type WidgetKind, type WidgetState } from '../lib/widget';
import type { CalendarEvent } from '../types';

// ホーム画面のウィジェットの設定（2026-12-16 大型アップデート）。
// 3つの見た目をそのまま見せ、写真と「楽しみの1件」をここで選ぶ。置き方は Android ならボタン1つ、iPhone は手順

const KIND_WORD: Record<WidgetItem['kind'], string> = { deadline: '締切', start: '受付開始', release: '発売', event: '開催', birthday: '' };
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const daysTo = (d: string, today: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400000);

/** 写真を n×n マスにして出す（0 は元のまま）。写真が無いときは作品の色の面 */
function PixelPhoto({ src, grid, color }: { src: string | null; grid: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    if (!src) {
      c.width = c.height = 8;
      for (let i = 0; i < 64; i++) {
        g.fillStyle = color; g.fillRect(i % 8, Math.floor(i / 8), 1, 1);
        g.fillStyle = `rgba(${i % 3 ? '255,255,255' : '0,0,0'},${((i * 37) % 11) / 40})`; g.fillRect(i % 8, Math.floor(i / 8), 1, 1);
      }
      return;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      const n = grid || 384;
      c.width = c.height = n;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, n, n);
    };
    img.src = src;
    return () => { alive = false; };
  }, [src, grid, color]);
  return <canvas ref={ref} aria-hidden className="absolute inset-0 w-full h-full" style={{ imageRendering: !src || grid ? 'pixelated' : 'auto' }} />;
}

/** ウィジェットの小（写真の上に大きな字） */
function PhotoTile({ src, grid, color, big, unit, sub }: { src: string | null; grid: number; color: string; big: string; unit?: string; sub: string }) {
  return (
    <div className="relative w-[164px] h-[164px] rounded-[24px] overflow-hidden flex-shrink-0">
      <PixelPhoto src={src} grid={grid} color={color} />
      <div className="absolute inset-x-0 bottom-0 h-[60%]" style={{ background: 'linear-gradient(transparent, rgba(0,0,0,.62))' }} />
      <div className="absolute left-4 right-3 bottom-3.5" style={{ color: '#fff' }}>
        <div className="num text-[40px] font-extrabold leading-none tracking-[-0.02em]">{big}{unit && <span className="text-[15px] ml-0.5">{unit}</span>}</div>
        <div className="mt-1.5 text-[13px] font-bold whitespace-nowrap overflow-hidden">{sub}</div>
      </div>
    </div>
  );
}

function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="py-6 border-b border-subtle">
      <div className="flex items-center min-h-[36px] mb-3">
        <h2 className="flex-1 text-[17px] font-extrabold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function Widgets() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const today = todayStr();
  const ios = Capacitor.getPlatform() === 'ios';
  const [events, setEvents] = useState<CalendarEvent[]>(() => (user && peekSaved(user.id)) || []);
  const [state, setState] = useState<WidgetState | null>(null);
  const [photo, setPhoto] = useState<string | null>(loadWidgetPreview);
  const [busy, setBusy] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(loadWidgetFocus);
  const [picking, setPicking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (user) loadSaved(user.id).then(setEvents).catch(() => {}); }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 置いて戻ってきたら「置いてあります」に変える
  useEffect(() => {
    const read = () => { if (document.visibilityState === 'visible') void widgetState().then(setState); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);

  const items = useMemo(() => widgetItems(events, today), [events, today]);
  const focus = focusOf(items, focusId);
  const next = items[0] ?? null;
  const joys = useMemo(() => {
    const seen = new Set<string>();
    return items.filter((i) => (i.kind === 'release' || i.kind === 'event' || i.kind === 'birthday') && !seen.has(i.id) && seen.add(i.id)).slice(0, 40);
  }, [items]);
  const left = focus ? Math.max(0, daysTo(focus.date, today)) : 30;
  // つまみで、当日までの見え方を先に見られる
  const [peek, setPeek] = useState<number | null>(null);
  const shown = peek ?? Math.min(left, 30);

  const take = async (dataUrl: string) => {
    setBusy(true);
    try { setPhoto(await setWidgetPhoto(dataUrl)); haptic.success(); logMoment('/widget/photo'); }
    catch { toast('この写真は使えませんでした。別の写真でお試しください', 'error'); }
    finally { setBusy(false); }
  };
  const choose = async () => {
    haptic.select();
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    const r = await pickPhoto();
    if (r.status === 'picked') await take(r.dataUrl);
    else if (r.status === 'denied') toast('写真が許可されていません。端末の設定から許可してください', 'error');
  };
  const chooseFocus = (id: string) => {
    haptic.select();
    saveWidgetFocus(id); setFocusId(id); setPeek(null); setPicking(false);
    syncWidget(events);
  };
  const place = (kind: WidgetKind) => {
    if (state?.installed.includes(kind)) return <span className="flex items-center gap-1 text-[13px] font-bold text-label-secondary"><Check size={15} aria-hidden />配置済み</span>;
    if (!state?.canPin) return undefined;
    return (
      <button onClick={async () => { haptic.select(); logMoment(`/widget/pin/${kind}`); if (!(await pinWidget(kind))) toast('ホーム画面の長押しから「ウィジェット」を選んでください'); }}
        className="pressable h-9 px-4 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>ホーム画面に置く</button>
    );
  };
  const line = 'inset 0 0 0 1px var(--border-default)';
  const todays = items.filter((i) => i.kind === 'deadline' && i.date === today);
  const deadlines = todays.length ? todays : items.filter((i) => i.kind === 'deadline');
  const nextDays = next ? daysTo(next.date, today) : 0;

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col">
        <div className="sticky top-0 z-20 flex items-center gap-1 px-2 py-2 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
          <button onClick={() => { haptic.select(); navigate(-1); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
          <span className="text-[17px] font-bold flex-1">ウィジェット</span>
        </div>

        <div className="px-4 pb-12">
          <Block title="だんだん見える写真" action={place('focus')}>
            <div className="flex gap-4">
              <PhotoTile src={photo} grid={photo ? gridOf(shown) : 8} color={focus?.color ?? '#fbbf00'}
                big={!focus ? '12/30' : shown === 0 ? '今日' : md(focus.date)} sub={focus ? `${focus.title} ${KIND_WORD[focus.kind]}` : 'ぬいぐるみ 発売'} />
              <div className="flex-1 min-w-0 flex flex-col justify-center gap-2">
                <button onClick={() => void choose()} disabled={busy} className="pressable h-11 rounded-full flex items-center justify-center gap-1.5 text-[13px] font-bold disabled:opacity-50"
                  style={{ boxShadow: line }}><ImagePlus size={16} aria-hidden />{photo ? '写真を変える' : '写真を選ぶ'}</button>
                {joys.length > 0 && (
                  <button onClick={() => { haptic.select(); setPicking(true); }} className="pressable h-11 rounded-full text-[13px] font-bold" style={{ boxShadow: line }}>予定を選ぶ</button>
                )}
                {photo && <button onClick={() => { haptic.select(); void clearWidgetPhoto(); setPhoto(null); }} className="pressable h-8 text-[13px] text-label-secondary">写真を外す</button>}
              </div>
            </div>
            {photo && (
              <label className="mt-4 flex items-center gap-3 text-[13px] font-bold">
                <span className="num w-[68px] whitespace-nowrap">{shown === 0 ? '当日' : `あと${shown}日`}</span>
                <input type="range" min={0} max={30} value={30 - shown} aria-label="当日までの見え方" className="flex-1 h-8"
                  style={{ accentColor: 'var(--label-primary)' }} onChange={(e) => setPeek(30 - Number(e.target.value))} />
              </label>
            )}
          </Block>

          <Block title="次の予定" action={place('next')}>
            {photo
              ? <PhotoTile src={photo} grid={0} color="#fbbf00" big={next && nextDays === 0 ? '今日' : String(next ? nextDays : 4)} unit={next && nextDays === 0 ? undefined : '日'} sub={next ? `${next.title} ${KIND_WORD[next.kind]}` : 'アクスタ 締切'} />
              : (
                <div className="w-[164px] h-[164px] rounded-[24px] p-4 flex flex-col" style={{ boxShadow: line }}>
                  <span className="text-[13px] font-bold" style={{ color: !next || next.kind === 'deadline' ? 'var(--color-destructive)' : 'var(--label-secondary)' }}>{next?.kind === 'birthday' ? 'あと' : `${next ? KIND_WORD[next.kind] : '締切'}まで`}</span>
                  <span className="num mt-1 text-[56px] font-extrabold leading-none tracking-[-0.04em]">{next && nextDays === 0 ? <span className="text-[34px]">今日</span> : <>{next ? nextDays : 4}<span className="text-[15px] ml-0.5 tracking-normal">日</span></>}</span>
                  <span className="mt-auto text-[13px] font-bold leading-snug line-clamp-2">{next?.title ?? 'アクリルスタンド'}</span>
                </div>
              )}
          </Block>

          <Block title="締切" action={place('deadline')}>
            <div className="rounded-[24px] px-4 pt-3.5 pb-2" style={{ boxShadow: line }}>
              <p className="text-[13px] font-extrabold">{todays.length ? '今日が締切' : '次の締切'}</p>
              <div className="mt-1.5">
                {(deadlines.length ? deadlines.slice(0, 3).map((i) => ({ key: i.id + i.date, head: todays.length ? i.time ?? '今日' : md(i.date), title: i.title }))
                  : [{ key: 'a', head: '21:00', title: '複製原画' }, { key: 'b', head: '23:59', title: 'アクリルスタンド 第2弾' }]).map((r) => (
                  <div key={r.key} className="flex items-center gap-3 h-[40px] border-t border-subtle first:border-t-0">
                    <span className="num w-[52px] text-[17px] font-bold">{r.head}</span>
                    <span className="flex-1 min-w-0 text-[13px] font-bold whitespace-nowrap overflow-hidden">{r.title}</span>
                    {(todays.length > 0 || !deadlines.length) && <span className="w-[22px] h-[22px] rounded-full" style={{ boxShadow: 'inset 0 0 0 2px var(--border-default)' }} />}
                  </div>
                ))}
              </div>
            </div>
          </Block>

          {ios && (
            <section className="pt-6">
              <h2 className="text-[17px] font-extrabold mb-2">置き方</h2>
              {['ホーム画面の何もない所を長押し', '左上の「編集」から「ウィジェットを追加」', '「FanHive」を検索して選ぶ'].map((t, i) => (
                <div key={t} className="flex items-center gap-3 min-h-[44px]">
                  <span className="num w-5 text-[17px] font-extrabold">{i + 1}</span><span className="text-[15px]">{t}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>

      {!hasNativePhotoPicker() && (
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (!f) return;
          const r = new FileReader(); r.onload = () => void take(r.result as string); r.readAsDataURL(f);
        }} />
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title={<b className="text-[17px]">予定を選ぶ</b>}>
        <div className="px-4 pb-6">
          {joys.map((i) => (
            <button key={i.id} onClick={() => chooseFocus(i.id)} className="pressable w-full flex items-center gap-3 min-h-[56px] text-left border-b border-subtle">
              <span className="num w-[52px] text-[17px] font-extrabold">{md(i.date)}</span>
              <span className="flex-1 min-w-0"><span className="block text-[15px] font-bold truncate">{i.title}</span><span className="block text-[13px] text-label-secondary truncate">{i.work}</span></span>
              {focus?.id === i.id && <Check size={18} aria-hidden />}
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
