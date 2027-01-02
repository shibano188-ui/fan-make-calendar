import { useEffect, useRef, useState } from 'react';
import { Bell, CalendarDays } from 'lucide-react';
import { prefersReducedMotion } from '../../lib/fluid';
import type { CalendarEvent } from '../../types';

// おまかせ登録の「体験」（2026-12-17 柴野「ただの絞り込みでは？と思われそう。体験して買いたい気持ちを上げたい」）。
// この30日に実際に出た予定のうち条件に合うものが、出た日の位置で浮かんで、右のカレンダー（候補ならベル）へ吸い込まれていく。
// 「今ある予定を絞って見る」ではなく「出るたびに勝手に入る」ことを、時間の流れで見せる。
// 2027-01-02 見終えた所の1か所だけで、1回だけ流れるようになったので、約4.2秒から約1.1秒に縮めた（終わるまで次に進めない形に見えていた）

const DAY = 86400000;
/** 30日ぶんを流す長さ */
const RUN = 500;
/** 1件が浮かんでカレンダーに入るまで */
const FLY = 360;
/** 飛ばす数の上限（件数はすべて数える） */
const MAX_FLY = 14;
const THUMB = 30;

export default function AutoAddDemo({ events, days, mode, free, still, renderThumb }: {
  /** この days 日に出た、条件に合う予定（古い順） */
  events: CalendarEvent[];
  days: number;
  mode: 'add' | 'suggest';
  /** 無料の人に見せるとき。「プレミアムなら」を頭に付ける（今は入らないので、入ったように言わない） */
  free?: boolean;
  /** もう1回流したあと。動かさずに、流し終わった形で出す */
  still?: boolean;
  renderThumb: (e: CalendarEvent, size: number) => React.ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLSpanElement>(null);
  const thumbRefs = useRef(new Map<string, HTMLDivElement>());
  const [count, setCount] = useState(0);
  const sig = events.map((e) => e.id).join(',');
  const SPAN = days * DAY;
  const start = Date.now() - SPAN;
  const fly = events.slice(-MAX_FLY);
  const flyIds = new Set(fly.map((e) => e.id));
  // 飛ばさない古い分は、最初から数えておく
  const base = events.length - fly.length;

  useEffect(() => {
    if (!events.length) return;
    const track = trackRef.current, target = targetRef.current;
    if (!track || !target) return;
    if (still || prefersReducedMotion()) {
      if (headRef.current) headRef.current.style.transform = `translateX(${track.clientWidth - target.offsetWidth - 16}px)`;
      setCount(events.length);
      return;
    }
    setCount(base);
    const anims: Animation[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const go = setTimeout(() => {
      const tr = track.getBoundingClientRect(), tg = target.getBoundingClientRect();
      const width = tr.width - tg.width - 16;
      const endX = tg.left - tr.left + (tg.width - THUMB) / 2, endY = tg.top - tr.top + (tg.height - THUMB) / 2;
      if (headRef.current) {
        anims.push(headRef.current.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${width}px)` }], { duration: RUN, easing: 'linear', fill: 'forwards' }));
      }
      let n = base;
      for (const e of fly) {
        const el = thumbRefs.current.get(e.id);
        if (!el) continue;
        const f = Math.min(1, Math.max(0, (Date.parse(e.createdAt ?? '') - start) / SPAN)) || 0;
        const x = f * width - THUMB / 2 + 4;
        const delay = f * RUN;
        anims.push(el.animate([
          { transform: `translate(${x}px, ${tr.height - 26}px) scale(0)`, opacity: 0 },
          { transform: `translate(${x}px, 4px) scale(1)`, opacity: 1, offset: 0.32 },
          { transform: `translate(${x}px, 4px) scale(1)`, opacity: 1, offset: 0.45 },
          // 飛んでいる間は見えたまま。カレンダーに入る直前で消す
          { opacity: 1, offset: 0.85 },
          { transform: `translate(${endX}px, ${endY}px) scale(0.35)`, opacity: 0 },
        ], { duration: FLY, delay, easing: 'cubic-bezier(0.5,0,0.3,1)', fill: 'both' }));
        timers.push(setTimeout(() => {
          setCount(++n);
          // 跳ねるのは最後の1回だけ（短い間に何度も跳ねると震えて見える）
          if (n < events.length) return;
          // 位置は translateY(-50%) で決めているので、それを保ったまま跳ねさせる
          target.animate([{ transform: 'translateY(-50%) scale(1)' }, { transform: 'translateY(-50%) scale(1.18)' }, { transform: 'translateY(-50%) scale(1)' }], { duration: 200, easing: 'ease-out' });
        }, delay + FLY - 60));
      }
    }, 80);
    return () => { clearTimeout(go); timers.forEach(clearTimeout); anims.forEach((a) => a.cancel()); };
  }, [sig, days]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!events.length) return null;
  const Icon = mode === 'suggest' ? Bell : CalendarDays;
  return (
    <div className="rounded-[16px] px-3.5 pt-3 pb-3" style={{ backgroundColor: 'var(--bg-secondary)' }}>
      <div className="flex items-center gap-2">
        {/* 数え始める前の「0件」は見せない（1件目が入ったら文ごと出す） */}
        <span className="text-[13px] flex-1 leading-snug" style={{ visibility: count ? undefined : 'hidden' }}>
          {/* 入りきらないときは「プレミアムなら、」の後で折り返す */}
          {free && <span className="inline-block">プレミアムなら、</span>}<span className="inline-block">
          {free ? `この${days}日で` : `この${days}日なら`}
          <b key={count} className="inline-block text-[18px] mx-1 tabular-nums" style={{ color: 'var(--accent-text)', animation: count ? 'countPop 0.25s ease-out' : undefined }}>{count}件</b>
          {mode === 'suggest' ? 'をお知らせしていました' : 'が自動で入っていました'}</span>
        </span>
      </div>
      <div ref={trackRef} className="relative h-[84px] mt-1 overflow-hidden">
        {/* 30日の線と、今どこを流しているかの点 */}
        <div className="absolute left-1 bottom-[18px] h-[2px] rounded-full" style={{ right: 68, backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }} />
        <span ref={headRef} className="absolute left-1 bottom-[14px] w-[10px] h-[10px] -ml-[4px] rounded-full" style={{ backgroundColor: 'var(--accent-color)' }} />
        <span className="absolute left-1 bottom-0 text-[10px] text-label-secondary">{days}日前</span>
        <span className="absolute bottom-0 text-[10px] text-label-secondary" style={{ right: 68 }}>今日</span>
        <div ref={targetRef} className="absolute right-1 top-1/2 -translate-y-1/2 w-[54px] h-[54px] rounded-[14px] flex items-center justify-center"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', marginTop: -6 }}>
          <Icon size={28} strokeWidth={2.2} />
        </div>
        {events.map((e) => (flyIds.has(e.id) ? (
          <div key={e.id} ref={(el) => { if (el) thumbRefs.current.set(e.id, el); else thumbRefs.current.delete(e.id); }}
            className="absolute left-0 top-0 rounded-[8px] overflow-hidden pointer-events-none"
            style={{ width: THUMB, height: THUMB, opacity: 0, boxShadow: '0 2px 8px rgba(0,0,0,0.18)' }}>
            {renderThumb(e, THUMB)}
          </div>
        ) : null))}
      </div>
    </div>
  );
}
