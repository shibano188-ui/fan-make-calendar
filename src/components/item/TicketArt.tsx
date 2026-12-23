import { useLayoutEffect, useRef, useState } from 'react';
import type { CalendarEvent } from '../../types';
import { MARKS, momentsOf, undatedMoments, type Mark } from '../board/boardModel';
import { todayStr } from '../../design/tokens';
import BigCountdown from './BigCountdown';
import { countFace } from './ticketCount';
import { useLike } from '../../lib/likeStore';
import GoodsShape from './GoodsShape';

// 画像の無い予定の「券」（2026-12-17 大型アップデート）。同じ種類のアイコンが並ぶと、どれも同じ絵に見えていたので、
// 予定ごとに違うもの＝日付を絵にする。書くのは本当のことだけ（残りの数などの演出はしない）。
// 大きい券は右が半券で、♡ を押すと穴が1つ開く。名前・値段は絵のすぐ下に出ているので、ここには入れない
// 2026-12-19 メンバーの意見で、グッズの形のシルエット（goodsShapes.ts）を主役に戻した。タイルは形＋日付、大きい券は上に形を置く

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

export default function TicketArt({ event, size, kind, label, bg, ink, action, count, className = '' }: {
  event: CalendarEvent; size: 'md' | 'lg'; /** シルエットの形（goodsShapes.ts のキー） */ kind: string; label: string; bg: string; ink: string; /** 下にボタンを重ねる（その分、券を上へ） */ action?: boolean; /** 残り日数。あれば主役にして、その日を半券に書く（詳細） */ count?: { label: string; value: string } | null; className?: string;
}) {
  const { liked } = useLike(event.id, { liked: !!event.likedByMe, count: event.likes ?? 0 });
  // 大きい券の形は、日付・残り日数の字の右に空いた幅に合わせる（3桁の日数や 12/24 では入らないので出さない）
  const mainRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [shapeW, setShapeW] = useState(0);
  useLayoutEffect(() => {
    const m = mainRef.current, t = textRef.current;
    if (!m || !t) return;
    // 左の余白20・右の余白12・字との間10
    const fit = () => { const room = m.clientWidth - t.offsetWidth - 42; setShapeW(room >= 40 ? Math.min(76, room) : 0); };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(m); ro.observe(t);
    return () => ro.disconnect();
  }, [size]);
  const { main, stub, near, vague } = ticketFaces(event);
  const red = (f: Face | null) => (f?.mark === '〆' && f.day >= todayStr() ? MARKS['〆'].color : undefined);

  const face = count ? countFace(event, count.label + count.value) : null;
  const faceRed = face?.word === '締切' ? MARKS['〆'].color : undefined;

  if (size === 'md') {
    // 一覧のタイル。グッズの形と、いちばん近い日付1つだけ。幅の違うタイルに合わせて大きさも変える
    // cqw は iOS 16 から。効かない端末では style の cqw が捨てられ、class の固定の大きさ（幅128pxのタイルと同じ）が残る
    return (
      <div data-noimage-art className={`relative w-full h-full flex flex-col items-center justify-center overflow-hidden ${className}`} style={{ background: bg, color: ink, containerType: 'inline-size' }}>
        <GoodsShape kind={kind} className={near ? 'w-[60px] h-[60px]' : 'w-[64px] h-[64px]'} style={{ width: near ? '47cqw' : '50cqw', height: near ? '47cqw' : '50cqw' }} />
        {near && (
          // flex で並べない（2026-12-20 iPad で日付と「発売」が重なった）。cqw の字の大きさは、WebKit で幅を測った後に変わることがあり、
          // flex は測った幅のまま並べるので隣にはみ出す。ふつうの文字の並びなら、描くときの大きさで並び直す
          <span className="num block mt-1.5 text-[17px] font-extrabold leading-none tracking-[-0.02em] whitespace-nowrap" style={{ fontSize: '13.5cqw', marginTop: '5cqw', color: `color-mix(in srgb, ${ink} 60%, var(--label-primary))` }}>
            {md(near.day)}<span className="ml-1 text-[11px] font-bold tracking-normal" style={{ fontSize: 'max(10px, 8.5cqw)', marginLeft: '2.5cqw' }}>{near.word}</span>
          </span>
        )}
      </div>
    );
  }

  return (
    <div data-noimage-art className={`relative w-full h-full flex flex-col items-center justify-center overflow-hidden px-5 py-4 ${action ? 'pb-[52px]' : ''} ${className}`} style={{ background: bg }}>
      <div className="w-full max-w-[340px] flex-1 min-h-[104px] max-h-[170px] self-center flex" style={{ color: 'var(--label-primary)' }}>
        <div ref={mainRef} className="relative flex-1 min-w-0 rounded-[12px] flex flex-col justify-center pl-5 pr-3" style={{ backgroundColor: 'var(--bg-primary)' }}>
          {/* 券に刷ったグッズの形（右の空いている所）。日付・残り日数の字には重ねない */}
          {shapeW > 0 && <GoodsShape kind={kind} color={ink} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ width: shapeW, height: shapeW, maxHeight: 'calc(100% - 16px)' }} />}
          <div ref={textRef} className="w-fit max-w-full flex flex-col">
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
              <GoodsShape kind={kind} color={ink} style={{ width: 40, height: 40 }} />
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
