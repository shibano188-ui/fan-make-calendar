import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { ArrowLeft, Check, ChevronRight, ImagePlus, Sticker } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import { haptic } from '../lib/haptics';
import { logMoment } from '../lib/screenLog';
import { todayStr } from '../design/tokens';
import { loadSaved, peekSaved } from '../lib/savedStore';
import { hasNativePhotoPicker, pickPhoto } from '../lib/pickPhoto';
import PhotoFrame from '../components/widget/PhotoFrame';
import { clearWidgetPhoto, loadPhotoKinds, loadWidgetPreview, monthsFrom, pinWidget, savePhotoKinds, setWidgetPhoto, syncWidget, widgetItems, widgetMarks, widgetMoney, widgetState, type WidgetItem, type WidgetKind, type WidgetState } from '../lib/widget';
import type { CalendarEvent } from '../types';

// ホーム画面のウィジェットの設定（2026-12-16 大型アップデート）。
// 4つの見た目を自分の予定でそのまま見せ、背景の写真をどれに敷くかを選ぶ。置き方は Android ならボタン1つ、iPhone は手順。
// 写真は、新しいアプリ（getState が photos を返す）ではウィジェットごとに1枚（2026-12-20 柴野）。古いアプリでは全部に同じ1枚

const PHOTO_KINDS: WidgetKind[] = ['next', 'deadline', 'calendar', 'money'];
const KIND_WORD: Record<WidgetItem['kind'], string> = { deadline: '締切', start: '受付開始', release: '発売', event: '開催', birthday: '' };
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const daysTo = (d: string, today: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400000);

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

/** 予定がまだ無い人に見せる見本の点 */
const sampleMarks = (today: string): Record<string, [number, number]> =>
  Object.fromEntries([[6, 0, 1], [12, 1, 0], [18, 1, 1], [20, 0, 1], [25, 1, 0]].map(([d, a, b]) => [`${today.slice(0, 8)}${String(d).padStart(2, '0')}`, [a, b]]));

/** 今月のカレンダー。点は 赤＝締切、灰＝ほかの予定。今日は黄色の丸 */
function MonthTile({ today, marks, face }: { today: string; marks: Record<string, [number, number]>; face: { className: string; style: CSSProperties } }) {
  const ym = monthsFrom(today, 1)[0];
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const lead = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  return (
    <div className={`w-full rounded-[24px] p-4 ${face.className}`} style={face.style}>
      <p className="text-[15px] font-extrabold mb-2">{m}月</p>
      <div className="grid grid-cols-7 text-center">
        {['日', '月', '火', '水', '木', '金', '土'].map((w) => <span key={w} className="text-[11px] text-label-tertiary pb-1">{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const day = `${ym}-${String(i + 1).padStart(2, '0')}`;
          const [deadline, other] = marks[day] ?? [0, 0];
          const now = day === today;
          return (
            <span key={day} className="h-[34px] flex flex-col items-center">
              <span className={`num w-6 h-6 rounded-full flex items-center justify-center text-[13px] font-bold ${day < today ? 'text-label-tertiary' : ''}`}
                style={now ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : undefined}>{i + 1}</span>
              <span className="flex gap-[3px] mt-[2px]">
                {deadline > 0 && <i className="w-[5px] h-[5px] rounded-full" style={{ backgroundColor: 'var(--color-destructive)' }} />}
                {other > 0 && <i className="w-[5px] h-[5px] rounded-full" style={{ backgroundColor: 'var(--label-tertiary)' }} />}
              </span>
            </span>
          );
        })}
      </div>
    </div>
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
  const [photo, setPhoto] = useState<string | null>(() => loadWidgetPreview());
  /** 種類ごとの写真の控え（新しいアプリだけ） */
  const [own, setOwn] = useState<Partial<Record<WidgetKind, string | null>>>(() => Object.fromEntries(PHOTO_KINDS.map((k) => [k, loadWidgetPreview(k)])));
  const [kinds, setKinds] = useState<WidgetKind[]>(loadPhotoKinds);
  const [busy, setBusy] = useState(false);
  /** 範囲を選んでいる写真と、敷く種類（選び終えたら take へ。種類が無ければ全部に同じ1枚） */
  const [framing, setFraming] = useState<{ src: string; kind?: WidgetKind } | null>(null);
  const perKind = state?.photos !== undefined;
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
  const next = items[0] ?? null;
  const marks = useMemo(() => widgetMarks(events, today), [events, today]);
  const money = useMemo(() => widgetMoney(events, today), [events, today]).find((m) => m.ym === today.slice(0, 7)) ?? null;
  const apply = (next: WidgetKind[]) => { setKinds(next); savePhotoKinds(next); syncWidget(events); };
  const take = async (dataUrl: string, kind?: WidgetKind) => {
    setBusy(true);
    try {
      const small = await setWidgetPhoto(dataUrl, kind);
      if (kind) { setOwn((o) => ({ ...o, [kind]: small })); if (!kinds.includes(kind)) apply([...kinds, kind]); }
      else { setPhoto(small); if (!kinds.length) apply([...PHOTO_KINDS]); }   // 初めての写真は、まず全部に敷いて見せる
      haptic.success(); logMoment('/widget/photo');
    } catch { toast('この写真は使えませんでした。別の写真でお試しください', 'error'); }
    finally { setBusy(false); }
  };
  const target = useRef<WidgetKind | undefined>(undefined);
  const choose = async (kind?: WidgetKind) => {
    haptic.select();
    target.current = kind;
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    const r = await pickPhoto();
    if (r.status === 'picked') setFraming({ src: r.dataUrl, kind });
    else if (r.status === 'denied') toast('写真が許可されていません。端末の設定から許可してください', 'error');
  };
  const removePhoto = async (kind?: WidgetKind) => {
    haptic.select();
    try {
      if (kind) {
        if (own[kind]) { await clearWidgetPhoto(kind); setOwn((o) => ({ ...o, [kind]: null })); }
        apply(kinds.filter((k) => k !== kind));
      } else { await clearWidgetPhoto(); setPhoto(null); setOwn({}); apply([]); }
    } catch { toast('写真を外せませんでした。もう一度お試しください', 'error'); }
  };
  /** その種類に敷いている写真（自分だけの写真か、前からの共通の1枚） */
  const photoOf = (kind: WidgetKind): string | null => (kinds.includes(kind) ? own[kind] ?? photo : null);
  /** 写真を敷いた面。字の多いものは全体を、少ないものは下を濃く */
  const face = (kind: WidgetKind): { on: boolean; style: CSSProperties; className: string } => {
    const src = photoOf(kind), on = !!src;
    if (!on) return { on, className: '', style: { boxShadow: line } };
    const shade = kind === 'deadline' || kind === 'calendar' ? 'linear-gradient(rgba(0,0,0,.5), rgba(0,0,0,.5))' : 'linear-gradient(rgba(0,0,0,.28), rgba(0,0,0,.6))';
    return { on, className: 'overflow-hidden', style: { '--label-secondary': 'rgba(255,255,255,.85)', '--label-tertiary': 'rgba(255,255,255,.65)', '--border-subtle': 'rgba(255,255,255,.25)', '--border-default': 'rgba(255,255,255,.6)', backgroundImage: `${shade}, url("${src}")`, backgroundSize: 'cover', backgroundPosition: 'center', color: '#fff' } as CSSProperties };
  };
  const withPhoto = (kind: WidgetKind) => perKind ? (
    <div className="mt-3 flex items-center gap-1">
      <button onClick={() => void choose(kind)} disabled={busy} className="pressable tap-44 flex items-center gap-1.5 text-[13px] font-bold text-label-secondary disabled:opacity-50">
        {photoOf(kind) ? <img src={photoOf(kind)!} alt="" className="w-6 h-6 rounded-full object-cover" /> : <ImagePlus size={17} aria-hidden />}{photoOf(kind) ? '写真を変える' : '写真を敷く'}
      </button>
      {photoOf(kind) && <button onClick={() => void removePhoto(kind)} className="pressable tap-44 px-3 text-[13px] text-label-secondary">外す</button>}
    </div>
  ) : photo && (
    <button role="switch" aria-checked={kinds.includes(kind)} className="pressable tap-44 mt-3 flex items-center gap-2 text-[13px] font-bold text-label-secondary"
      onClick={() => { haptic.select(); apply(kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind]); }}>
      <span className="w-[20px] h-[20px] rounded-full flex items-center justify-center" style={kinds.includes(kind) ? { backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' } : { boxShadow: 'inset 0 0 0 2px var(--border-default)' }}>
        {kinds.includes(kind) && <Check size={13} strokeWidth={3} aria-hidden />}
      </span>写真を敷く
    </button>
  );
  const place = (kind: WidgetKind) => {
    if (state?.installed.includes(kind)) return <span className="flex items-center gap-1 text-[13px] font-bold text-label-secondary"><Check size={15} aria-hidden />配置済み</span>;
    if (!state?.canPin) return undefined;
    return (
      <button onClick={async () => { haptic.select(); logMoment(`/widget/pin/${kind}`); if (!(await pinWidget(kind))) toast('ホーム画面の長押しから「ウィジェット」を選んでください'); }}
        className="pressable h-9 px-4 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>ホーム画面に置く</button>
    );
  };
  const tile = 'w-[164px] h-[164px] rounded-[24px] p-4 flex flex-col';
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
          {/* ステッカーのボード（切り抜きとボードの入った新しいアプリ・ブラウザの見本） */}
          {(state?.hasBoard !== undefined || !Capacitor.isNativePlatform()) && (
            <button onClick={() => { haptic.select(); navigate('/stickers'); }} className="w-full flex items-center gap-3 min-h-[60px] pressable text-left border-b border-subtle">
              <Sticker size={22} aria-hidden />
              <span className="flex-1"><span className="block text-[15px] font-bold">ステッカーボード</span><span className="block text-[13px] text-label-secondary">推しの写真を切り抜いて貼る</span></span>
              <ChevronRight size={16} className="text-label-tertiary" aria-hidden />
            </button>
          )}
          {!perKind && <section className="pt-4 pb-5 border-b border-subtle flex items-center gap-3">
            <button onClick={() => void choose()} disabled={busy} className="pressable h-11 px-5 rounded-full flex items-center gap-1.5 text-[15px] font-bold disabled:opacity-50" style={{ boxShadow: line }}>
              {photo ? <img src={photo} alt="" className="w-7 h-7 -ml-2 rounded-full object-cover" /> : <ImagePlus size={18} aria-hidden />}{photo ? '写真を変える' : '背景の写真を選ぶ'}
            </button>
            {photo && <button onClick={() => void removePhoto()} className="pressable tap-44 px-2 text-[13px] text-label-secondary">外す</button>}
          </section>}

          <Block title="次の予定" action={place('next')}>
            <div className={`${tile} ${face('next').className}`} style={face('next').style}>
              <span className="text-[13px] font-bold" style={{ color: face('next').on ? '#fff' : !next || next.kind === 'deadline' ? 'var(--color-destructive)' : 'var(--label-secondary)' }}>{next?.kind === 'birthday' ? 'あと' : `${next ? KIND_WORD[next.kind] : '締切'}まで`}</span>
              <span className="num mt-1 text-[56px] font-extrabold leading-none tracking-[-0.04em]">{next && nextDays === 0 ? <span className="text-[34px]">今日</span> : <>{next ? nextDays : 4}<span className="text-[15px] ml-0.5 tracking-normal">日</span></>}</span>
              <span className="mt-auto text-[13px] font-bold leading-snug line-clamp-2">{next?.title ?? 'アクリルスタンド'}</span>
            </div>
            {withPhoto('next')}
          </Block>

          <Block title="締切" action={place('deadline')}>
            <div className={`rounded-[24px] px-4 pt-3.5 pb-2 ${face('deadline').className}`} style={face('deadline').style}>
              <p className="text-[13px] font-extrabold">{todays.length || !deadlines.length ? '今日が締切' : '次の締切'}</p>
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
            {withPhoto('deadline')}
          </Block>

          <Block title="カレンダー" action={place('calendar')}>
            <MonthTile face={face('calendar')} today={today} marks={events.length ? marks : sampleMarks(today)} />
            {withPhoto('calendar')}
          </Block>

          <Block title="今月の目安" action={place('money')}>
            <div className={`${tile} ${face('money').className}`} style={face('money').style}>
              <span className="text-[13px] font-bold text-label-secondary">{Number(today.slice(5, 7))}月の目安</span>
              <span className="num mt-2 text-[28px] font-extrabold leading-none tracking-[-0.03em] whitespace-nowrap">¥{(money ? money.yen : events.length ? 0 : 12800).toLocaleString('ja-JP')}{money?.open && '〜'}</span>
              <span className="mt-auto text-[13px] font-bold">{money ? money.count : events.length ? 0 : 5}件</span>
              {!!money?.unpriced && <span className="text-[13px] text-label-secondary">値段未定 {money.unpriced}件</span>}
            </div>
            {withPhoto('money')}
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
          const r = new FileReader(); r.onload = () => setFraming({ src: r.result as string, kind: target.current }); r.readAsDataURL(f);
        }} />
      )}
      {framing && <PhotoFrame src={framing.src} onClose={() => setFraming(null)} onDone={(url) => { const kind = framing.kind; setFraming(null); void take(url, kind); }} />}
    </div>
  );
}
