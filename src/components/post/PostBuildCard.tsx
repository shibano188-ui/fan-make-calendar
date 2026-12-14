import { CalendarDays, Clock3, MapPin, Tag, Sparkles, Check } from 'lucide-react';
import type { PartialEvent } from '../../lib/partialEvents';

// 投稿画面で、AI がポストを読んでいる間に見せる予定のカード（2026-12-16 柴野）。
// 読めた順に、画像 → 名前（1文字ずつ）→ 日付 → 締切 → 値段 → 場所 が入っていく。演出で待たせているのではなく、
// AI が実際に書いた分をそのまま出している（api/parse-event.ts の stream）。読み終えたら、そのまま確認のカードになる。
//   phase: post = ポストを取りに行っている ／ ai = AI が書いている ／ done = できあがり（フォームの今の値を出す）

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
function dayText(ymd?: string, label?: string): string | null {
  const m = ymd?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const year = d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}年` : '';
  if (label) return `${year}${d.getMonth() + 1}月${label}`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`;
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2.5" style={{ animation: 'slideUpIn 0.32s cubic-bezier(0.2, 0.9, 0.3, 1.2) both' }}>
      <span className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0"
        style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 16%, transparent)', color: 'var(--accent-text)' }}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-[10px] text-label-tertiary leading-none">{label}</span>
        <span className="block text-[14px] font-semibold leading-snug mt-0.5 truncate">{value}</span>
      </span>
    </div>
  );
}

const Bar = ({ w }: { w: string }) => <div className="h-3 rounded-full animate-pulse" style={{ width: w, backgroundColor: 'var(--fill-tertiary)' }} />;

export default function PostBuildCard({ image, event, phase, goods }: {
  image: string | null; event: PartialEvent; phase: 'post' | 'ai' | 'done';
  /** グッズか（日付の呼び方を「発売日」にする）。読んでいる途中は分からないので渡さなくてよい */
  goods?: boolean;
}) {
  const working = phase !== 'done';
  const date = dayText(event.date, event.dateLabel);
  const end = event.endDate && event.endDate !== event.date && !event.dateLabel ? dayText(event.endDate) : null;
  const rows: React.ReactNode[] = [];
  if (date) rows.push(<Row key="d" icon={<CalendarDays size={15} />} label={goods === undefined ? '日付' : goods ? '発売日' : '開催日'} value={`${date}${end ? ` 〜 ${end}` : ''}${event.time ? ` ${event.time}` : ''}`} />);
  if (event.isOrderMade && (event.preorderStart || event.preorderEnd)) {
    const s = dayText(event.preorderStart), e = dayText(event.preorderEnd);
    rows.push(<Row key="p" icon={<Clock3 size={15} />} label="予約・受付" value={s && e && s !== e ? `${s} 〜 ${e}` : e ? `${e} まで` : `${s} から`} />);
  }
  if (event.price) rows.push(<Row key="y" icon={<Tag size={15} />} label="値段" value={`${event.price.toLocaleString()}円`} />);
  if (event.prefecture || event.locationDetail) rows.push(<Row key="l" icon={<MapPin size={15} />} label="場所" value={[event.prefecture, event.locationDetail].filter(Boolean).join(' ')} />);

  return (
    <div className="rounded-[18px] overflow-hidden" role={working ? 'status' : undefined} aria-label={working ? 'AIが読み取っています' : undefined}
      style={{ backgroundColor: 'var(--bg-secondary)', border: `1px solid ${working ? 'color-mix(in srgb, var(--accent-color) 55%, transparent)' : 'var(--separator, rgba(128,128,128,0.2))'}`, transition: 'border-color 0.4s' }}>
      {/* 画像。ポストを取ってきたら出す（投稿した本人にだけ見える） */}
      {(phase === 'post' || image) && (
        <div className="relative w-full" style={{ aspectRatio: '16 / 9', backgroundColor: 'var(--fill-tertiary)' }}>
          {image
            ? <img src={image} alt="" className="absolute inset-0 w-full h-full object-cover" style={{ animation: 'fadeIn 0.5s both' }} />
            : <div className="absolute inset-0 animate-pulse" style={{ backgroundColor: 'var(--fill-tertiary)' }} />}
        </div>
      )}
      <div className="px-4 pt-3.5 pb-4">
        {/* 作品とカテゴリ */}
        <div className="flex items-center gap-1.5 min-h-[18px]">
          {event.work ? <span className="text-[12px] font-semibold truncate" style={{ color: 'var(--accent-text)', animation: 'fadeIn 0.3s both' }}>{event.work}</span> : working && <Bar w="34%" />}
          {event.category && <span className="text-[10px] px-1.5 py-[1px] rounded-full flex-shrink-0" style={{ backgroundColor: 'var(--fill-tertiary)', animation: 'fadeIn 0.3s both' }}>{event.category}</span>}
        </div>
        {/* 名前。書いている間は、うしろに点滅する棒を出す */}
        <div className="mt-1.5 min-h-[26px]">
          {event.title
            ? <p className="text-[18px] font-extrabold leading-[1.4]">{event.title}{working && <span className="inline-block w-[2px] h-[18px] ml-0.5 align-[-3px] animate-pulse" style={{ backgroundColor: 'var(--accent-color)' }} />}</p>
            : <div className="flex flex-col gap-2 pt-1"><Bar w="88%" /><Bar w="56%" /></div>}
        </div>
        <div className="flex flex-col gap-2.5 mt-3.5">
          {rows}
          {working && rows.length < 2 && <div className="flex flex-col gap-2.5 pt-0.5"><Bar w="62%" />{rows.length === 0 && <Bar w="44%" />}</div>}
        </div>
        {event.memo && !working && <p className="text-[12px] text-label-secondary leading-relaxed mt-3 line-clamp-3 whitespace-pre-line">{event.memo}</p>}
        {/* 今していること */}
        <div className="flex items-center gap-1.5 mt-4 text-[12px] font-semibold" style={{ color: working ? 'var(--accent-text)' : 'var(--label-secondary)' }}>
          {working
            ? <><Sparkles size={14} className="animate-pulse" />{phase === 'post' ? 'ポストを読んでいます…' : '予定を作っています…'}</>
            : <><Check size={14} />読み取りました。合っていれば投稿できます</>}
        </div>
      </div>
    </div>
  );
}
