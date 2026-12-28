import { ChevronRight } from 'lucide-react';
import BirthdayArt from '../birthday/BirthdayArt';
import TurnDots from '../birthday/TurnDots';
import { useTurns } from '../birthday/useTurns';
import { birthdayName, pickBirthday } from '../../lib/birthday';
import { daysBetween } from '../../lib/relativeDay';
import { haptic } from '../../lib/haptics';
import type { CalendarEvent } from '../../types';

// ホームの誕生日のパネル（2026-12-28 柴野）。フォロー中の作品のキャラを先に。
// 今日の人がいればその人（何人かいれば順に）、いない日はいちばん近い人。押すと誕生日の一覧（探すの「誕生日」）。
// フォロー中に1人もいなければ、全作品から同じように出す（決まりは lib/birthday の pickBirthday）。
// 誕生日の一覧はフォロー中の作品だけなので、その時は人数を出さず、押すとその人のページへ
// 試作: Obsidian Projects/fanhive-idea-mock-2026-12-27/home.html の ①

export default function HomeBirthday({ people: all, followIds, today, colorOf, onList, onOpen }: {
  /** 全作品の、これからの誕生日を近い順に（lib/birthday の upcomingBirthdays） */
  people: CalendarEvent[];
  followIds: Set<string>;
  today: string;
  colorOf: (e: CalendarEvent) => string;
  onList: () => void;
  onOpen: (e: CalendarEvent) => void;
}) {
  const isMine = (e: CalendarEvent) => !!e.workId && followIds.has(e.workId);
  const { people, mine } = pickBirthday(all, isMine, today);
  const at = useTurns(people.length, 4000);
  const e = people[at];
  if (!e?.date) return null;
  const isToday = e.date === today;
  const color = colorOf(e);
  const ink = isToday ? `color-mix(in srgb, ${color} 72%, var(--label-primary))` : 'var(--label-secondary)';
  const days = daysBetween(today, e.date);
  const name = birthdayName(e.title);
  // 長い名前は小さくして、切れるのをなるべく避ける
  const nameSize = [...name].length > 9 ? 15 : [...name].length > 7 ? 17 : 20;
  // 押した先の一覧（BirthdayShelf）の「12月 4人」と同じ数え方
  const month = mine ? all.filter((x) => isMine(x) && x.date!.slice(0, 7) === today.slice(0, 7)).length : 0;
  return (
    <button data-hint="home-birthday" onClick={() => { haptic.select(); if (mine) onList(); else onOpen(e); }}
      className="pressable mx-4 mt-2.5 w-[calc(100%-32px)] h-[70px] flex items-center gap-3 pl-2.5 pr-2.5 rounded-[16px] text-left"
      style={isToday
        ? { backgroundColor: `color-mix(in srgb, ${color} 20%, var(--bg-primary))`, transition: 'background-color 0.3s' }
        : { border: '1px solid var(--border-default)' }}>
      <span key={e.id} className="flex-1 min-w-0 flex items-center gap-3" style={{ animation: at ? 'birthdayIn 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both' : undefined }}>
        {isToday ? (
          <BirthdayArt name={name} color={color} bare className="w-[60px] h-[60px] flex-shrink-0" />
        ) : (
          <span className="w-14 h-14 rounded-[12px] flex-shrink-0 flex flex-col items-center justify-center gap-1 font-extrabold" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
            {days === 1 ? <span className="text-[17px] leading-none">明日</span> : (
              <>
                <span className="text-[11px] leading-none text-label-secondary">あと</span>
                <span className="text-[11px] leading-none whitespace-nowrap"><span className="num leading-none" style={{ fontSize: days >= 100 ? 20 : 28 }}>{days}</span>日</span>
              </>
            )}
          </span>
        )}
        <span className="flex-1 min-w-0 flex flex-col gap-1">
          <span className="flex items-center gap-2 text-[11px] font-bold leading-none" style={{ color: ink }}>
            {isToday ? '今日の誕生日' : '次の誕生日'}
            {people.length > 1 && people.length <= 6 && <TurnDots count={people.length} at={at} color={ink} size={4} />}
          </span>
          <span className="block truncate font-extrabold leading-[25px]" style={{ fontSize: nameSize }}>{name}</span>
          <span className="flex items-center gap-1.5 text-[13px] leading-none" style={{ color: ink }}>
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
            <span className="truncate leading-tight">{e.workName}</span>
            {!isToday && <span className="flex-shrink-0 font-bold leading-tight">{Number(e.date.slice(5, 7))}月{Number(e.date.slice(8))}日</span>}
          </span>
        </span>
      </span>
      <span className="flex-shrink-0 flex items-center gap-0.5 text-[13px] font-bold whitespace-nowrap" style={{ color: ink }}>
        {month > 0 && <span>今月 <span className="num font-extrabold" style={{ color: isToday ? ink : 'var(--label-primary)' }}>{month}</span>人</span>}
        <ChevronRight size={16} aria-hidden className="opacity-60" />
      </span>
    </button>
  );
}
