import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import DateRangeCalendar from './DateRangeCalendar';
import { Pill, PillRow } from './EventEditForm';
import { MARKS } from '../board/boardModel';
import { todayStr } from '../../design/tokens';
import { prefersReducedMotion } from '../../lib/fluid';
import { logMoment } from '../../lib/screenLog';
import { OWN_KINDS, OWN_LABEL, setOwnDate, useOwnDates, type OwnKind } from '../../lib/ownDates';

// 詳細の「当落・支払い・届く日」。札を押すとその場でカレンダーが開き、日を押す（♡した人だけ・自分にだけ見える。2027-01-02）。
// 札は初めから見せておく。買った時も、もう買ってある物も、1回押せば入れられる（2027-01-03 柴野）

/** 「2/20」。今年でなければ年を頭に付ける */
const short = (d: string, today: string) => `${d.slice(0, 4) !== today.slice(0, 4) ? `${d.slice(0, 4)}/` : ''}${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** release … グッズの発売日。rough は時期だけで、day は仮の日。yen … 今の値段（幅がある時は null）。日と一緒に控える */
export default function OwnDatesRow({ eventId, release, yen, onChange }: {
  eventId: string; release?: { day: string; rough: boolean } | null; yen?: number | null; onChange?: () => void;
}) {
  const today = todayStr();
  const dates = useOwnDates(eventId);
  /** 開いている札。null は閉じている */
  const [kind, setKind] = useState<OwnKind | null>(null);
  const open = kind !== null;
  /** 見せる月。日を消した時に動かさないよう、札を押した時だけ決める */
  const [focus, setFocus] = useState<string | null>(null);
  const dayOf = (k: OwnKind) => dates.find((d) => d.kind === k)?.day ?? null;
  const day = kind && dayOf(kind);
  const tap = (k: OwnKind) => {
    if (k === kind) { logMoment('/own/fold'); setKind(null); return; }
    setKind(k);
    // 届く日は発売の月から選ぶ。もう過ぎた月なら今のまま。ほかの種類へ戻ったら、今月に戻す
    const near = k === 'dlv' && release && release.day.slice(0, 7) >= today.slice(0, 7) ? release.day : null;
    setFocus(dayOf(k) ?? near ?? (kind === 'dlv' ? today : null));
  };
  /** 日を入れたら閉じる（札に日が出る）。消した時は、選び直せるように開けておく */
  const choose = (d: string) => {
    if (!kind) return;
    if (d !== day) { logMoment(`/own/set/${kind}`); setKind(null); }
    setOwnDate(eventId, kind, d === day ? null : d, yen);
    onChange?.();
  };

  // 画面の外に開くことがあるので、見える所まで送る
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) rootRef.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [open]);

  const dots: Record<string, string[]> = {};
  for (const d of dates) if (d.kind !== kind) (dots[d.day] ??= []).push(d.kind === 'pay' ? MARKS['〆'].color : 'var(--label-primary)');
  // 時期だけの発売日は仮の日なので、点を打たない
  if (kind === 'dlv' && release && !release.rough && release.day !== day) (dots[release.day] ??= []).push(MARKS['発'].color);

  return (
    <div ref={rootRef} className="flex flex-col scroll-mt-28 scroll-mb-28">
      <div role="group" aria-label="当落・支払い・届く日" className="flex items-center min-h-[46px] py-[7px]">
        <div data-alpha-clear>
          <PillRow>
            {OWN_KINDS.map((k) => {
              const d = dayOf(k);
              return <Pill key={k} on={kind === k} onClick={() => tap(k)}>
                {/* まだ日が無い札は、＋ が無いと押せない印に見える */}
                {!d && <Plus size={14} className="inline -mt-0.5 -ml-0.5 mr-0.5" />}
                {OWN_LABEL[k]}{d && <> <span className="num">{short(d, today)}</span></>}
              </Pill>;
            })}
          </PillRow>
        </div>
      </div>
      {/* 開いている間は、右下の ＋α を引っこめる */}
      {open && (
        <div data-alpha-clear className="pb-3">
          <DateRangeCalendar single start={day} end={null} focus={focus} dots={dots} onRange={() => {}} onTap={choose} />
        </div>
      )}
    </div>
  );
}
