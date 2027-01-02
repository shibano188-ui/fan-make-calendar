import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import DateRangeCalendar from './DateRangeCalendar';
import { Pill, PillRow } from './EventEditForm';
import { MARKS } from '../board/boardModel';
import { todayStr } from '../../design/tokens';
import { prefersReducedMotion } from '../../lib/fluid';
import { logMoment } from '../../lib/screenLog';
import { SHOP_RETURN_EVENT, takeShopReturn } from '../../lib/shopReturn';
import { OWN_KINDS, OWN_LABEL, setOwnDate, useOwnDates, type OwnDate, type OwnKind } from '../../lib/ownDates';

// 詳細の「当落・支払い・お届けの日」。種類を1つ選んで日を押す（♡した人だけ・自分にだけ見える。2027-01-02）。
// 行とたたみ方は、すぐ下の「行く日」（VisitPicker）にそろえる

/** 「2/20」。今年でなければ年を頭に付ける */
const short = (d: string, today: string) => `${d.slice(0, 4) !== today.slice(0, 4) ? `${d.slice(0, 4)}/` : ''}${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 開いたときに選んでおく種類。これからの日でいちばん近いもの（全部過ぎていれば最後の日） */
function firstKind(dates: OwnDate[], goods: boolean, today: string): OwnKind {
  const sorted = [...dates].sort((a, b) => a.day.localeCompare(b.day));
  return (sorted.find((d) => d.day >= today) ?? sorted[sorted.length - 1])?.kind ?? (goods ? 'pay' : 'lot');
}

/** release … グッズの発売日。rough は時期だけで、day は仮の日。yen … 今の値段（幅がある時は null）。日と一緒に控える */
export default function OwnDatesRow({ eventId, goods, release, yen, onChange }: {
  eventId: string; goods: boolean; release?: { day: string; rough: boolean } | null; yen?: number | null; onChange?: () => void;
}) {
  const today = todayStr();
  const dates = useOwnDates(eventId);
  const [open, setOpen] = useState(false);
  /** 店から戻って開いた回か。たたんでも、この詳細を離れるまでヒントを重ねない（Hints.tsx が見る） */
  const [came, setCame] = useState(false);
  const [kind, setKind] = useState<OwnKind>('pay');
  /** 見せる月。日を消した時に動かさないよう、種類を選んだ時だけ決める */
  const [focus, setFocus] = useState<string | null>(null);
  const pick = (k: OwnKind) => {
    setKind(k);
    // お届けは発売の月から選ぶ。もう過ぎた月なら今のまま。ほかの種類へ戻ったら、今月に戻す
    const near = k === 'dlv' && release && release.day.slice(0, 7) >= today.slice(0, 7) ? release.day : null;
    setFocus(dayOf(k) ?? near ?? (kind === 'dlv' && k !== 'dlv' ? today : null));
  };
  const dayOf = (k: OwnKind) => dates.find((d) => d.kind === k)?.day ?? null;
  const day = dayOf(kind);

  // 画面の外に開くことがあるので、見える所まで送る
  const rootRef = useRef<HTMLDivElement>(null);
  const scroll = useRef<ScrollBehavior | null>('smooth');
  useEffect(() => {
    if (open && scroll.current) rootRef.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : scroll.current });
    scroll.current = 'smooth';
  }, [open]);

  // 店から戻ったら、1回だけ開いておく（shopReturn.ts）。画面を開いた時にもう戻っている分は、上から見せたまま送らない
  const latest = useRef({ open, dates });
  latest.current = { open, dates };
  useEffect(() => {
    const show = (how: ScrollBehavior | null) => {
      if (!takeShopReturn(eventId) || latest.current.open || latest.current.dates.length) return;
      logMoment('/own/back');
      scroll.current = how;
      setKind(firstKind([], goods, todayStr()));
      setFocus(null);
      setOpen(true);
      setCame(true);
    };
    show(null);
    const back = () => show('auto');
    window.addEventListener(SHOP_RETURN_EVENT, back);
    return () => window.removeEventListener(SHOP_RETURN_EVENT, back);
  }, [eventId]); // eslint-disable-line react-hooks/exhaustive-deps

  const dots: Record<string, string[]> = {};
  for (const d of dates) if (d.kind !== kind) (dots[d.day] ??= []).push(d.kind === 'pay' ? MARKS['〆'].color : 'var(--label-primary)');
  // 時期だけの発売日は仮の日なので、点を打たない
  if (kind === 'dlv' && release && !release.rough && release.day !== day) (dots[release.day] ??= []).push(MARKS['発'].color);

  return (
    <div ref={rootRef} data-own-back={came || undefined} className="flex flex-col scroll-mt-28 scroll-mb-28">
      <button className="pressable w-full flex items-center gap-2 min-h-[46px] text-left" aria-expanded={open}
        onClick={() => { if (open) logMoment('/own/fold'); else pick(firstKind(dates, goods, today)); setOpen((v) => !v); }}>
        <span className="flex-1 min-w-0 text-[13px] font-bold">当落・支払い・お届けの日</span>
        {!open && !dates.length ? <Plus data-alpha-clear size={16} className="text-label-secondary" /> : (
          <span data-alpha-clear className="flex items-center gap-0.5 text-[13px] font-bold">
            {open ? 'たたむ' : '変える'}
            <ChevronDown size={16} className="text-label-secondary" style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .25s' }} />
          </span>
        )}
      </button>
      {open && (
        <div className="flex flex-col gap-2 pb-3">
          <PillRow>
            {OWN_KINDS.map((k) => {
              const d = dayOf(k);
              return <Pill key={k} on={kind === k} onClick={() => pick(k)}>{OWN_LABEL[k]}{d && <> <span className="num">{short(d, today)}</span></>}</Pill>;
            })}
          </PillRow>
          {/* 開いている間は、右下の ＋α を引っこめる */}
          <div data-alpha-clear>
            <DateRangeCalendar single start={day} end={null} focus={focus} dots={dots} onRange={() => {}}
              onTap={(d) => { if (d !== day) logMoment(`/own/set/${kind}`); setOwnDate(eventId, kind, d === day ? null : d, yen); onChange?.(); }} />
          </div>
        </div>
      )}
    </div>
  );
}
