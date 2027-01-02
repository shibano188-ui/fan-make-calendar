import { useEffect, useMemo, useState } from 'react';
import type { Work } from '../lib/api';
import { displayImageUrls } from '../lib/image';
import { logMoment } from '../lib/screenLog';
import { stripWorkName } from '../lib/stripWorkName';
import { buildWorkColorMap } from '../lib/workColors';
import { nearestInWork } from './autoadd/tourDeck';
import { MARKS, type Moment } from './board/boardModel';
import NoImageArt from './item/NoImageArt';
import OptImg from './ui/OptImg';
import RollNumber from './ui/RollNumber';
import type { CalendarEvent } from '../types';

// 作品選びの「次へ」の上。最後に選んだ作品のいちばん近い1件と、ほかの予定の数。近い1件が無い作品は、予定の数だけ

export default function OnboardingNear({ pool, picked, count, today, left }: {
  /** 選んだ作品の今ある予定（まだ読めていなければ null） */
  pool: CalendarEvent[] | null;
  /** 新しく選んだ作品が先頭 */
  picked: Work[]; count: number; today: string;
  /** あといくつまで誘うか */
  left: number;
}) {
  const last = picked[0]?.id;
  const near = useMemo(() => (pool && last ? nearestInWork(pool, last, today) : null), [pool, last, today]);
  const colors = useMemo(() => buildWorkColorMap(picked), [picked]);
  // 締切の行が出る人が多いかを数える（発売ばかりなら、この行は要らない）
  const ready = !!pool && !!last;
  useEffect(() => {
    if (ready) logMoment(`/onboarding/works/${!near ? 'none' : near.mark === '〆' ? 'deadline' : near.mark === '発' ? 'release' : 'event'}`);
  }, [ready, last]); // eslint-disable-line react-hooks/exhaustive-deps
  const grow = { animation: 'countGrow .36s ease' };
  return (
    <>
      {near ? <NearRow m={near} today={today} color={colors.get(near.e.workId ?? '')} /> : count > 0 ? (
        <p className="flex items-baseline gap-1 text-[15px] font-bold">予定
          <b key={count} className="num text-[32px] leading-none font-extrabold inline-block origin-bottom" style={grow}><RollNumber value={count} rollKey="onboarding-count" from="up" /></b>件
        </p>
      ) : <span />}
      <div className="flex-shrink-0 flex flex-col items-end text-[15px] leading-snug font-bold">
        {near && count > 1 && (
          <p>+<b key={count} className="num text-[17px] font-extrabold inline-block origin-bottom" style={grow}><RollNumber value={count - 1} rollKey="onboarding-more" from="up" /></b>件</p>
        )}
        {left > 0 && <p className="text-label-secondary">あと<span className="num">{left}</span>つ</p>}
      </div>
    </>
  );
}

/** いちばん近い1件。見せるだけで押せない */
function NearRow({ m, today, color }: { m: Moment; today: string; color?: string }) {
  const { e, day, mark } = m;
  const src = displayImageUrls(e.imageUrl, e.authorId)[0];
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex-1 min-w-0 flex items-center gap-2.5">
      <span className="w-11 h-11 rounded-[12px] overflow-hidden flex-shrink-0" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
        {src && err !== src
          ? <OptImg src={src} w={192} alt="" className="w-full h-full object-contain" onError={() => setErr(src)} />
          : <NoImageArt category={e.category} color={color} size="sm" />}
      </span>
      <span className="min-w-0 leading-snug">
        <b className="block text-[13px]" style={{ color: MARKS[mark].color }}>{MARKS[mark].short} <span className="num">{day.slice(0, 4) !== today.slice(0, 4) && `${day.slice(0, 4)}/`}{Number(day.slice(5, 7))}/{Number(day.slice(8))}</span></b>
        <span className="block truncate text-[15px] font-bold">{stripWorkName(e.title, e.workName)}</span>
      </span>
    </div>
  );
}
