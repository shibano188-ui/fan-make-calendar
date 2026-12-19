import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, BellRing, CalendarCheck, Heart, MapPin, Share2, SmilePlus, Sparkles } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import type { PartialEvent } from '../../lib/partialEvents';
import { MARKS, type Mark } from '../board/boardModel';
import Burst from './Burst';
import StageStepper from '../item/StageStepper';
import { haptic } from '../../lib/haptics';
import { spring, prefersReducedMotion } from '../../lib/fluid';
import { deriveItemType, isDateUncertain, itemDateLines, stageFlow, todayStr } from '../../design/tokens';
import { countdownLabel } from '../../lib/relativeDay';
import { isBirthdayEvent } from '../../lib/birthday';

// 投稿画面で、AI がポストを読んでいる間に見せる「予定の詳細ページ」（2026-12-17 柴野）。
// 投稿の案内（PostGuide）で見せている組み上がり方と同じものを、本物のポストで見せる
// （案内は詳細ページが組み上がるのに、実際の投稿は前のカードのままだった）。
// 中身は pages/ItemDetail.tsx と同じ並び・同じ言い方にする（投稿した後に開く詳細ページと食い違わないように）:
//   作品 → 名前（1文字ずつ）→ 画像（上から落ちてくる）→ あと◯日と値段 → 段階の流れ → 日付の行（〆・受・発の印）→ 場所。
// 段階の流れは詳細と同じ部品（StageStepper）、あと◯日は同じ関数（countdownLabel）、日付の行は詳細の dateRows と同じ書き方。
// 演出で待たせているのではなく、AI が実際に書いた分をそのまま出している（api/parse-event.ts の stream）。
// 読み終えたら、そのまま確かめる画面になる（同じ部品を置いたままにするので、出ている所は動き直さない）。
//   phase: post = ポストを取りに行っている ／ ai = AI が書いている ／ done = できあがり（フォームの今の値を出す）

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const isYmd = (s?: string): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
/** 「11/20（金）」。今年でなければ年を頭に付ける（詳細の mdw と同じ） */
function mdw(s: string, today: string): string {
  const y = s.slice(0, 4) !== today.slice(0, 4) ? `${s.slice(0, 4)}/` : '';
  return `${y}${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}（${WEEK[new Date(s + 'T00:00:00').getDay()]}）`;
}
/** X の画像は元の大きさ（name=orig）だと重く、読んでいる間に出てこない。ここで見せる分は小さい版にする */
function lightImage(url: string): string {
  return /^https:\/\/pbs\.twimg\.com\/media\//.test(url) ? url.replace(/([?&]name=)[a-z0-9]+/i, '$1small') : url;
}

// AI の返事は、短いポストだと一度にまとまって届く（本物で確かめた。2026-12-17）。そのときも上から順に組み上がって見えるように、
// 下の段ほど少し遅れて出す（合わせて 0.7 秒ほど。読み終えた後の「投稿する」は待たせない）
const pop = (delay = 0) => `guidePop 0.42s cubic-bezier(0.34,1.56,0.64,1) ${delay}ms both`;
const rise = (delay = 0) => `slideUpIn 0.36s cubic-bezier(0.2,0.9,0.3,1.2) ${delay}ms both`;
const stamp = (delay = 0) => `guideStamp 0.4s cubic-bezier(0.34,1.56,0.64,1) ${delay}ms both`;
const TYPE_MS = 22;

// 名前を1文字ずつ出す。届いた分より先には進まない。少しずつ届くときは、届くのと同じ速さになる
function useTyped(text: string, instant: boolean): string {
  const [n, setN] = useState(instant ? text.length : 0);
  const [prev, setPrev] = useState(text);
  // 途中で別の名前に変わった（読み終えて正式な名前に直った）ときは、打ち直さずにそのまま出す
  if (prev !== text) {
    setPrev(text);
    if (!text.startsWith(prev.slice(0, n))) setN(text.length);
  }
  useEffect(() => {
    if (n >= text.length) return;
    const id = window.setTimeout(() => setN((v) => Math.min(text.length, v + 1)), TYPE_MS);
    return () => window.clearTimeout(id);
  }, [n, text]);
  return n >= text.length ? text : text.slice(0, n);
}

const Ghost = ({ w, h = 14, className = '' }: { w: string; h?: number; className?: string }) => (
  <span className={`block rounded-[8px] animate-pulse ${className}`} style={{ width: w, height: h, backgroundColor: 'var(--fill-tertiary)' }} />
);

type Row = { mark: Mark; label: string; value: string; time?: string; num: boolean; main?: boolean };

/** 投稿できた後の締めくくり。案内（PostGuide）と同じ: 下のボタンが並び、♡ が付いて「カレンダーに入りました」（2026-12-17 柴野
 *  「実際共有するとこのアニメーションにならない」）。本当に保存できてから出す。calendar = カレンダーに入れたか */
function Posted({ calendar }: { calendar: boolean }) {
  const [on, setOn] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    const id = window.setTimeout(() => { setOn(true); haptic.success(); }, 420);
    return () => window.clearTimeout(id);
  }, []);
  const like = on && calendar;
  const c = { color: 'var(--accent-color)' };
  return (
    <>
      <div ref={ref} aria-hidden className="mt-4 flex items-center justify-around py-2.5 scroll-mb-28" style={{ borderTop: '0.5px solid var(--separator)' }}>
        {[
          { icon: <Heart size={22} className="text-label-secondary" fill={like ? 'var(--accent-color)' : 'none'} style={like ? c : undefined} />, label: like ? '1' : 'いいね', heart: true },
          { icon: <SmilePlus size={22} className="text-label-secondary" />, label: 'スタンプ' },
          { icon: like ? <BellRing size={22} style={c} /> : <Bell size={22} className="text-label-secondary" />, label: like ? '通知ON' : '通知' },
          { icon: <Share2 size={22} className="text-label-secondary" />, label: '共有' },
        ].map((a, i) => (
          <span key={i} className="relative flex flex-col items-center gap-0.5" style={{ animation: pop(i * 60) }}>
            <span className="relative flex" style={a.heart && like ? { animation: 'countPop 0.4s ease' } : undefined}>{a.icon}{a.heart && like && <Burst />}</span>
            <span className="text-[11px] text-label-tertiary leading-none">{a.label}</span>
          </span>
        ))}
      </div>
      {on && (
        <div role="status" className="fixed inset-x-0 z-30 flex justify-center pointer-events-none" style={{ bottom: 'calc(var(--sab) + 28px)' }}>
          <span className="flex items-center gap-1.5 px-4 h-10 rounded-full text-[15px] font-bold shadow-float"
            style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'toastIn 0.42s cubic-bezier(0.34,1.4,0.64,1) both' }}>
            <CalendarCheck size={17} />{calendar ? 'カレンダーに入りました' : '投稿しました'}
          </span>
        </div>
      )}
    </>
  );
}

export default function PostBuildDetail({ image, event, phase, goods, posted }: {
  image: string | null; event: PartialEvent; phase: 'post' | 'ai' | 'done';
  /** グッズか。読んでいる途中は渡さなくてよい（カテゴリから決める） */
  goods?: boolean;
  /** 投稿できた（締めくくりを出す） */
  posted?: { calendar: boolean } | null;
}) {
  const working = phase !== 'done';
  // できあがりから開いたとき（読み込み直し・「内容を直す」から戻った）と「動きを減らす」は、動かさない
  const instant = useRef(!working || prefersReducedMotion()).current;
  const title = useTyped(event.title ?? '', instant);
  const typing = title.length < (event.title ?? '').length;
  const line = '0.5px solid var(--separator)';
  const today = todayStr();

  // 画像。読み込めてから、ばねで上から落ちてきて、少しはずんで止まる
  // （読み込む前に動かすと、何も無い所が動いて、画像は後からふっと出るだけになる）
  const src = image ? lightImage(image) : null;
  const imgRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const dropped = useRef(false);
  const ready = !!src && loaded === src;
  useLayoutEffect(() => {
    const el = imgRef.current;
    if (!el || !ready || dropped.current) return;
    dropped.current = true;
    if (instant) { el.style.opacity = '1'; return; }
    try {
      const s = spring({
        from: 0, to: 1000, damping: 0.52, response: 0.5,
        onUpdate: (v) => {
          const p = v / 1000;
          el.style.opacity = String(Math.min(1, p * 2.5));
          el.style.transform = `translateY(${(1 - p) * -60}px) scale(${0.88 + 0.12 * p}) rotate(${(1 - p) * -4}deg)`;
        },
        onSettle: () => { el.style.opacity = '1'; el.style.transform = ''; },
      });
      return () => { s.stop(); el.style.opacity = '1'; el.style.transform = ''; };
    } catch { el.style.opacity = '1'; el.style.transform = ''; }
  }, [ready, instant]);

  // 詳細と同じ関数に渡す形（読めた分だけ。日付は YYYY-MM-DD まで書けたものだけ）
  const date = isYmd(event.date) ? event.date : '';
  const endDate = isYmd(event.endDate) ? event.endDate : undefined;
  const preStart = event.isOrderMade !== false && isYmd(event.preorderStart) ? event.preorderStart : undefined;
  const preEnd = event.isOrderMade !== false && isYmd(event.preorderEnd) ? event.preorderEnd : undefined;
  const isGoods = goods ?? (event.category ? deriveItemType({ type: 'event', category: event.category, date, endDate }) === 'goods' : true);
  const ev = {
    type: isGoods ? 'goods' : 'event', category: event.category, date, endDate, dateLabel: event.dateLabel,
    time: event.time, preorderStart: preStart, preorderEnd: preEnd, isOrderMade: event.isOrderMade,
  } as CalendarEvent;
  const hasDate = !!(date || preStart || preEnd);

  // あと◯日（詳細・カレンダーと同じ考え方）。「発売まで」「あと12日」に分ける
  // グッズは締切まで読めてから出す（発売日が先に届くと「発売まであと72日」→「締切まであと12日」と入れ替わって見える）
  const countText = hasDate && (!working || !isGoods || preEnd) ? countdownLabel(ev, isGoods, today) : null;
  const cm = countText?.match(/^(.+?まで)(あと.+)$/);
  const count = countText ? (cm ? { label: cm[1], value: cm[2] } : { label: '', value: countText }) : null;
  const vm = count?.value.match(/^あと(約)?(\d+)(.*)$/);
  const soon = vm ? !vm[1] && Number(vm[2]) <= 3 && vm[3] === '日' : !!count && /^本日/.test(count.value);

  // 日付の行（〆・受・発の印）。読めた順に増える。書き方は詳細の dateRows と同じ
  const rows: Row[] = [];
  if (preStart) rows.push({ mark: '受', label: isGoods ? '予約開始' : '受付開始', value: mdw(preStart, today), num: true });
  if (preEnd) rows.push({ mark: '〆', label: isGoods ? '予約締切' : '受付締切', value: mdw(preEnd, today), num: true });
  // キャラの誕生日は「誕生日」（詳細の dateRows・itemDateLines と同じ）。「開催 」で探すと、日付が「上旬」などの誕生日が「未定」になる
  const mainLabel = isGoods ? '発売' : isBirthdayEvent(ev) ? '誕生日' : '開催';
  if (event.dateLabel && date) {
    const l = itemDateLines(ev).find((x) => x.startsWith(`${mainLabel} `));
    rows.push({ mark: isGoods ? '発' : 'イ', label: mainLabel, value: l ? l.slice(mainLabel.length + 1) : '未定', num: false, main: true });
  } else if (date) {
    const end = endDate && endDate !== date ? endDate : null;
    rows.push({ mark: isGoods ? '発' : 'イ', label: mainLabel, value: `${mdw(date, today)}${end ? `〜${mdw(end, today)}` : ''}`, time: event.time, num: true, main: true });
  }
  const uncertain = !!date && isDateUncertain(ev) && (() => { const f = stageFlow(ev); return f.current < f.steps.length - 1; })();
  // 行の遅れは、初めて出たときの位置で決めて変えない（後から上に行が足されても、出ている行は動き直さない）
  const rowDelay = useRef<Record<string, number>>({}).current;
  rows.forEach((r, i) => { if (rowDelay[r.mark] === undefined) rowDelay[r.mark] = 420 + i * 110; });

  const place = [event.prefecture, event.locationDetail].filter(Boolean).join(' ');
  const hasTop = !!count || !!event.price;

  return (
    <div className="relative rounded-[22px] overflow-hidden" role={working ? 'status' : undefined} aria-label={working ? 'AIが読み取っています' : undefined}
      style={{
        backgroundColor: 'var(--bg-primary)',
        boxShadow: `inset 0 0 0 1px ${working ? 'color-mix(in srgb, var(--accent-color) 60%, transparent)' : 'var(--separator)'}, 0 6px 20px rgba(0,0,0,0.06)`,
        transition: 'box-shadow 0.4s',
      }}>
      <div className="px-4 pt-4 pb-3">
        {/* 作品とカテゴリ */}
        <div className="flex items-center gap-1.5 min-h-[18px]">
          {event.work
            ? <span className="flex items-center gap-1.5 text-[13px] font-bold text-label-secondary min-w-0" style={{ animation: pop(), transformOrigin: 'left center' }}>
                <span className="truncate">{event.work}</span>
                {event.category && <><span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: 'var(--accent-color)' }} /><span className="flex-shrink-0">{event.category}</span></>}
              </span>
            : working && <Ghost w="38%" h={12} />}
        </div>
        {/* 名前。書いている間は、うしろに点滅する棒を出す */}
        <div className="mt-1.5 min-h-[30px]">
          {event.title
            ? <h3 className="text-[20px] font-extrabold leading-[1.4]">
                {title}
                {(working || typing) && <span className="inline-block w-[2px] h-[1em] align-[-0.12em] ml-0.5" style={{ backgroundColor: 'var(--accent-color)', animation: 'introDot 0.7s infinite' }} />}
              </h3>
            : working && <div className="flex flex-col gap-2 pt-1.5"><Ghost w="92%" h={20} /><Ghost w="55%" h={20} /></div>}
        </div>
      </div>

      {/* 画像。ポストを取ってきて、読み込めたら落ちてくる（投稿した本人にだけ見える）。読み込めなかったら場所ごと出さない */}
      {((src && failed !== src) || phase === 'post') && (
        <div className="px-4">
          <div className="relative rounded-[16px] overflow-hidden" style={{ aspectRatio: '16 / 9', backgroundColor: 'var(--fill-tertiary)' }}>
            {!ready && <span className="absolute inset-0 animate-pulse" style={{ backgroundColor: 'var(--fill-tertiary)' }} />}
            {src && (
              <div ref={imgRef} className="absolute inset-0" style={{ opacity: 0, transformOrigin: '50% 0%' }}>
                <img src={src} alt="" className="w-full h-full object-cover" onLoad={() => setLoaded(src)} onError={() => setFailed(src)} />
              </div>
            )}
          </div>
        </div>
      )}

      <div className="px-4 pt-4 pb-4">
        {/* あと◯日と値段（数字の書体で大きく。3日以内は締切の赤） */}
        {(hasTop || working) && (
          <div className="flex items-end justify-between gap-3 min-h-[58px]">
            {count
              ? <div className="min-w-0" style={{ animation: pop(160), transformOrigin: 'left bottom', color: soon ? MARKS['〆'].color : undefined }}>
                  {count.label && <div className="text-[13px] font-bold" style={{ color: soon ? undefined : 'var(--label-secondary)' }}>{count.label}</div>}
                  {vm
                    ? <div className="flex items-baseline mt-0.5">
                        <span className="text-[13px] font-extrabold mr-0.5">あと{vm[1] ?? ''}</span>
                        <span className="num text-[46px] font-extrabold leading-[0.9]">{vm[2]}</span>
                        <span className="text-[15px] font-extrabold ml-0.5">{vm[3]}</span>
                      </div>
                    : <div className="text-[28px] font-extrabold leading-tight">{count.value}</div>}
                </div>
              : working ? <Ghost w="96px" h={44} /> : <span />}
            {event.price
              ? <div className="num text-[28px] font-extrabold leading-none tabular-nums" style={{ animation: pop(240), transformOrigin: 'right bottom' }}>¥{event.price.toLocaleString()}</div>
              : working && <Ghost w="84px" h={26} />}
          </div>
        )}

        {/* 段階の流れ（詳細と同じ部品。今いる段階に色） */}
        {hasDate
          ? <div className={hasTop || working ? 'mt-5' : ''} style={{ animation: rise(320) }}><StageStepper event={ev} /></div>
          : working && <div className="mt-5"><Ghost w="100%" h={12} /></div>}

        {/* 日付の行。印が押される */}
        {(rows.length > 0 || working) && (
          <div className="mt-5" style={{ borderTop: line, borderBottom: line }}>
            {rows.map((r, i) => (
              <div key={r.mark} className="flex items-center gap-2.5 min-h-[46px] py-1.5" style={{ borderTop: i ? line : undefined }}>
                <b className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-[8px] text-[11px] flex-shrink-0"
                  style={{ backgroundColor: MARKS[r.mark].color, color: MARKS[r.mark].ink, animation: stamp(rowDelay[r.mark]) }}>{r.mark}</b>
                <span className="w-[60px] flex-shrink-0 text-[13px] font-bold text-label-secondary" style={{ animation: rise(rowDelay[r.mark]) }}>{r.label}</span>
                <span className="flex-1 min-w-0 flex items-baseline flex-wrap gap-x-1.5" style={{ animation: rise(rowDelay[r.mark] + 40) }}>
                  <span className={r.num ? 'num text-[17px] font-extrabold' : 'text-[15px] font-extrabold'}>{r.value}</span>
                  {r.time && <span className="num text-[15px] font-bold text-label-secondary">{r.time}</span>}
                </span>
                {r.main && uncertain && (
                  <span className="flex-shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded"
                    style={{ color: 'var(--label-secondary)', backgroundColor: 'var(--fill-tertiary)', animation: rise(rowDelay[r.mark] + 80) }}>未確定</span>
                )}
              </div>
            ))}
            {working && rows.length < 2 && Array.from({ length: 2 - rows.length }, (_, i) => (
              <div key={`g${i}`} className="flex items-center gap-2.5 min-h-[46px] py-1.5" style={{ borderTop: rows.length + i ? line : undefined }}>
                <Ghost w="18px" h={18} className="!rounded-[8px] flex-shrink-0" />
                <Ghost w={i ? '38%' : '52%'} h={14} />
              </div>
            ))}
          </div>
        )}

        {place && (
          <div className="flex items-center gap-2 mt-3 text-[15px] font-bold" style={{ animation: rise(660) }}>
            <MapPin size={16} className="text-label-secondary flex-shrink-0" /><span className="min-w-0 truncate">{place}</span>
          </div>
        )}
        {event.memo && !working && <p className="text-[13px] text-label-secondary leading-relaxed mt-3 line-clamp-3 whitespace-pre-line" style={{ animation: 'fadeIn 0.4s both' }}>{event.memo}</p>}

        {posted && <Posted calendar={posted.calendar} />}

        {/* 今していること（読み終えたら何も出さない。2026-12-16 柴野） */}
        {working && (
          <div className="flex items-center gap-1.5 mt-4 text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>
            <Sparkles size={14} className="animate-pulse" />{phase === 'post' ? 'ポストを読んでいます…' : '予定を作っています…'}
          </div>
        )}
      </div>
    </div>
  );
}
