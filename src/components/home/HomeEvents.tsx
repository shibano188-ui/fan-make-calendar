import { ChevronRight } from 'lucide-react';
import { Thumb } from '../story/WorkStoryCard';
import { displayImageUrls } from '../../lib/image';
import { eventWhen } from '../../lib/homeEvents';
import { stripWorkName } from '../../lib/stripWorkName';
import { haptic } from '../../lib/haptics';
import type { CalendarEvent } from '../../types';

// ホームのイベント（2026-12-27 柴野「2件見えれば足りる。ここでスクロールさせたくない。残りは +10件 のように書いて、押してもらう」）

const SHOWN = 2;

export default function HomeEvents({ events, today, colorOf, onOpen, onMore }: {
  /** 近い順に並んだイベント（lib/homeEvents の nearEvents） */
  events: CalendarEvent[];
  today: string;
  colorOf: (e: CalendarEvent) => string;
  onOpen: (e: CalendarEvent) => void;
  onMore: () => void;
}) {
  if (!events.length) return null;
  const rest = events.length - SHOWN;
  return (
    <section className="mx-4 mt-2.5">
      <div className="flex items-center justify-between h-8 mb-0.5">
        <h2 data-hint="home-events" className="text-[17px] font-extrabold">イベント</h2>
        {rest > 0 && (
          <button onClick={() => { haptic.select(); onMore(); }} aria-label={`ほか${rest}件のイベントを見る`}
            className="pressable tap-44 flex items-center gap-0.5 h-[30px] pl-3 pr-1.5 rounded-full text-[13px] font-extrabold" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
            <span>+<span className="num text-[15px]">{rest}</span>件</span>
            <ChevronRight size={15} aria-hidden className="text-label-tertiary" />
          </button>
        )}
      </div>
      {events.slice(0, SHOWN).map((e) => {
        const color = colorOf(e);
        const w = eventWhen(e, today);
        return (
          <button key={e.id} data-home-event onClick={() => { haptic.select(); onOpen(e); }}
            className="pressable w-full h-[54px] flex items-center gap-3 text-left" style={{ borderTop: '0.5px solid var(--separator)' }}>
            <span className="w-10 h-10 rounded-[12px] overflow-hidden bg-fill-3 flex-shrink-0 flex items-center justify-center">
              <Thumb src={displayImageUrls(e.imageUrl, e.authorId)[0]} category={e.category} color={color} />
            </span>
            <span className="flex-1 min-w-0 flex flex-col gap-1">
              <span className="block truncate text-[15px] font-extrabold leading-tight">{stripWorkName(e.title, e.workName)}</span>
              <span className="flex items-center gap-1.5 text-[13px] text-label-secondary leading-tight">
                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
                <span className="truncate">{e.workName}</span>
              </span>
            </span>
            <span className="flex-shrink-0 flex flex-col items-end gap-1 whitespace-nowrap">
              <span className="text-[13px] font-extrabold leading-tight">
                {w.days != null ? <>あと<span className="num text-[20px] leading-[0.8] mx-px">{w.days}</span>日</> : w.main}
              </span>
              {w.sub && <span className={`num text-[13px] leading-tight ${w.soon ? 'font-bold' : 'text-label-secondary'}`} style={w.soon ? { color: 'var(--color-destructive)' } : undefined}>{w.sub}</span>}
            </span>
          </button>
        );
      })}
    </section>
  );
}
