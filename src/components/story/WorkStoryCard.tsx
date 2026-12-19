import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { Pencil, Plus, ImageOff, Heart } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import type { StoryGroup, NextDate } from '../../lib/story';

import NoImageArt from '../item/NoImageArt';
import OptImg from '../ui/OptImg';
import WorkBadge from './WorkBadge';
import { haptic } from '../../lib/haptics';
import { buildWorkColorMap, eventColorFrom } from '../../lib/workColors';
import { displayImageUrls } from '../../lib/image';

// ホームの作品カード（2026-10-04 柴野）。長方形の上に、半分はみ出した作品の丸。
// 丸を押すとその作品の新着を1枚ずつ見る（♡・スキップを決めるカード。SwipeCards.tsx）。鉛筆で作品アイコンを選ぶ（カレンダーと同じアイコン）。
// 中ほどは「次の予定」: いいねした予定があれば「あなたの予定」、無ければ「この作品の予定」で一番近い節目と、その次の予定の画像

const BADGE = 64;
/** 箱の中で実際に空いている高さを測り、1行 rowH px の行がいくつ入るか（最大 max）。
 *  カードの高さから式で見積もると、中身の高さ（作品名が2行になる等）で外れて空きが残った（2026-10-05） */
function useFitRows(rowH: number, max: number, deps: unknown[]) {
  const boxRef = useRef<HTMLDivElement>(null);
  const usedRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current, used = usedRef.current;
    if (!box || !used) return;
    const measure = () => {
      const free = box.clientHeight - used.offsetHeight;
      setRows(Math.max(0, Math.min(max, Math.floor(free / rowH))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { boxRef, usedRef, rows };
}

function md(d: string): string {
  const [, m, day] = d.split('-');
  return `${Number(m)}/${Number(day)}`;
}

function daysText(days: number): string {
  return days === 0 ? '今日' : days === 1 ? '明日' : `あと${days}日`;
}

/** 残りの日数。数字だけを大きく */
function BigDays({ days }: { days: number }) {
  if (days <= 1) return <span className="block text-[24px] font-extrabold leading-none">{days === 0 ? '今日' : '明日'}</span>;
  return <span className="num block font-extrabold leading-none whitespace-nowrap tracking-[-0.03em]" style={{ fontSize: days >= 100 ? 24 : 34 }}>{days}<span className="text-[13px] ml-0.5 tracking-normal">日</span></span>;
}

/** beta の人だけのカードの中身（2026-11-19 柴野「新着に何があるか、ここからすぐ探せるかが大事」）。
 *  探す入口（件数つき）と、新着の一覧（押すとストーリーのその1件から） */
export type CardBeta = {
  finds: { key: string; label: string; n: number }[];
  onFind: (key: string) => void;
  onStoryAt: (eventId: string) => void;
};

export function WorkStoryCard({ group, followDays, next, height, onStory, onPickIcon, onNew, onSearch, onOpenEvent, beta }: {
  group: StoryGroup;
  followDays: number | null;
  next: { mine: boolean; main: NextDate | null; after: NextDate[] };
  height: number;
  onStory: () => void;
  onPickIcon: () => void;
  onNew: () => void;
  onSearch: () => void;
  onOpenEvent: (e: CalendarEvent) => void;
  beta?: CardBeta;
}) {
  if (beta) return <BetaWorkCard group={group} followDays={followDays} next={next} height={height} onStory={onStory} onPickIcon={onPickIcon} onOpenEvent={onOpenEvent} beta={beta} />;
  // その次の予定は、カードの中ほどに実際に空いた高さのぶんだけ並べる（1件 58px・3行）
  const fit = useFitRows(58, 4, [height, next.main?.event.id, next.after.length, group.title]);
  return (
    <CardFrame height={height} badge={
      <BadgeSlot>
        <button onClick={() => { haptic.select(); onStory(); }} aria-label={`${group.title}の新着を1件ずつ見る`} className="pressable rounded-full">
          <WorkBadge title={group.title} color={group.color} image={group.image} size={BADGE} ring={group.pages.length ? (group.unseen > 0 ? 'unseen' : 'seen') : undefined} />
        </button>
        <button onClick={() => { haptic.select(); onPickIcon(); }} aria-label="作品アイコンを選ぶ"
          className="pressable absolute -right-1 bottom-0 w-6 h-6 rounded-full flex items-center justify-center border border-subtle"
          style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <Pencil size={12} className="text-label-secondary" />
        </button>
      </BadgeSlot>
    }>
      
      <div className="px-3 pt-1 text-center">
        <FitTitle text={group.title} />
        {followDays != null && <div className="text-[11px] text-label-tertiary mt-0.5">{followDays}日フォロー中</div>}
      </div>

      {/* 次の締切・発売。いいねした予定があればそれ（自分が買う・行くもの）、無ければ作品の全部から一番近いもの。
          文字だけだと何の予定か分からなかったので、予定の画像と「◯◯まで あと◯日」を並べた小さなカードにする */}
      <div ref={fit.boxRef} className="mx-3 mt-3 pt-2.5 border-t border-subtle flex-1 min-h-0 flex flex-col overflow-hidden">
        <div ref={fit.usedRef} className="flex flex-col">
        {/* いいねした予定のときはハートの印（「（いいねした予定）」と書くと2行に折れていた） */}
        <div className="text-[11px] text-label-secondary flex items-center gap-1">
          次の締切・発売{next.mine && <Heart size={10} fill="var(--accent-color)" style={{ color: 'var(--accent-color)' }} aria-label="いいねした予定" />}
        </div>
        {next.main ? (
          <button onClick={() => { haptic.select(); onOpenEvent(next.main!.event); }} className="pressable text-left mt-1.5">
            <span className="flex items-center gap-2">
              <span className="w-14 h-14 rounded-[12px] overflow-hidden bg-fill-3 flex-shrink-0 flex items-center justify-center">
                <Thumb src={displayImageUrls(next.main.event.imageUrl, next.main.event.authorId)[0]} category={next.main.event.category} color={group.color} />
              </span>
              {/* 残りの日数を主役に。3日以内の締切だけ赤（2026-12-16） */}
              <span className="min-w-0" style={{ color: next.main.label.includes('締切') && next.main.days <= 3 ? 'var(--color-destructive)' : 'var(--label-primary)' }}>
                <BigDays days={next.main.days} />
                <span className="block mt-1 text-[11px] font-bold leading-tight whitespace-nowrap">{next.main.label}</span>
              </span>
            </span>
            <span className="text-[13px] font-bold leading-snug line-clamp-2 mt-1.5">{next.main.event.title}</span>
          </button>
        ) : (
          <div className="text-[13px] text-label-tertiary mt-1">予定なし</div>
        )}
        </div>
        {/* その次の予定。背の高い画面ではカードの中ほどが空くので、空いた高さのぶんだけ並べる（2026-10-05） */}
        {next.main && fit.rows > 0 && next.after.length > 0 && (
          <div className="mt-2.5 pt-2 border-t border-subtle flex flex-col gap-1.5">
            {next.after.slice(0, fit.rows).map((n) => (
              <button key={n.event.id} onClick={() => { haptic.select(); onOpenEvent(n.event); }} className="pressable flex items-center gap-2 text-left">
                <span className="w-8 h-8 rounded-[8px] overflow-hidden bg-fill-3 flex-shrink-0 flex items-center justify-center">
                  <Thumb src={displayImageUrls(n.event.imageUrl, n.event.authorId)[0]} category={n.event.category} color={group.color} />
                </span>
                <span className="min-w-0 flex-1">
                  {/* 「発売 10/9」の後で改行し、「あと5日」は1行で少し目立たせる（前は「・あと5日」が変な所で折れていた） */}
                  <span className="block text-[11px] text-label-secondary leading-tight truncate">{n.label} {md(n.date)}</span>
                  <span className="num block text-[13px] font-extrabold leading-tight whitespace-nowrap" style={{ color: 'var(--label-primary)' }}>{daysText(n.days)}</span>
                  <span className="block text-[11px] leading-snug truncate">{n.event.title}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mx-3 pt-2.5 pb-3 border-t border-subtle mt-2">
        {/* 件数はボタンに入れる（別の行にするとカードの高さを食う） */}
        <button onClick={() => { haptic.select(); onNew(); }} disabled={group.unseen === 0}
          className="pressable relative w-full h-9 rounded-full text-[13px] font-bold whitespace-nowrap"
          style={group.unseen > 0 ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { color: 'var(--label-tertiary)' }}>
          {group.unseen > 0 ? '新着を見る' : '新着なし'}
          {/* 件数は右上の丸に（文字に入れると狭い画面で2行に折れる） */}
          {group.unseen > 0 && (
            <span className="absolute -top-1.5 -right-1 min-w-[20px] h-5 px-1.5 rounded-full flex items-center justify-center text-[11px] font-bold tabular-nums"
              style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }}>
              {group.unseen > 99 ? '99+' : group.unseen}
            </span>
          )}
        </button>
        <button onClick={() => { haptic.select(); onSearch(); }}
          className="pressable w-full mt-1.5 h-9 rounded-full text-[13px] font-bold"
          style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
          この作品を探す
        </button>
      </div>
    </CardFrame>
  );
}

/** beta: いま（一番近い節目）→ 探す入口 → 新着。下の大きな2つのボタンは探す入口にまとめた */
function BetaWorkCard({ group, followDays, next, height, onStory, onPickIcon, onOpenEvent, beta }: {
  group: StoryGroup; followDays: number | null; next: { mine: boolean; main: NextDate | null; after: NextDate[] }; height: number;
  onStory: () => void; onPickIcon: () => void; onOpenEvent: (e: CalendarEvent) => void; beta: CardBeta;
}) {
  const fresh = group.pages.filter((p) => p.badge === '新着' || p.badge === '再入荷').map((p) => p.event).reverse();
  const fit = useFitRows(44, 6, [height, next.main?.event.id, fresh.length, group.title]);
  return (
    <CardFrame height={height} badge={
      <BadgeSlot>
        <button onClick={() => { haptic.select(); onStory(); }} aria-label={`${group.title}の新着を1件ずつ見る`} className="pressable rounded-full">
          <WorkBadge title={group.title} color={group.color} image={group.image} size={BADGE} ring={group.pages.length ? (group.unseen > 0 ? 'unseen' : 'seen') : undefined} />
        </button>
        <button onClick={() => { haptic.select(); onPickIcon(); }} aria-label="作品アイコンを選ぶ"
          className="pressable absolute -right-1 bottom-0 w-6 h-6 rounded-full flex items-center justify-center border border-subtle"
          style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <Pencil size={12} className="text-label-secondary" />
        </button>
      </BadgeSlot>
    }>
      <div className="px-3 pt-1 text-center">
        <FitTitle text={group.title} />
        {followDays != null && <div className="text-[11px] text-label-tertiary mt-0.5">{followDays}日フォロー中</div>}
      </div>
      {/* いま: 一番近い締切・発売（画像・あと◯日・名前を1つのかたまりに） */}
      <div className="mx-3 mt-2.5 pt-2 border-t border-subtle">
        {next.main ? (
          <button onClick={() => { haptic.select(); onOpenEvent(next.main!.event); }} className="pressable w-full flex items-center gap-2 text-left">
            <span className="w-10 h-10 rounded-[8px] overflow-hidden bg-fill-3 flex-shrink-0 flex items-center justify-center">
              <Thumb src={displayImageUrls(next.main.event.imageUrl, next.main.event.authorId)[0]} category={next.main.event.category} color={group.color} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] text-label-secondary leading-tight truncate">{next.main.label} {md(next.main.date)}{next.mine ? ' ♡' : ''}</span>
              <span className="num block text-[17px] font-extrabold leading-tight whitespace-nowrap">{daysText(next.main.days)}</span>
              <span className="block text-[11px] leading-snug truncate">{next.main.event.title}</span>
            </span>
          </button>
        ) : (
          <div className="text-[11px] text-label-tertiary">これからの締切・発売はまだありません</div>
        )}
      </div>
      {/* 探す入口。件数が0のものは押せない */}
      <div className="mx-3 mt-2 grid grid-cols-2 gap-1">
        {beta.finds.map((f) => (
          <button key={f.key} disabled={f.key !== 'all' && f.n === 0} onClick={() => { haptic.select(); beta.onFind(f.key); }}
            className="pressable h-7 px-2 rounded-full flex items-center justify-between gap-1 text-[11px] font-bold border border-subtle disabled:opacity-40"
            style={f.key === 'new' && f.n > 0 ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', borderColor: 'transparent' } : undefined}>
            <span className="truncate">{f.label}</span>
            {f.key !== 'all' && <span className="num text-[13px] font-extrabold">{f.n > 99 ? '99+' : f.n}</span>}
          </button>
        ))}
      </div>
      {/* 新着。押すとストーリーのその1件から */}
      <div ref={fit.boxRef} className="mx-3 mt-2 pt-2 border-t border-subtle flex-1 min-h-0 flex flex-col overflow-hidden pb-2">
        <div ref={fit.usedRef} className="text-[11px] text-label-secondary">新着{fresh.length ? ` ${fresh.length}` : ''}</div>
        {fresh.length === 0 ? (
          <div className="text-[11px] text-label-tertiary mt-1">新しく入った予定はまだありません</div>
        ) : (
          <div className="flex flex-col gap-1 mt-1">
            {fresh.slice(0, Math.max(1, fit.rows)).map((e) => (
              <button key={e.id} onClick={() => { haptic.select(); beta.onStoryAt(e.id); }} className="pressable flex items-center gap-2 text-left h-10">
                <span className="w-9 h-9 rounded-[8px] overflow-hidden bg-fill-3 flex-shrink-0 flex items-center justify-center"><Thumb src={displayImageUrls(e.imageUrl, e.authorId)[0]} category={e.category} color={group.color} /></span>
                <span className="min-w-0 flex-1 text-[11px] leading-snug line-clamp-2">{e.title}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </CardFrame>
  );
}

/** 次の締切の小さな画像。読み込めなかったら画像なしの印にする（壊れた画像の「?」を出さない） */
function Thumb({ src, category, color }: { src?: string; category?: string; color?: string }) {
  const [failed, setFailed] = useState(false);
  // 画像の無い予定は、探すのカードと同じ絵（作品の色と種類のアイコン）。今週のまとめの小さな並びは画像のある物だけなので印のまま
  if ((!src || failed) && color) return <NoImageArt category={category} color={color} size="sm" />;
  if (!src || failed) return <ImageOff size={16} className="text-label-tertiary" />;
  return <OptImg src={src} w={192} alt="" loading="lazy" className="w-full h-full object-contain" onError={() => setFailed(true)} />;
}

/** 先頭の「今週のまとめ」。ホームの今週発売・受付中・人気の区画だったもの */
export function WeekStoryCard({ group, height, counts, onStory }: {
  group: StoryGroup; height: number; counts: { deadline: number; release: number; popular: number }; onStory: () => void;
}) {
  // 今週の予定の画像は、空いた高さのぶんだけ段を並べる（1段 = カードの幅の3分の1 ＋ すき間）
  const fit = useFitRows(56, 4, [height, group.pages.length]);
  // 今週のまとめに並ぶ順で。画像のある予定を先に、無いものは作品の色の絵で
  const colors = buildWorkColorMap();
  const thumbs = group.pages.map(({ event: e }) => ({ id: e.id, src: displayImageUrls(e.imageUrl, e.authorId)[0], category: e.category, color: eventColorFrom(colors, e) }))
    .sort((a, b) => Number(!!b.src) - Number(!!a.src));
  const rows = [['締切間近', counts.deadline], ['今週発売', counts.release], ['人気', counts.popular]] as const;
  return (
    <CardFrame height={height} badge={
      <BadgeSlot>
        <button onClick={() => { haptic.select(); onStory(); }} aria-label="今週のまとめを1件ずつ見る" className="pressable rounded-full">
          <WorkBadge title={group.title} color={group.color} size={BADGE} label="今週" ring={group.pages.length ? (group.unseen > 0 ? 'unseen' : 'seen') : undefined} />
        </button>
      </BadgeSlot>
    }>
      
      <div className="px-3 pt-1 text-center text-[15px] font-bold">今週のまとめ</div>
      <div ref={fit.boxRef} className="mx-3 mt-3 pt-2.5 border-t border-subtle flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
        <div ref={fit.usedRef} className="flex flex-col gap-2.5">
        {rows.map(([label, n]) => (
          <div key={label} className="flex items-baseline justify-between">
            <span className="text-[13px] text-label-secondary">{label}</span>
            <span className="num text-[24px] font-extrabold" style={{ color: n ? 'var(--label-primary)' : 'var(--label-tertiary)' }}>{n}</span>
          </div>
        ))}
        </div>
        {/* 今週の予定の画像。背の高い画面で空いた高さのぶんだけ（2026-10-05）。押すとまとめが開く */}
        {fit.rows > 0 && thumbs.length > 0 && (
          <button onClick={() => { haptic.select(); onStory(); }} aria-label="今週のまとめを1件ずつ見る" className="pressable grid grid-cols-3 gap-1 mt-0.5">
            {thumbs.slice(0, fit.rows * 3).map((t, i) => (
              <span key={`${t.id}:${i}`} className="aspect-square rounded-[8px] overflow-hidden bg-fill-3 flex items-center justify-center"><Thumb src={t.src} category={t.category} color={t.color} /></span>
            ))}
          </button>
        )}
      </div>
      <div className="mx-3 pt-2.5 pb-3 border-t border-subtle mt-2">
        <button onClick={() => { haptic.select(); onStory(); }} disabled={!group.pages.length}
          className="pressable w-full h-9 rounded-full text-[13px] font-bold"
          style={group.pages.length ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
          {group.pages.length ? 'まとめて見る' : '今週はなし'}
        </button>
      </div>
    </CardFrame>
  );
}

/** 最後の「作品を追加」 */
/** note: 無料の人に、あと何作品フォローできるか（2026-12-17。1作品のままの人が多い） */
export function AddWorkCard({ height, onAdd, note }: { height: number; onAdd: () => void; note?: string | null }) {
  return (
    <button onClick={() => { haptic.select(); onAdd(); }}
      className="pressable snap-start flex-shrink-0 rounded-[16px] flex flex-col items-center justify-center gap-2"
      style={{ width: CARD_W, height: height - BADGE / 2, marginTop: BADGE / 2, border: '1px solid var(--border-default)' }}>
      <Plus size={28} />
      <span className="text-[15px] font-bold">作品を追加</span>
      {note && <span className="text-[13px] text-label-secondary -mt-1">{note}</span>}
    </button>
  );
}

// ─── 作品名 ─────────────────────────────────────────────────
// 改行されると読みにくい（2026-10-04 柴野）。まず1行に収まるまで文字を小さくし（15→12px）、
// それでも入らない長い名前だけ折る（12〜10px・3行まで。たいていは2行に収まる）。区切りのよいところでだけ折り、行の長さを揃える
const TITLE_SIZES = [15, 14, 13, 12];

/** 折ってよい位置で区切る。「の」「・」「－」「～」・空白の後と、カタカナの切れ目
 *  （僕の｜ヒーローアカデミア、家庭教師ヒットマン｜REBORN!）。ほかの位置では折らない */
function splitParts(text: string): string[] {
  const chars = Array.from(text);
  const kata = (c: string) => /[ァ-ヺー]/.test(c);
  const parts: string[] = [];
  let cur = '';
  chars.forEach((c, i) => {
    const next = chars[i + 1];
    cur += c;
    const after = /[の・\s/／!！?？）)」』】－～〜]/.test(c) && !/[!！?？]/.test(next ?? ''); // 「!!」の途中では折らない
    // カタカナの切れ目。ただしカタカナの後ろがひらがな（ダイの・スライムだった）や記号のときは折らない
    const edge = next !== undefined && kata(c) !== kata(next) && !/[ー・\s!！?？、。」』）)】]/.test(next) && !(kata(c) && /[ぁ-ゖ]/.test(next));
    if (next !== undefined && (after || edge)) { parts.push(cur); cur = ''; }
  });
  if (cur) parts.push(cur);
  return parts;
}

/** 区切りごとにブラウザにも折らせない（記号の後ろで勝手に折る:「カードファイト! ⏎ !ヴァンガード」）。
 *  loose のときは、どうしても入らないかたまりを途中で折れるようにする（切れて読めなくなるよりよい） */
function withBreaks(parts: string[], loose: boolean) {
  return parts.map((p, i) => <Fragment key={i}><span className={loose ? undefined : 'whitespace-nowrap'}>{p}</span>{i < parts.length - 1 && <wbr />}</Fragment>);
}

const WRAP_SIZES = [12, 11, 10];

function FitTitle({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const parts = splitParts(text);
  const [fit, setFit] = useState<{ size: number; wrap: boolean; loose: boolean }>({ size: TITLE_SIZES[0], wrap: false, loose: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 要素そのものの大きさを書き換えて測ると、React が戻さずに測った値が残る（2行にしたのに1行で切れていた）。
    // 文字の幅は canvas で測り、要素には触らない
    const ctx = document.createElement('canvas').getContext('2d');
    const set = (next: { size: number; wrap: boolean; loose: boolean }) =>
      setFit((f) => (f.size === next.size && f.wrap === next.wrap && f.loose === next.loose ? f : next));
    const measure = () => {
      const width = el.clientWidth;
      if (!ctx || !width) return;
      const cs = getComputedStyle(el);
      const w = (t: string, size: number) => { ctx.font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`; return ctx.measureText(t).width; };
      // 1行に収まる大きさ
      for (const size of TITLE_SIZES) if (w(text, size) <= width) return set({ size, wrap: false, loose: false });
      // 折るときは、一番長いかたまりが1行に入る大きさ（狭い画面で「ヒーローアカデミア」が切れていた）
      // 3行に入る見込みも見る（折る位置で行が余るので、幅の2.6行ぶんまで）
      for (const size of WRAP_SIZES) {
        if (Math.max(...parts.map((p) => w(p, size))) <= width && w(text, size) <= width * 2.6) return set({ size, wrap: true, loose: false });
      }
      set({ size: WRAP_SIZES[WRAP_SIZES.length - 1], wrap: true, loose: true });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={`font-bold leading-snug ${fit.wrap ? 'line-clamp-3' : 'overflow-hidden'}`}
      style={{
        fontSize: fit.size,
        whiteSpace: fit.wrap ? 'normal' : 'nowrap',
        wordBreak: fit.wrap ? 'keep-all' : undefined,
        overflowWrap: fit.loose ? 'anywhere' : undefined,
        textWrap: fit.wrap ? 'balance' : undefined,
      } as React.CSSProperties}>
      {fit.wrap ? withBreaks(parts, fit.loose) : text}
    </div>
  );
}

/** 1画面に2枚と、3枚目の端が少し見える幅（横に続くと分かるように） */
const CARD_W = 'calc((100% - 36px) / 2.14)';

function CardFrame({ height, badge, children }: { height: number; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="snap-start flex-shrink-0 relative" style={{ width: CARD_W, height, paddingTop: BADGE / 2 }}>
      {/* data-skin-part='card': テーマ（角の形・縁・影・飾り）をほかのカードと同じように当てるための印 */}
      <div data-skin-part="card" className="h-full rounded-[16px] flex flex-col" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-default)', paddingTop: BADGE / 2 }}>
        {children}
      </div>
      {/* アイコンはカードの外に置く。中に置くと、テーマがカードの形を切り抜いたとき（角を落とす形など）に
          はみ出した部分ごと切り取られて押せなくなる（2026-10-05） */}
      {badge}
    </div>
  );
}

/** 丸をカードの上辺の真ん中に、半分はみ出させて置く */
function BadgeSlot({ children }: { children: React.ReactNode }) {
  return <div className="absolute left-1/2 -translate-x-1/2 top-0">{children}</div>;
}
