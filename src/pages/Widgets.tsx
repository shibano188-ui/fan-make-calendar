import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { ArrowLeft, Check } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import { haptic } from '../lib/haptics';
import { logMoment } from '../lib/screenLog';
import { todayStr } from '../design/tokens';
import { loadSaved, peekSaved } from '../lib/savedStore';
import { monthsFrom, pinWidget, widgetItems, widgetMarks, widgetMoney, widgetState, type WidgetItem, type WidgetKind, type WidgetState } from '../lib/widget';
import type { CalendarEvent } from '../types';

// ホーム画面のウィジェットの設定（2026-12-16 大型アップデート）。
// 4つの見た目を自分の予定でそのまま見せる。置き方は Android ならボタン1つ、iPhone は手順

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
function MonthTile({ today, marks }: { today: string; marks: Record<string, [number, number]> }) {
  const ym = monthsFrom(today, 1)[0];
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const lead = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  return (
    <div className="w-full rounded-[24px] p-4" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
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
          <Block title="次の予定" action={place('next')}>
            <div className={tile} style={{ boxShadow: line }}>
              <span className="text-[13px] font-bold" style={{ color: !next || next.kind === 'deadline' ? 'var(--color-destructive)' : 'var(--label-secondary)' }}>{next?.kind === 'birthday' ? 'あと' : `${next ? KIND_WORD[next.kind] : '締切'}まで`}</span>
              <span className="num mt-1 text-[56px] font-extrabold leading-none tracking-[-0.04em]">{next && nextDays === 0 ? <span className="text-[34px]">今日</span> : <>{next ? nextDays : 4}<span className="text-[15px] ml-0.5 tracking-normal">日</span></>}</span>
              <span className="mt-auto text-[13px] font-bold leading-snug line-clamp-2">{next?.title ?? 'アクリルスタンド'}</span>
            </div>
          </Block>

          <Block title="締切" action={place('deadline')}>
            <div className="rounded-[24px] px-4 pt-3.5 pb-2" style={{ boxShadow: line }}>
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
          </Block>

          <Block title="カレンダー" action={place('calendar')}>
            <MonthTile today={today} marks={events.length ? marks : sampleMarks(today)} />
          </Block>

          <Block title="今月の目安" action={place('money')}>
            <div className={tile} style={{ boxShadow: line }}>
              <span className="text-[13px] font-bold text-label-secondary">{Number(today.slice(5, 7))}月の目安</span>
              <span className="num mt-2 text-[28px] font-extrabold leading-none tracking-[-0.03em] whitespace-nowrap">¥{(money ? money.yen : events.length ? 0 : 12800).toLocaleString('ja-JP')}{money?.open && '〜'}</span>
              <span className="mt-auto text-[13px] font-bold">{money ? money.count : events.length ? 0 : 5}件</span>
              {!!money?.unpriced && <span className="text-[13px] text-label-secondary">値段未定 {money.unpriced}件</span>}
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
    </div>
  );
}
