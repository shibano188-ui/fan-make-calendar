import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MapPin, Sparkles } from 'lucide-react';
import type { PartialEvent } from '../../lib/partialEvents';
import { MARKS } from '../board/boardModel';
import { spring, prefersReducedMotion } from '../../lib/fluid';
import { todayStr } from '../../design/tokens';

// 投稿画面で、AI がポストを読んでいる間に見せる「予定の詳細ページ」（2026-12-17 柴野）。
// 投稿の案内（PostGuide）で見せている組み上がり方と同じものを、本物のポストで見せる
// （案内は詳細ページが組み上がるのに、実際の投稿は前のカードのままだった）。並びは pages/ItemDetail.tsx と同じ:
//   作品 → 名前（1文字ずつ）→ 画像（上から落ちてくる）→ あと◯日と値段 → 日付の行（〆・受・発の印）→ 場所。
// 演出で待たせているのではなく、AI が実際に書いた分をそのまま出している（api/parse-event.ts の stream）。
// 読み終えたら、そのまま確かめる画面になる（同じ部品を置いたままにするので、出ている所は動き直さない）。
//   phase: post = ポストを取りに行っている ／ ai = AI が書いている ／ done = できあがり（フォームの今の値を出す）

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
function parseYmd(ymd?: string): Date | null {
  const m = ymd?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function dayText(ymd?: string, label?: string): string | null {
  const d = parseYmd(ymd);
  if (!d) return null;
  const year = d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}/` : '';
  if (label) return `${year}${d.getMonth() + 1}月${label}`;
  return `${year}${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`;
}
function daysLeft(ymd?: string): number | null {
  const d = parseYmd(ymd), t = parseYmd(todayStr());
  if (!d || !t) return null;
  return Math.round((d.getTime() - t.getTime()) / 86400000);
}

// AI の返事は、短いポストだと一度にまとまって届く（本物で確かめた。2026-12-17）。そのときも上から順に組み上がって見えるように、
// 下の段ほど少し遅れて出す（合わせて 0.6 秒ほど。読み終えた後の「投稿する」は待たせない）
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

export default function PostBuildDetail({ image, event, phase, goods }: {
  image: string | null; event: PartialEvent; phase: 'post' | 'ai' | 'done';
  /** グッズか（日付の呼び方を「発売」にする）。読んでいる途中は分からないので渡さなくてよい */
  goods?: boolean;
}) {
  const working = phase !== 'done';
  // できあがりから開いたとき（読み込み直し・「内容を直す」から戻った）と「動きを減らす」は、名前を打たない
  const instant = useRef(!working || prefersReducedMotion()).current;
  const title = useTyped(event.title ?? '', instant);
  const typing = title.length < (event.title ?? '').length;
  const line = '0.5px solid var(--separator)';
  const imgRef = useRef<HTMLDivElement>(null);
  const dropped = useRef(false);

  // 画像はばねで上から落ちてきて、少しはずんで止まる（最初に届いたときだけ）
  useLayoutEffect(() => {
    const el = imgRef.current;
    if (!el || !image || dropped.current) return;
    dropped.current = true;
    // できあがりから開いたとき（読み込み直し・「内容を直す」から戻った）と「動きを減らす」は、動かさない
    if (!working || prefersReducedMotion()) { el.style.opacity = '1'; return; }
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
  }, [image]); // eslint-disable-line react-hooks/exhaustive-deps

  // いちばん気になる日（締切がこれからなら締切、なければ発売・開催）まで
  const endLeft = event.isOrderMade ? daysLeft(event.preorderEnd) : null;
  const dateLeft = event.dateLabel ? null : daysLeft(event.date);
  const count = endLeft !== null && endLeft >= 0 ? { label: '締切まで', n: endLeft }
    : dateLeft !== null && dateLeft >= 0 ? { label: goods === false ? '開催まで' : goods ? '発売まで' : 'その日まで', n: dateLeft }
    : null;

  // 日付の行（〆・受・発の印）。読めた順に増える
  const date = dayText(event.date, event.dateLabel);
  const end = event.endDate && event.endDate !== event.date && !event.dateLabel ? dayText(event.endDate) : null;
  const rows: { mark: keyof typeof MARKS; label: string; value: string }[] = [];
  if (event.isOrderMade && event.preorderStart && event.preorderStart !== event.preorderEnd) {
    const v = dayText(event.preorderStart);
    if (v) rows.push({ mark: '受', label: '予約開始', value: v });
  }
  if (event.isOrderMade && event.preorderEnd) {
    const v = dayText(event.preorderEnd);
    if (v) rows.push({ mark: '〆', label: '予約締切', value: v });
  }
  if (date) {
    rows.push(goods === false
      ? { mark: 'イ', label: '開催', value: `${date}${end ? ` 〜 ${end}` : ''}${event.time ? ` ${event.time}` : ''}` }
      : { mark: '発', label: goods ? '発売' : '日付', value: `${date}${end ? ` 〜 ${end}` : ''}${event.time ? ` ${event.time}` : ''}` });
  }
  // 行の遅れは、初めて出たときの位置で決めて変えない（後から上に行が足されても、出ている行は動き直さない）
  const rowDelay = useRef<Record<string, number>>({}).current;
  rows.forEach((r, i) => { if (rowDelay[r.mark] === undefined) rowDelay[r.mark] = 320 + i * 110; });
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
            ? <span className="flex items-center gap-1.5 text-[12px] font-semibold text-label-secondary min-w-0" style={{ animation: pop(), transformOrigin: 'left center' }}>
                <span className="truncate">{event.work}</span>
                {event.category && <><span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: 'var(--accent-color)' }} /><span className="flex-shrink-0">{event.category}</span></>}
              </span>
            : working && <Ghost w="38%" h={12} />}
        </div>
        {/* 名前。書いている間は、うしろに点滅する棒を出す */}
        <div className="mt-1.5 min-h-[30px]">
          {event.title
            ? <h3 className="text-[21px] font-extrabold leading-[1.4]">
                {title}
                {(working || typing) && <span className="inline-block w-[2px] h-[1em] align-[-0.12em] ml-0.5" style={{ backgroundColor: 'var(--accent-color)', animation: 'introDot 0.7s infinite' }} />}
              </h3>
            : working && <div className="flex flex-col gap-2 pt-1.5"><Ghost w="92%" h={20} /><Ghost w="55%" h={20} /></div>}
        </div>
      </div>

      {/* 画像。ポストを取ってきたら落ちてくる（投稿した本人にだけ見える）。無いときは、読んでいる間だけ場所を取る */}
      {(image || phase === 'post') && (
        <div className="px-4">
          <div className="relative rounded-[18px] overflow-hidden" style={{ aspectRatio: '16 / 9', backgroundColor: 'var(--fill-tertiary)' }}>
            {!image && <span className="absolute inset-0 animate-pulse" style={{ backgroundColor: 'var(--fill-tertiary)' }} />}
            {image && (
              <div ref={imgRef} className="absolute inset-0" style={{ opacity: 0, transformOrigin: '50% 0%' }}>
                <img src={image} alt="" className="w-full h-full object-cover" />
              </div>
            )}
          </div>
        </div>
      )}

      <div className="px-4 pt-4 pb-4">
        {/* あと◯日と値段（数字の書体で大きく） */}
        {(hasTop || working) && (
          <div className="flex items-end justify-between gap-3 min-h-[58px]">
            {count
              ? <div style={{ animation: pop(160), transformOrigin: 'left bottom' }}>
                  <div className="text-[12px] font-bold text-label-secondary">{count.label}</div>
                  <div className="flex items-baseline mt-0.5" style={{ color: count.label === '締切まで' && count.n <= 3 ? MARKS['〆'].color : undefined }}>
                    {count.n === 0
                      ? <span className="text-[30px] font-extrabold leading-[1.1]">今日</span>
                      : <><span className="text-[13px] font-extrabold mr-0.5">あと</span><span className="num text-[44px] font-extrabold leading-[0.9]">{count.n}</span><span className="text-[15px] font-extrabold ml-0.5">日</span></>}
                  </div>
                </div>
              : working ? <Ghost w="96px" h={44} /> : <span />}
            {event.price
              ? <div className="num text-[28px] font-extrabold leading-none tabular-nums" style={{ animation: pop(240), transformOrigin: 'right bottom' }}>¥{event.price.toLocaleString()}</div>
              : working && <Ghost w="84px" h={26} />}
          </div>
        )}

        {/* 日付の行。印が押される */}
        {(rows.length > 0 || working) && (
          <div className={hasTop || working ? 'mt-4' : ''} style={{ borderTop: line, borderBottom: line }}>
            {rows.map((r, i) => (
              <div key={r.mark} className="flex items-center gap-2.5 min-h-[44px] py-1.5" style={{ borderTop: i ? line : undefined }}>
                <b className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-[5px] text-[11px] flex-shrink-0"
                  style={{ backgroundColor: MARKS[r.mark].color, color: MARKS[r.mark].ink, animation: stamp(rowDelay[r.mark]) }}>{r.mark}</b>
                <span className="w-[60px] flex-shrink-0 text-[12px] font-bold text-label-secondary" style={{ animation: rise(rowDelay[r.mark]) }}>{r.label}</span>
                <span className="num text-[16px] font-extrabold min-w-0 truncate" style={{ animation: rise(rowDelay[r.mark] + 40) }}>{r.value}</span>
              </div>
            ))}
            {working && rows.length < 2 && Array.from({ length: 2 - rows.length }, (_, i) => (
              <div key={`g${i}`} className="flex items-center gap-2.5 min-h-[44px] py-1.5" style={{ borderTop: rows.length + i ? line : undefined }}>
                <Ghost w="18px" h={18} className="!rounded-[5px] flex-shrink-0" />
                <Ghost w={i ? '38%' : '52%'} h={14} />
              </div>
            ))}
          </div>
        )}

        {place && (
          <div className="flex items-center gap-2 mt-3 text-[14px] font-semibold" style={{ animation: rise(560) }}>
            <MapPin size={16} className="text-label-secondary flex-shrink-0" /><span className="min-w-0 truncate">{place}</span>
          </div>
        )}
        {event.memo && !working && <p className="text-[13px] text-label-secondary leading-relaxed mt-3 line-clamp-3 whitespace-pre-line" style={{ animation: 'fadeIn 0.4s both' }}>{event.memo}</p>}

        {/* 今していること（読み終えたら何も出さない。2026-12-16 柴野） */}
        {working && (
          <div className="flex items-center gap-1.5 mt-4 text-[12px] font-semibold" style={{ color: 'var(--accent-text)' }}>
            <Sparkles size={14} className="animate-pulse" />{phase === 'post' ? 'ポストを読んでいます…' : '予定を作っています…'}
          </div>
        )}
      </div>
    </div>
  );
}
