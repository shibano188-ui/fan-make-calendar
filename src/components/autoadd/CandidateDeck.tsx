import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import OptImg from '../ui/OptImg';
import NoImageArt from '../item/NoImageArt';
import { DeckButtons, SwipeMarks, swipeThreshold, UNDER_DROP, UNDER_SCALE } from '../story/deckParts';
import { displayImageUrls } from '../../lib/image';
import { itemDateLines } from '../../design/tokens';
import { nextDateOf } from '../../lib/story';
import { priceSpan } from '../../lib/affiliate';
import { spring, project, createVelocityTracker, prefersReducedMotion, type SpringHandle } from '../../lib/fluid';
import { likeEffect } from '../../lib/likeEffect';
import { haptic } from '../../lib/haptics';
import type { CalendarEvent } from '../../types';

// おまかせの候補を、その場で1枚ずつ決めるカード（2026-12-28。柴野「1枚ずつ決める、を押させず、カードをそのまま出す」）。
//   右へ払う＝♡（カレンダーに入る）／左へ払う＝スキップ／押す＝詳細へ。下のボタンでも同じことができる
// 見た目と手ごたえはホームのカード（story/SwipeCards）とそろえる。あちらは全画面なので、ここはページの中に置く分だけを持つ
// （縦に払ったときはページのスクロールに渡す・お店や共有は詳細にまかせる）
// 最初の案内（OnboardingCards）では、同じカードを画面いっぱいに使う（full）。
// 払い方は字で教えず、1枚目のカードが自分で左右へ傾いて見せる（coach）

type Pose = { x: number; r: number };
type Role = 'under' | 'top' | 'leaving';

/** 手本の動き。右へ傾いて ♡ の印を見せ、戻って左へ、また戻る。u は 0〜1、返すのは -1〜1 */
function coachAt(u: number): number {
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
  const part = (a: number, b: number) => ease(Math.min(1, Math.max(0, (u - a) / (b - a))));
  return part(0, 0.24) - part(0.34, 0.6) * 1.8 + part(0.7, 1) * 0.8;
}
/** 1回目ははっきり、そのあとは触るまで数秒おきに小さく。amp は「離すと決まる」所までの何割まで引くか */
const COACH_FIRST = { delay: 650, ms: 1800, amp: 0.8 };
const COACH_AGAIN = { delay: 3600, ms: 1400, amp: 0.4 };

/** カードの高さ。下の「条件」までが1画面に入るくらい */
const CARD_H = 252;

/** 締切が近いときだけ、絵の左上に出す（ホームのカードと同じ言い方） */
function badgeOf(e: CalendarEvent): string | null {
  const n = nextDateOf(e);
  if (!n || n.label !== '予約締切' || n.days > 7) return null;
  return n.days === 0 ? '今日締切' : `締切まであと${n.days}日`;
}

export default function CandidateDeck({ events, colors, canUndo, onDecide, onUndo, onOpen, full, coach }: {
  /** まだ決めていない候補（先頭が一番上のカード） */
  events: CalendarEvent[];
  colors: Map<string, string>;
  canUndo: boolean;
  onDecide: (e: CalendarEvent, dir: 1 | -1) => void;
  onUndo: () => void;
  /** 無ければ、押しても開かない */
  onOpen?: (e: CalendarEvent) => void;
  /** 親の高さいっぱいに広げる（親は flex の縦並び） */
  full?: boolean;
  /** 指の動きの手本を見せる。人が触ったら、呼ぶ側が false にする */
  coach?: boolean;
}) {
  const [top, under] = events;
  // 飛んでいく途中のカード。次のカードはすぐ触れるように、別に描いておく
  const [leaving, setLeaving] = useState<CalendarEvent[]>([]);
  const [pulse, setPulse] = useState<{ dir: 1 | -1; n: number } | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const heartRef = useRef<HTMLButtonElement>(null);
  const els = useRef(new Map<string, HTMLDivElement>());
  const poses = useRef(new Map<string, Pose>());
  const springs = useRef(new Map<string, SpringHandle>());
  /** どちらへ払ったか（戻すとき、出ていった側から戻ってくる） */
  const sides = useRef(new Map<string, 1 | -1>());
  const order = useRef<{ top?: string; under?: string }>({});
  order.current = { top: top?.id, under: under?.id };

  const width = () => areaRef.current?.offsetWidth || 358;
  const threshold = () => swipeThreshold(width());

  const paint = (id: string) => {
    const el = els.current.get(id), p = poses.current.get(id);
    if (!el || !p) return;
    const deg = Math.max(-12, Math.min(12, (p.x / width()) * 9));
    el.style.transform = `translate3d(${p.x}px, ${(1 - p.r) * UNDER_DROP}px, 0) rotate(${deg}deg) scale(${UNDER_SCALE + (1 - UNDER_SCALE) * p.r})`;
    const k = Math.max(-1, Math.min(1, p.x / threshold()));
    el.style.setProperty('--like', String(Math.max(0, k)));
    el.style.setProperty('--pass', String(Math.max(0, -k)));
    // 一番上のカードを引いたぶんだけ、下の1枚がせり上がる
    const { top: t, under: u } = order.current;
    const q = t === id && u ? poses.current.get(u) : undefined;
    if (u && q) { q.r = Math.min(1, Math.abs(p.x) / threshold()); paint(u); }
  };

  const register = (id: string, role: Role) => (el: HTMLDivElement | null) => {
    if (!el) { els.current.delete(id); return; }
    els.current.set(id, el);
    if (!poses.current.has(id)) poses.current.set(id, { x: 0, r: role === 'under' ? 0 : 1 });
    paint(id);
  };
  // 画面から消えたカードの位置とばねを片づける
  useLayoutEffect(() => {
    for (const id of [...poses.current.keys()]) {
      if (els.current.has(id)) continue;
      poses.current.delete(id);
      springs.current.get(id)?.stop(); springs.current.delete(id);
    }
  });
  const pulseTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => { springs.current.forEach((s) => s.stop()); clearTimeout(pulseTimer.current); }, []);

  const slide = (id: string, to: number, o: { velocity?: number; damping?: number; response?: number; until?: (x: number) => boolean; done?: () => void } = {}) => {
    springs.current.get(id)?.stop();
    const p = poses.current.get(id);
    if (!p) return;
    const done = () => { if (springs.current.get(id) === s) springs.current.delete(id); o.done?.(); };
    const s: SpringHandle = spring({
      from: p.x, to, velocity: o.velocity ?? 0, damping: o.damping ?? 1, response: o.response ?? 0.4,
      onUpdate: (x) => {
        const q = poses.current.get(id);
        if (!q) return;
        q.x = x; paint(id);
        if (o.until?.(x)) { s.stop(); done(); }
      },
      onSettle: done,
    });
    springs.current.set(id, s);
  };
  /** 下で待っていたカードを、一番上の大きさまで上げる（ばねは 0〜1000 で動かす。0〜1 だと手前で止まる） */
  const rise = (id: string) => {
    const p = poses.current.get(id);
    if (!p) return;
    const s: SpringHandle = spring({
      from: p.r * 1000, to: 1000, damping: 0.8, response: 0.32,
      onUpdate: (v) => { const q = poses.current.get(id); if (q) { q.r = v / 1000; paint(id); } },
      onSettle: () => { if (springs.current.get(id) === s) springs.current.delete(id); },
    });
    springs.current.set(id, s);
  };
  const settle = (id: string, vx = 0) => {
    const p = poses.current.get(id);
    if (!p?.x) return;
    if (prefersReducedMotion()) { p.x = 0; paint(id); return; }
    slide(id, 0, { velocity: vx, damping: 0.85 });
  };

  const decide = (dir: 1 | -1, vx = 0) => {
    const e = top;
    if (!e) return;
    if (dir > 0) { if (heartRef.current) likeEffect(heartRef.current, e.id); } else haptic.select();
    sides.current.set(e.id, dir);
    setPulse((p) => ({ dir, n: (p?.n ?? 0) + 1 }));
    clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => setPulse(null), 400);
    const next = under?.id;
    if (prefersReducedMotion()) {
      const q = next ? poses.current.get(next) : undefined;
      if (next && q) { q.r = 1; paint(next); }
    } else {
      // 払った速さのまま、画面の外まで飛んでいく
      const out = window.innerWidth / 2 + width();
      setLeaving((l) => [...l.filter((x) => x.id !== e.id), e]);
      order.current = {};
      slide(e.id, dir * out, {
        velocity: dir * Math.max(dir * vx, 900), response: 0.5, until: (x) => Math.abs(x) > out * 0.85,
        done: () => setLeaving((l) => l.filter((x) => x.id !== e.id)),
      });
      if (next) rise(next);
    }
    onDecide(e, dir);
  };

  // 「戻す」で一番上に戻ってきたカードは、出ていった側から入れる
  const undoing = useRef(false);
  const undo = () => { haptic.select(); undoing.current = true; onUndo(); };
  useLayoutEffect(() => {
    if (!undoing.current || !top) return;
    undoing.current = false;
    const id = top.id;
    setLeaving((l) => l.filter((x) => x.id !== id));
    const p = poses.current.get(id), q = under && poses.current.get(under.id);
    if (q) { springs.current.get(under.id)?.stop(); q.x = 0; }
    if (!p) return;
    p.r = 1;
    if (prefersReducedMotion()) { p.x = 0; paint(id); return; }
    // まだ飛んでいる途中なら、その位置から戻る
    if (!springs.current.has(id)) p.x = (sides.current.get(id) ?? 1) * (window.innerWidth / 2 + width());
    paint(id);
    slide(id, 0, { damping: 0.86, response: 0.42 });
  }, [top?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── 手本 ───
  const buttonsRef = useRef<HTMLDivElement>(null);
  const coachId = coach ? top?.id : undefined;
  useEffect(() => {
    if (!coachId) return;
    // 動きを減らす端末では動かさず、♡ と × のボタンを1度光らせるだけ（CSS のアニメーションは止めてあるので直に）
    if (prefersReducedMotion()) {
      const t = setTimeout(() => {
        const ring = (on: boolean) => ({ boxShadow: `0 0 0 6px color-mix(in srgb, var(--accent-color) ${on ? 60 : 0}%, transparent)` });
        buttonsRef.current?.querySelectorAll('button:not(:disabled)').forEach((b) => b.animate([ring(false), ring(true), ring(true), ring(false)], { duration: 1600 }));
      }, COACH_FIRST.delay);
      return () => clearTimeout(t);
    }
    let raf = 0;
    let timer: ReturnType<typeof setTimeout>;
    const play = (c: typeof COACH_FIRST) => {
      timer = setTimeout(() => {
        const from = performance.now();
        const tick = () => {
          const p = poses.current.get(coachId);
          if (!p) return;
          const u = Math.min(1, (performance.now() - from) / c.ms);
          p.x = u < 1 ? coachAt(u) * c.amp * threshold() : 0;
          paint(coachId);
          if (u < 1) raf = requestAnimationFrame(tick); else play(COACH_AGAIN);
        };
        raf = requestAnimationFrame(tick);
      }, c.delay);
    };
    play(COACH_FIRST);
    // 途中で触られたら、その位置から戻す（つかんだなら、その位置からついていく）
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); if (!springs.current.has(coachId)) settle(coachId); };
  }, [coachId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── 指の動き ───
  const drag = useRef<{ pointer: number; id: string; sx: number; sy: number; px: number; on: boolean; past: boolean; at: number; v: ReturnType<typeof createVelocityTracker> } | null>(null);
  const dragged = useRef(false);
  const onPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if (!ev.isPrimary || ev.button !== 0 || !top || !els.current.get(top.id)?.contains(ev.target as Node)) return;
    const p = poses.current.get(top.id);
    drag.current = { pointer: ev.pointerId, id: top.id, sx: ev.clientX, sy: ev.clientY, px: p?.x ?? 0, on: false, past: false, at: performance.now(), v: createVelocityTracker() };
  };
  const onPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || ev.pointerId !== d.pointer) return;
    const mx = ev.clientX - d.sx;
    if (!d.on) {
      const my = ev.clientY - d.sy;
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      // 縦はページのスクロールにまかせる
      if (Math.abs(my) > Math.abs(mx)) { drag.current = null; return; }
      springs.current.get(d.id)?.stop();
      d.px = poses.current.get(d.id)?.x ?? 0;
      d.on = true; d.sx = ev.clientX; dragged.current = true;
      try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* noop */ }
      return;
    }
    const p = poses.current.get(d.id);
    if (!p) return;
    d.at = performance.now();
    p.x = d.px + mx;
    d.v.add(p.x);
    // しきい値を越えた・戻ったときに軽く震わせる（離せば決まる、が指で分かるように）
    const past = Math.abs(p.x) > threshold();
    if (past !== d.past) { d.past = past; haptic.select(); }
    paint(d.id);
  };
  const release = (ev: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || ev.pointerId !== d.pointer) return;
    drag.current = null;
    const p = poses.current.get(d.id);
    if (!d.on || !p) return;
    const vx = performance.now() - d.at > 80 ? 0 : d.v.get();
    const dest = p.x + project(vx, 0.996), dir = p.x > 0 ? 1 : -1;
    // 離した位置ではなく、その勢いで向かう先で決める
    if (!cancelled && order.current.top === d.id && Math.abs(p.x) > 12 && Math.sign(dest) === dir && Math.abs(dest) > threshold()) decide(dir, vx);
    else settle(d.id, vx);
  };

  const cards: { e: CalendarEvent; role: Role }[] = [
    ...(under ? [{ e: under, role: 'under' as const }] : []),
    ...(top ? [{ e: top, role: 'top' as const }] : []),
    ...leaving.filter((e) => e.id !== top?.id && e.id !== under?.id).map((e) => ({ e, role: 'leaving' as const })),
  ];
  return (
    // 飛んでいくカードで横のスクロールが出ないよう、画面の幅で切る
    <div data-tour="oma-deck" className={full ? 'flex-1 min-h-0 flex flex-col px-4 overflow-x-clip select-none' : '-mx-4 px-4 pt-1 overflow-x-clip select-none'} style={{ WebkitTouchCallout: 'none' }}>
      <div ref={areaRef} data-tour="oma-card" className={full ? 'relative flex-1 min-h-0 mb-7' : 'relative mb-6'} style={full ? { touchAction: 'none' } : { height: CARD_H, touchAction: 'pan-y' }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(ev) => release(ev, false)} onPointerCancel={(ev) => release(ev, true)}
        onClickCapture={(ev) => { if (dragged.current) { dragged.current = false; ev.preventDefault(); ev.stopPropagation(); } }}
        onDragStart={(ev) => ev.preventDefault()}>
        {cards.map(({ e, role }) => (
          <Card key={e.id} e={e} role={role} color={(e.workId && colors.get(e.workId)) || 'var(--accent-color)'} cardRef={register(e.id, role)} full={full}
            onOpen={onOpen && (() => { haptic.select(); onOpen(e); })} />
        ))}
      </div>
      <div ref={buttonsRef} className="flex items-center justify-center gap-7">
        <DeckButtons onPass={() => decide(-1)} onUndo={undo} onLike={() => decide(1)} canUndo={canUndo} liked={false} pulse={pulse} heartRef={heartRef} tour="oma-like" />
      </div>
    </div>
  );
}

function Card({ e, role, color, cardRef, onOpen, full }: { e: CalendarEvent; role: Role; color: string; cardRef: (el: HTMLDivElement | null) => void; onOpen?: () => void; full?: boolean }) {
  const img = displayImageUrls(e.imageUrl, e.authorId)[0];
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const isTop = role === 'top';
  const button = isTop && !!onOpen;
  const span = priceSpan(e);
  const badge = badgeOf(e);
  return (
    <div ref={cardRef} role={button ? 'button' : undefined} tabIndex={button ? 0 : undefined} aria-hidden={!isTop} onClick={button ? onOpen : undefined}
      onKeyDown={button ? (ev) => { if (ev.key === 'Enter') onOpen!(); } : undefined}
      className="absolute inset-0 rounded-[24px] border border-subtle overflow-hidden flex flex-col shadow-card text-left"
      style={{ backgroundColor: 'var(--bg-primary)', transformOrigin: '50% 100%', willChange: 'transform', zIndex: role === 'under' ? 1 : isTop ? 2 : 3, pointerEvents: isTop ? undefined : 'none' }}>
      {/* data-fly-art は一番上だけ（♡ したとき、この絵がカレンダーへ飛ぶ。2枚あると選べない） */}
      <div data-fly-art={isTop ? '' : undefined} className="relative flex-1 min-h-0 bg-fill-3 flex items-center justify-center overflow-hidden">
        {img && !failed
          ? <OptImg src={img} w={full ? 828 : 640} alt="" draggable={false} className="w-full h-full object-contain"
              style={{ opacity: loaded ? 1 : 0, transition: 'opacity 0.15s' }} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
          : <NoImageArt category={e.category} color={color} size={full ? 'lg' : 'sm'} event={full ? e : undefined} />}
        {badge && (
          <span className="absolute left-3 top-3 text-[13px] font-bold rounded-full px-2.5 py-1" style={{ backgroundColor: 'var(--color-destructive)', color: '#fff' }}>{badge}</span>
        )}
        <SwipeMarks />
      </div>
      <div className={full ? 'flex-shrink-0 px-5 pt-3.5 pb-4' : 'flex-shrink-0 px-4 pt-2.5 pb-3'}>
        <div className="flex items-center gap-1.5 text-[13px] text-label-secondary">
          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
          <span className="truncate">{e.workName}</span>
        </div>
        <div className={`mt-0.5 font-bold leading-snug line-clamp-2 ${full ? 'text-[20px]' : 'text-[17px]'}`}>{e.title}</div>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="flex-1 min-w-0 truncate text-[13px] text-label-secondary">{itemDateLines(e)[0]}</span>
          {span && <span className="flex-shrink-0 text-[17px] font-bold" style={{ color: 'var(--accent-text)' }}>¥{span.min.toLocaleString()}{span.max > span.min ? '〜' : ''}</span>}
        </div>
      </div>
    </div>
  );
}
