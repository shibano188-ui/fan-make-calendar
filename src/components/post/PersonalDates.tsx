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
type Field = 'preStart' | 'preEnd' | 'date' | 'endDate';
const TIME_OF = { preStart: 'preStartTime', preEnd: 'preEndTime', date: 'time', endDate: 'time' } as const;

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
  const [timed, setTimed] = useState<Partial<Record<(typeof TIME_OF)[Field], boolean>>>({});
  const [picked, setPicked] = useState(false);
  // 終わりを消した直後（すぐ選び直せるよう、見ている月を動かさない）
  const [cleared, setCleared] = useState(false);
  const main = goods ? '発売' : '開催';
  // 発売（開催）の始まりか終わりを選んでいる
  const isMain = field === 'date' || field === 'endDate';
  const isVague = isMain && !!vagueLabel;
  const end = v.endDate !== v.date ? v.endDate : '';
  const day = isVague ? '' : isMain ? v.date : v[field];
  const timeKey = TIME_OF[field];
  const hasTime = timed[timeKey] ?? !!v[timeKey];

  const tap = (d: string) => {
    setPicked(true);
    if (field === 'endDate') {
      // 始まりより前なら1日にする。入っている終わりをもう一度押したら、終わりを消す
      onChange(d < v.date ? { date: d, endDate: d } : { endDate: d === end ? v.date : d });
      setCleared(d === end);
    } else if (field === 'date') {
      // 期間の途中なら、始まりだけを動かす（月をまたぐ期間でも終わりを失わない）
      if (end && d < end) onChange({ date: d });
      else if (d === v.date) onChange({ date: '', endDate: '' });
      else onChange({ date: d, endDate: d });
    } else if (d === day) onChange({ [field]: '' });
    // 締切が受付開始より前になったら、後から入れた方を残す
    else if (field === 'preStart') onChange({ preStart: d, ...(v.preEnd && v.preEnd < d ? { preEnd: '', preEndTime: '' } : {}) });
    else onChange({ preEnd: d, ...(v.preStart && v.preStart > d ? { preStart: '', preStartTime: '' } : {}) });
  };
  const toggleTime = () => {
    haptic.select();
    if (hasTime) onChange(isMain ? { time: '', endTime: '' } : { [timeKey]: '' });
    setTimed((t) => ({ ...t, [timeKey]: !hasTime }));
  };

  const pills: [Field, string, string][] = [
    ['preStart', '受付開始', v.preStart && short(v.preStart)],
    ['preEnd', '締切', v.preEnd && short(v.preEnd)],
    ['date', main, vagueLabel ?? (v.date && short(v.date))],
    // 月をまたぐ期間も入れられるよう、終わりは別に選ぶ（日付の修正＝EventEditForm と同じ）
    ...(v.date && !vagueLabel ? [['endDate', '終わり', end && short(end)] as [Field, string, string]] : []),
  ];
  const dots: Record<string, string[]> = {};
  const dot = (d: string, c: string) => { if (d) (dots[d] ??= []).push(c); };
  if (field !== 'preStart') dot(v.preStart, MARKS['受'].color);
  if (field !== 'preEnd') dot(v.preEnd, MARKS['〆'].color);
  if (!isMain && !vagueLabel) { const c = MARKS[goods ? '発' : 'イ'].color; dot(v.date, c); dot(end, c); }

  const timeInput = (key: 'time' | 'endTime' | 'preStartTime' | 'preEndTime', label: string) => (
    <input type="time" aria-label={label} value={v[key]} onChange={(e) => onChange({ [key]: e.target.value })}
      className="h-9 rounded-[12px] px-3 text-[15px] outline-none" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }} />
  );

  return (
    <div className="flex flex-col gap-2">
      <PillRow>
        {pills.map(([k, label, d]) => <Pill key={k} on={field === k} onClick={() => { setField(k); setCleared(false); }}>{label}{d && <> <span className="num">{d}</span></>}</Pill>)}
      </PillRow>
      {isVague ? vague : (
        <DateRangeCalendar single={!isMain} start={day || null} end={(isMain && end) || null} focus={field === 'endDate' ? end || (cleared ? null : day) : day || (picked ? null : month)} dots={dots}
          onTap={tap} onRange={(a, b) => { setPicked(true); onChange({ date: a, endDate: b }); }} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!isVague && <Chip active={!hasTime} onClick={toggleTime}>終日</Chip>}
        {isMain && <Chip active={isVague} onClick={() => { haptic.select(); setPicked(true); setField('date'); onVague(); }}>日付未定</Chip>}
        {!isVague && hasTime && (
          <span className="flex items-center gap-1.5">
            {timeInput(timeKey, '時刻')}
            {isMain && <><span className="text-[13px] text-label-secondary">〜</span>{timeInput('endTime', '終わりの時刻')}</>}
          </span>
        )}
      </div>
    </div>
  );
}
