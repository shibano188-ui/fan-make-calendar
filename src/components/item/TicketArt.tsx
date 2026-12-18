import type { LucideIcon } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import { MARKS, momentsOf, undatedMoments, type Mark } from '../board/boardModel';
import { todayStr } from '../../design/tokens';
import BigCountdown from './BigCountdown';
import { countFace } from './ticketCount';
import { useLike } from '../../lib/likeStore';

// 画像の無い予定の「券」（2026-12-17 大型アップデート）。同じ種類のアイコンが並ぶと、どれも同じ絵に見えていたので、
// 予定ごとに違うもの＝日付を絵にする。書くのは本当のことだけ（残りの数などの演出はしない）。
// 大きい券は右が半券で、♡ を押すと穴が1つ開く。名前・値段は絵のすぐ下に出ているので、ここには入れない

type Face = { day: string; word: string; mark: Mark; time?: string };

const SHOWN: Mark[] = ['発', 'イ', '〆', '受'];
const timeOf = (e: CalendarEvent, m: Face): string | undefined => {
  const t = m.mark === '〆' ? e.schedules?.find((s) => s.kind === 'preorder' && s.end === m.day)?.endTime ?? (e.preorderEnd === m.day ? e.preorderEndTime : undefined)
    : m.mark === '受' ? e.schedules?.find((s) => s.kind === 'preorder' && s.start === m.day)?.time ?? (e.preorderStart === m.day ? e.preorderStartTime : undefined)
    : e.schedules?.find((s) => s.kind === 'session' && s.start === m.day)?.time ?? (e.date === m.day ? e.time : undefined);
  return t?.slice(0, 5) || undefined;
};

/** 券に書く日。main＝発売・開催（無ければ締切）、stub＝予約の締切、near＝いちばん近い日（小さい券に1つだけ出す） */
export function ticketFaces(e: CalendarEvent, today = todayStr()): { main: Face | null; stub: Face | null; near: Face | null; vague: string | null } {
  // 予定そのものの日だけ（人が選んだ「行く日」は、その日が開催の日とは限らないので使わない）
  const all = momentsOf({ ...e, visits: undefined }).filter((m) => SHOWN.includes(m.mark))
    .map((m): Face => ({ day: m.day, mark: m.mark, word: m.mark === 'イ' ? '開催' : MARKS[m.mark].short }))
    .map((f) => ({ ...f, time: timeOf(e, f) })).sort((a, b) => a.day.localeCompare(b.day));
  const next = (list: Face[]) => list.find((f) => f.day >= today) ?? list[list.length - 1] ?? null;
  const deadline = next(all.filter((f) => f.mark === '〆'));
  const open = next(all.filter((f) => f.mark === '発' || f.mark === 'イ'));
  const vague = open ? null : undatedMoments([e], today)[0]?.label ?? null;
  const main = open ?? (vague ? null : deadline ?? next(all));
  return { main, stub: main === deadline ? null : deadline, near: next(all), vague };
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const wd = (d: string) => '日月火水木金土'[new Date(`${d}T00:00:00`).getDay()];

export default function TicketArt({ event, size, Icon, label, bg, ink, action, count, className = '' }: {
  event: CalendarEvent; size: 'md' | 'lg'; Icon: LucideIcon; label: string; bg: string; ink: string; /** 下にボタンを重ねる（その分、券を上へ） */ action?: boolean; /** 残り日数。あれば主役にして、その日を半券に書く（詳細） */ count?: { label: string; value: string } | null; className?: string;
}) {
  const { liked } = useLike(event.id, { liked: !!event.likedByMe, count: event.likes ?? 0 });
  const { main, stub, near, vague } = ticketFaces(event);
  const red = (f: Face | null) => (f?.mark === '〆' && f.day >= todayStr() ? MARKS['〆'].color : undefined);

  const face = count ? countFace(event, count.label + count.value) : null;
  const faceRed = face?.word === '締切' ? MARKS['〆'].color : undefined;

  if (size === 'md') {
    // 一覧のタイル。日付1つと種類のアイコンだけ。幅の違うタイルに合わせて字も変える
    // cqw は iOS 16 から。効かない端末では style の cqw が捨てられ、class の固定の大きさ（幅128pxのタイルと同じ）が残る
    return (
      <div data-noimage-art className={`relative w-full h-full flex flex-col items-center justify-center overflow-hidden ${className}`} style={{ background: bg, color: ink, containerType: 'inline-size' }}>
        {near ? (
          <>
            <span className="num text-[38px] font-extrabold leading-none tracking-[-0.04em]" style={{ fontSize: '30cqw' }}>{md(near.day)}</span>
            <span className="flex items-center gap-1 mt-2 text-[13px] font-bold leading-none" style={{ fontSize: 'max(11px, 10cqw)', marginTop: '6cqw', gap: '3cqw' }}>
              <Icon aria-hidden color={ink} strokeWidth={2} style={{ width: '1.3em', height: '1.3em' }} />{near.word}
            </span>
          </>
        ) : <Icon aria-hidden color={ink} strokeWidth={1.7} style={{ width: '42%', height: '42%' }} />}
      </div>
    );
  }

  return (
    <div data-noimage-art className={`relative w-full h-full flex flex-col items-center justify-center overflow-hidden px-5 py-4 ${action ? 'pb-[52px]' : ''} ${className}`} style={{ background: bg }}>
      <div className="w-full max-w-[340px] flex-1 min-h-[104px] max-h-[170px] self-center flex" style={{ color: 'var(--label-primary)' }}>
        <div className="flex-1 min-w-0 rounded-[12px] flex flex-col justify-center pl-5 pr-3" style={{ backgroundColor: 'var(--bg-primary)' }}>
          {count && face ? <BigCountdown label={count.label} value={count.value} rollKey={`left:${event.id}:${count.label}`} large /> : (<>
          <span className="text-[13px] font-bold" style={{ color: red(main) ?? 'var(--label-secondary)' }}>{main ? main.word : vague?.includes(' ') ? vague.split(' ')[0] : label}</span>
          {main ? (
            <span className="mt-1.5 flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="num text-[44px] font-extrabold leading-none tracking-[-0.04em]">{md(main.day)}</span>
              <span className="text-[15px] font-bold">{wd(main.day)}</span>
            </span>
          ) : <span className="mt-1.5 text-[24px] font-extrabold leading-tight">{vague && vague.includes(' ') ? vague.split(' ').slice(1).join(' ') : '日付未定'}</span>}
          {main?.time && <span className="num mt-1.5 text-[15px] font-bold">{main.time}</span>}
          </>)}
        </div>
        {/* 半券。左の辺が切り取り線 */}
        <div className="relative w-[34%] flex-shrink-0 rounded-[12px] flex flex-col items-center justify-center text-center" style={{ backgroundColor: 'var(--bg-primary)' }}>
          <span aria-hidden className="absolute left-0 top-3 bottom-3 border-l-2 border-dashed" style={{ borderColor: bg }} />
          {face ? (
            <>
              <span className="text-[13px] font-bold" style={{ color: faceRed ?? 'var(--label-secondary)' }}>{face.word}</span>
              {face.day ? <span className="num mt-1 text-[28px] font-extrabold leading-none" style={{ color: faceRed }}>{md(face.day)}</span>
                : <span className="mt-1 text-[17px] font-extrabold leading-tight">{face.rough}</span>}
              {face.day && <span className="mt-1.5 text-[13px] font-bold">{wd(face.day)}{face.time && <span className="num ml-1">{face.time.slice(0, 5)}</span>}</span>}
            </>
          ) : stub ? (
            <>
              <span className="text-[13px] font-bold" style={{ color: red(stub) ?? 'var(--label-secondary)' }}>{stub.word}</span>
              <span className="num mt-1 text-[24px] font-extrabold leading-none" style={{ color: red(stub) }}>{md(stub.day)}</span>
              {stub.time && <span className="num mt-1 text-[13px] font-bold">{stub.time}</span>}
            </>
          ) : (
            <>
              <Icon aria-hidden strokeWidth={1.6} style={{ width: 34, height: 34, color: ink }} />
              <span className="mt-1.5 text-[11px] font-bold text-label-secondary">{label}</span>
            </>
          )}
          {/* 入鋏。♡ した予定だけ、券に穴が開いている */}
          {liked && <span data-ticket-hole aria-hidden className="absolute top-2 right-2 w-[14px] h-[14px] rounded-full" style={{ background: bg, animation: 'swipePop .45s cubic-bezier(0.34,1.56,0.64,1) both' }} />}
        </div>
      </div>
    </div>
  );
}
