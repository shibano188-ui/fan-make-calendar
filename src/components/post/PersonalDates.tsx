import { useState, type ReactNode } from 'react';
import Chip from '../ui/Chip';
import DateRangeCalendar from '../item/DateRangeCalendar';
import { Pill, PillRow } from '../item/EventEditForm';
import { MARKS } from '../board/boardModel';
import { todayStr } from '../../design/tokens';
import { haptic } from '../../lib/haptics';

// 自分の予定の日付（2027-01-02）。「発売日」と「予約・受注」に分かれていた欄を1つの並びにした。
// 札で「受付開始・締切・発売（開催）」を選び、下のカレンダーで日を押す。形は詳細の「当落・支払い・お届けの日」（OwnDatesRow）と同じ

export type PersonalDateValue = {
  date: string; endDate: string; time: string; endTime: string;
  preStart: string; preStartTime: string; preEnd: string; preEndTime: string;
};
type Field = 'preStart' | 'preEnd' | 'date';
const TIME_OF = { preStart: 'preStartTime', preEnd: 'preEndTime', date: 'time' } as const;

/** 「2/20」。今年でなければ年を頭に付ける */
const short = (d: string) => `${d.slice(0, 4) !== todayStr().slice(0, 4) ? `${d.slice(0, 4)}/` : ''}${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export default function PersonalDates({ goods, value: v, onChange, month, vagueLabel, vague, onVague }: {
  goods: boolean; value: PersonalDateValue; onChange: (patch: Partial<PersonalDateValue>) => void;
  /** 何も入っていない時に開く月（カレンダーで見ていた月の日付） */
  month?: string | null;
  /** 発売（開催）が時期だけの時の字（「3月中旬」など）。無ければ null */
  vagueLabel: string | null;
  /** 時期を選ぶ欄（みんなの投稿と同じ物） */
  vague: ReactNode;
  onVague: () => void;
}) {
  const [field, setField] = useState<Field>('date');
  // 時刻の欄を出しているか。押していなければ、時刻が入っている時だけ
  const [timed, setTimed] = useState<Partial<Record<Field, boolean>>>({});
  const [picked, setPicked] = useState(false);
  const main = goods ? '発売' : '開催';
  const isVague = field === 'date' && !!vagueLabel;
  const day = isVague ? '' : v[field];
  const end = field === 'date' && v.endDate !== v.date ? v.endDate : '';
  const hasTime = timed[field] ?? !!v[TIME_OF[field]];

  const tap = (d: string) => {
    setPicked(true);
    if (d === day && !end) { onChange(field === 'date' ? { date: '', endDate: '' } : { [field]: '' }); return; }
    if (field === 'date') onChange({ date: d, endDate: d });
    // 締切が受付開始より前になったら、後から入れた方を残す
    else if (field === 'preStart') onChange({ preStart: d, ...(v.preEnd && v.preEnd < d ? { preEnd: '', preEndTime: '' } : {}) });
    else onChange({ preEnd: d, ...(v.preStart && v.preStart > d ? { preStart: '', preStartTime: '' } : {}) });
  };
  const toggleTime = () => {
    haptic.select();
    if (hasTime) onChange(field === 'date' ? { time: '', endTime: '' } : { [TIME_OF[field]]: '' });
    setTimed((t) => ({ ...t, [field]: !hasTime }));
  };

  const pills: [Field, string, string][] = [
    ['preStart', '受付開始', v.preStart && short(v.preStart)],
    ['preEnd', '締切', v.preEnd && short(v.preEnd)],
    ['date', main, vagueLabel ?? (v.date ? `${short(v.date)}${v.endDate && v.endDate !== v.date ? `〜${short(v.endDate)}` : ''}` : '')],
  ];
  const dots: Record<string, string[]> = {};
  const dot = (d: string, c: string) => { if (d) (dots[d] ??= []).push(c); };
  if (field !== 'preStart') dot(v.preStart, MARKS['受'].color);
  if (field !== 'preEnd') dot(v.preEnd, MARKS['〆'].color);
  if (field !== 'date' && !vagueLabel) dot(v.date, MARKS[goods ? '発' : 'イ'].color);

  const timeInput = (key: 'time' | 'endTime' | 'preStartTime' | 'preEndTime', label: string) => (
    <input type="time" aria-label={label} value={v[key]} onChange={(e) => onChange({ [key]: e.target.value })}
      className="h-9 rounded-[12px] px-3 text-[15px] outline-none" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }} />
  );

  return (
    <div className="flex flex-col gap-2">
      <PillRow>
        {pills.map(([k, label, d]) => <Pill key={k} on={field === k} onClick={() => setField(k)}>{label}{d && <> <span className="num">{d}</span></>}</Pill>)}
      </PillRow>
      {isVague ? vague : (
        <DateRangeCalendar single={field !== 'date'} start={day || null} end={end || null} focus={day || (picked ? null : month)} dots={dots}
          onTap={tap} onRange={(a, b) => { setPicked(true); onChange({ date: a, endDate: b }); }} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!isVague && <Chip active={!hasTime} onClick={toggleTime}>終日</Chip>}
        {field === 'date' && <Chip active={isVague} onClick={() => { haptic.select(); setPicked(true); onVague(); }}>日付未定</Chip>}
        {!isVague && hasTime && (
          <span className="flex items-center gap-1.5">
            {timeInput(TIME_OF[field], '時刻')}
            {field === 'date' && <><span className="text-[13px] text-label-secondary">〜</span>{timeInput('endTime', '終わりの時刻')}</>}
          </span>
        )}
      </div>
    </div>
  );
}
