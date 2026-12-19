import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, Heart, Share2, ChevronRight, ChevronDown, Undo2, BellRing } from 'lucide-react';
import type { CalendarEvent, Offer } from '../../types';
import { WEEK_KEY, CATCHUP_KEY, type StoryGroup, type StoryPage } from '../../lib/story';
import { deriveStatus, deriveItemType, itemDateLines, todayStr } from '../../design/tokens';
import { FEATURE_PREMIUM } from '../../lib/constants';
import { isBirthdayEvent } from '../../lib/birthday';
import { useFeature, isPreorderSoon } from '../../lib/premium';
import { optimizedImage, displayImageUrls } from '../../lib/image';
import { getOffers, priceSpan, isStockStale, stockBadge, offerUrl, isSearchPageUrl, isAffiliateUrl, isOfficialOffer } from '../../lib/affiliate';
import { getLike, useLike, type LikeState } from '../../lib/likeStore';
import { sendLike } from '../../lib/likeQueue';
import { likeEffect } from '../../lib/likeEffect';
import { passEvent, restorePassed } from '../../lib/passed';
import { spring, project, createVelocityTracker, prefersReducedMotion, type SpringHandle } from '../../lib/fluid';
import { useShareEvent } from '../../hooks/useShareEvent';
import { haptic } from '../../lib/haptics';
import { setStoryAdsSuppressed } from '../../lib/adSuppress';
import { useBackToClose } from '../../lib/backStack';
import { loadHintsSeen, markHintsSeen } from '../../lib/hintsSeen';
import { useToast } from '../ui/Toast';
import PromoLine from '../ui/PromoLine';
import StatusBadge from '../ui/StatusBadge';
import OptImg from '../ui/OptImg';
import PrBadge from '../PrBadge';
import ReactionButton from '../item/ReactionButton';
import NoImageArt from '../item/NoImageArt';
import WorkBadge from './WorkBadge';
import { SwipeSummary, PassedSheet } from './SwipeSummary';
import type { AutoAddRule } from '../../lib/autoAddMatch';

// ホームの新着を、1枚ずつ「いる・いらない」で決めていくカード（2026-12-16 柴野）。
// 前は1件ずつめくるだけで、♡ は小さなボタンだった。アンケートで「情報が多すぎて追いきれない」が一番多く、
// 満足している人ほど ♡ を押していたので、1枚ごとに決める形にした。
//   右へ払う＝♡（カレンダーに入る）／左へ払う＝スキップ（もうカードに出さない）／押す＝詳細へ／下へ払う＝閉じる
//   下のボタンでも同じことができる。「戻す」は1つ前のカードに戻り、この回に決めたことなら取り消す（♡ も外す）
//   見終えたら、♡ した予定のまとめを出す。♡ が無ければそのまま閉じる
// カードの動きは指の位置から直に決める（lib/fluid のばね）。CSS のアニメーションに頼らないので、
// 「動きを減らす」の端末でも払う・ボタンで最後まで使える（そのときは飛ぶ動きを省いて、すぐ次のカードにする）

/** この回に決めたこと。♡ 済みの予定を右へ払ったときは何も残さない（戻しても ♡ は外さない） */
export type SwipeChoice = 'like' | 'pass';
/** 開いているカードの束。詳細へ行って戻ってきたときに、同じ束・同じ位置・決めたことから続ける */
export type DeckState = { group: StoryGroup; page: number; choices?: Map<string, SwipeChoice> };

const HINT_ID = 'swipe-cards';
/** 下に見えている次のカードの大きさと、下へずらす量 */
const UNDER_SCALE = 0.94;
const UNDER_DROP = 14;
/** ばねは 0〜K で動かす（lib/fluid は 0.1 より近づいたら止めるので、0〜1 だと手前で止まって飛ぶ） */
const K = 1000;

type Role = 'under' | 'top' | 'leaving';
/** カードの今の位置。r は下の1枚がどこまでせり上がったか（0＝下で待っている・1＝一番上の大きさ） */
type Pose = { x: number; y: number; r: number };
type Drag = {
  pointer: number; sx: number; sy: number; px: number; py: number;
  /** 下へ払い始めたときの画面の位置（戻る途中でつかんだら、その位置から） */
  ry: number;
  /** つかんだカード（カードの外から始めたときは null。下へ払って閉じるだけ） */
  card: string | null;
  axis: 'x' | 'y' | null; past: boolean; at: number;
  vx: ReturnType<typeof createVelocityTracker>; vy: ReturnType<typeof createVelocityTracker>;
};

function timeAgo(iso?: string): string {
  if (!iso) return '';
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m}分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時間前`;
  const d = Math.floor(h / 24);
  // 古い投稿の日付だけが出ると、発売日と見分けがつかない（「今週のまとめ 10/3」）。新しいうちだけ出す
  return d < 30 ? `${d}日前` : '';
}

/** その場で開けるお店（2026-10-04 柴野「在庫ありとか隠さずに、リンクに飛べちゃった方がいい。多すぎるとダメ」）。
 *  詳細ページの代表販路（primaryOffer）と同じ順＝在庫あり・セットでない・公式・安い順で、上の2店だけ。
 *  検索ページは商品が特定できないので、商品ページが1つでもあれば出さない */
const CARD_SHOPS = 2;
function cardShops(e: CalendarEvent): { shown: Offer[]; rest: number } {
  const offers = getOffers(e).filter((o) => o.url);
  const products = offers.filter((o) => !isSearchPageUrl(o.url));
  const base = products.length ? products : offers;
  const out = (o: Offer) => o.inStock === false && !isStockStale(e, o);
  const sorted = [...base].sort((a, b) =>
    (Number(out(a)) - Number(out(b))) ||
    (Number(!!a.isSet) - Number(!!b.isSet)) ||
    (Number(isOfficialOffer(b)) - Number(isOfficialOffer(a))) ||
    (Number(isAffiliateUrl(offerUrl(b))) - Number(isAffiliateUrl(offerUrl(a)))) ||
    ((a.price ?? Infinity) - (b.price ?? Infinity)));
  return { shown: sorted.slice(0, CARD_SHOPS), rest: Math.max(0, offers.length - CARD_SHOPS) };
}

export default function SwipeCards({ group, initial, initialChoices, likedIds, colors, passed, onClose, onSeen, onOpenDetail, onLike, onCalendar, onAutoAdd }: {
  group: StoryGroup;
  /** 最初に出すカード（group.pages の何枚目か） */
  initial: number;
  initialChoices?: Map<string, SwipeChoice>;
  /** 保存済みの予定。カードの予定は全予定の一覧から来るので likedByMe が入っていない */
  likedIds: Set<string>;
  /** 作品の色（画像の無い予定の絵に使う） */
  colors: Map<string, string>;
  /** スキップした予定（新しい順）。まとめの下から見返す */
  passed: CalendarEvent[];
  /** 見終えて ♡ が無かったときは、この回にスキップした数を渡す */
  onClose: (passedNow?: number) => void;
  /** カードが一番上に出るたび */
  onSeen: (e: CalendarEvent) => void;
  /** 詳細へ。戻ってきたときに続きから開けるよう、今の位置と決めたことも渡す */
  onOpenDetail: (e: CalendarEvent, at: { page: number; choices: Map<string, SwipeChoice> }, tab?: 'stock') => void;
  onLike: (e: CalendarEvent, want: boolean) => Promise<LikeState | void>;
  onCalendar: () => void;
  /** まとめですすめた条件で、おまかせ登録を開く */
  onAutoAdd: (rule: AutoAddRule) => void;
}) {
  const pages = group.pages;
  const n = pages.length;
  const navigate = useNavigate();
  const toast = useToast();
  const shareEvent = useShareEvent();
  const instantAlerts = useFeature('instantAlerts');
  const [idx, setIdx] = useState(() => Math.min(Math.max(0, initial), n));
  // ばねは画面の描き直しを待たずに動くので、今の位置は ref でも持つ
  const idxRef = useRef(idx);
  const go = (i: number) => { idxRef.current = i; setIdx(i); };
  const [choices, setChoices] = useState(() => new Map(initialChoices));
  // 飛んでいく途中のカード。次のカードはすぐ触れるように、別に描いておく
  const [leaving, setLeaving] = useState<StoryPage[]>([]);
  const [hint, setHint] = useState(() => !loadHintsSeen().has(HINT_ID));
  const [pulse, setPulse] = useState<{ dir: 1 | -1; n: number } | null>(null);
  const [passedOpen, setPassedOpen] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Android の戻るで閉じる（前はアプリごと終わっていた）
  useBackToClose(true, () => onCloseRef.current());

  const top = pages[idx];
  const under = pages[idx + 1];
  const ended = idx >= n;
  const likedNow = pages.filter((p) => choices.get(p.event.id) === 'like').map((p) => p.event);
  const summary = ended && likedNow.length > 0;
  const isLiked = (e: CalendarEvent) => getLike(e.id)?.liked ?? likedIds.has(e.id);
  const topLiked = useLike(top?.event.id ?? '', { liked: !!top && likedIds.has(top.event.id), count: 0 }).liked;
  const colorOf = (e: CalendarEvent) => (e.workId && colors.get(e.workId)) || group.color;

  // 開いている間はバナーを伏せ、下の画面がスクロールしないようにする
  useEffect(() => {
    setStoryAdsSuppressed(true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { setStoryAdsSuppressed(false); document.body.style.overflow = prev; };
  }, []);

  useEffect(() => { if (top) onSeen(top.event); }, [top?.event.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2枚先の画像を先に読んでおく（次の1枚は下に描いてあるので、もう読んでいる）
  useEffect(() => {
    const e = pages[idx + 2]?.event;
    const src = e && displayImageUrls(e.imageUrl, e.authorId)[0];
    if (src) { const im = new Image(); im.src = optimizedImage(src, 828); }
  }, [idx]); // eslint-disable-line react-hooks/exhaustive-deps

  // 見終えて ♡ が無ければ、まとめは出さずに閉じる（最後のカードが飛んでいくのを少しだけ待つ）
  useEffect(() => {
    if (!ended || summary) return;
    const passedNow = [...choices.values()].filter((c) => c === 'pass').length;
    const t = setTimeout(() => onCloseRef.current(passedNow), prefersReducedMotion() ? 0 : 200);
    return () => clearTimeout(t);
  }, [ended, summary]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeHint = () => { if (hint) { setHint(false); markHintsSeen(HINT_ID); } };
  const choose = (id: string, c: SwipeChoice) => setChoices((m) => new Map(m).set(id, c));
  const unchoose = (id: string, only?: SwipeChoice) => setChoices((m) => {
    if (!m.has(id) || (only && m.get(id) !== only)) return m;
    const next = new Map(m);
    next.delete(id);
    return next;
  });

  // ─── カードの動き ───────────────────────────────────────────────
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const heartRef = useRef<HTMLButtonElement>(null);
  const els = useRef(new Map<string, HTMLDivElement>());
  const poses = useRef(new Map<string, Pose>());
  const moves = useRef(new Map<string, SpringHandle>());
  const rises = useRef(new Map<string, SpringHandle>());
  /** どちらへ払ったか（戻すとき、出ていった側から戻ってくる） */
  const sides = useRef(new Map<string, 1 | -1>());
  /** 下へ払って閉じている途中（この間は決める・戻すを受けない） */
  const closing = useRef(false);
  /** 保存している途中の ♡ */
  const saving = useRef(new Set<Promise<unknown>>());

  const width = () => areaRef.current?.offsetWidth || 320;
  /** ここまで引いたら、離すと決まる */
  const threshold = () => Math.min(width() * 0.32, 130);

  const paint = (id: string) => {
    const el = els.current.get(id), p = poses.current.get(id);
    if (!el || !p) return;
    const t = threshold();
    const deg = Math.max(-12, Math.min(12, (p.x / width()) * 9));
    el.style.transform = `translate3d(${p.x}px, ${p.y + (1 - p.r) * UNDER_DROP}px, 0) rotate(${deg}deg) scale(${UNDER_SCALE + (1 - UNDER_SCALE) * p.r})`;
    // 引いた向きの印（♡・スキップ）の濃さ。カードの中の印が CSS の変数で読む
    const k = Math.max(-1, Math.min(1, p.x / t));
    el.style.setProperty('--like', String(Math.max(0, k)));
    el.style.setProperty('--pass', String(Math.max(0, -k)));
    // 一番上のカードを引いたぶんだけ、下の1枚がせり上がる
    const i = idxRef.current;
    if (pages[i]?.event.id !== id) return;
    const below = pages[i + 1]?.event.id;
    const u = below ? poses.current.get(below) : undefined;
    if (!below || !u) return;
    u.r = Math.min(1, Math.abs(p.x) / t);
    paint(below);
  };

  const register = (id: string, role: Role) => (el: HTMLDivElement | null) => {
    if (!el) { els.current.delete(id); return; }
    els.current.set(id, el);
    if (!poses.current.has(id)) poses.current.set(id, { x: 0, y: 0, r: role === 'under' ? 0 : 1 });
    paint(id);
  };

  // 画面から消えたカードの位置とばねを片づける
  useLayoutEffect(() => {
    for (const id of [...poses.current.keys()]) {
      if (els.current.has(id)) continue;
      poses.current.delete(id);
      moves.current.get(id)?.stop(); moves.current.delete(id);
      rises.current.get(id)?.stop(); rises.current.delete(id);
    }
  });

  const move = (id: string, to: { x: number; y: number }, o: {
    /** 離したときの横の速さ（px/s）。そのまま引き継ぐ */
    velocity?: number; damping?: number; response?: number;
    /** 着く前に終わりにしてよい位置（画面の外へ出たら、そこで片づける） */
    until?: (p: Pose) => boolean;
    onSettle?: () => void;
  } = {}) => {
    moves.current.get(id)?.stop();
    const p = poses.current.get(id);
    if (!p) return;
    const from = { x: p.x, y: p.y }, dx = to.x - from.x, dy = to.y - from.y;
    const done = () => { if (moves.current.get(id) === h) moves.current.delete(id); o.onSettle?.(); };
    const h: SpringHandle = spring({
      from: 0, to: K, velocity: Math.abs(dx) > 1 ? ((o.velocity ?? 0) / dx) * K : 0,
      damping: o.damping ?? 1, response: o.response ?? 0.4,
      onUpdate: (v) => {
        const q = poses.current.get(id);
        if (!q) return;
        q.x = from.x + dx * (v / K);
        q.y = from.y + dy * (v / K);
        paint(id);
        if (o.until?.(q)) { h.stop(); done(); }
      },
      onSettle: done,
    });
    moves.current.set(id, h);
  };

  /** 下で待っていたカードを、一番上の大きさまで上げる（少しだけ弾む） */
  const rise = (id: string) => {
    rises.current.get(id)?.stop();
    const p = poses.current.get(id);
    if (!p) return;
    const h: SpringHandle = spring({
      from: p.r * K, to: K, damping: 0.8, response: 0.32,
      onUpdate: (v) => { const q = poses.current.get(id); if (q) { q.r = v / K; paint(id); } },
      onSettle: () => { if (rises.current.get(id) === h) rises.current.delete(id); },
    });
    rises.current.set(id, h);
  };

  /** 届かなかったカードを元の位置へ戻す */
  const settle = (id: string, vx = 0) => {
    const p = poses.current.get(id);
    if (!p || (!p.x && !p.y)) return;
    if (prefersReducedMotion()) { moves.current.get(id)?.stop(); p.x = 0; p.y = 0; paint(id); return; }
    move(id, { x: 0, y: 0 }, { velocity: vx, damping: 0.85, response: 0.4 });
  };

  // 決まった側のボタンを一瞬はずませる（払って決めたときも、何が起きたかがボタンで分かる）
  const pulseTimer = useRef<ReturnType<typeof setTimeout>>();
  const bump = (dir: 1 | -1) => {
    setPulse((p) => ({ dir, n: (p?.n ?? 0) + 1 }));
    clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => setPulse(null), 400);
  };

  /** 一番上のカードを決める。dir: 1＝♡・-1＝スキップ。vx は払った速さ（ボタンのときは 0） */
  const decide = (dir: 1 | -1, vx = 0) => {
    const i = idxRef.current, page = pages[i];
    if (!page || closing.current) return;
    const e = page.event, id = e.id;
    closeHint();
    if (dir < 0) {
      haptic.select();
      // もう ♡ している予定は、スキップにしない（♡ はそのまま。「スキップした予定」にも並べない）
      if (!isLiked(e)) passEvent(id);
      choose(id, 'pass');
    } else if (isLiked(e)) {
      // もう ♡ している予定は、そのまま次へ
      haptic.select();
    } else {
      // ♡ の手ごたえ（振動と、♡ から走る線）
      if (heartRef.current) likeEffect(heartRef.current);
      choose(id, 'like');
      const job = sendLike(e, true, false, (want) => onLike(e, want)).then((ok) => {
        saving.current.delete(job);
        if (ok) return;
        unchoose(id, 'like');
        toast('カレンダーに入れられませんでした', 'error');
      });
      saving.current.add(job);
    }
    sides.current.set(id, dir);
    bump(dir);
    const next = pages[i + 1]?.event.id;
    const p = poses.current.get(id);
    if (prefersReducedMotion() || !p) {
      moves.current.get(id)?.stop();
      const q = next ? poses.current.get(next) : undefined;
      if (next && q) { q.r = 1; paint(next); }
    } else {
      // 払った速さのまま、画面の外まで飛んでいく
      const w = width();
      setLeaving((l) => [...l.filter((x) => x.event.id !== id), page]);
      move(id, { x: dir * (window.innerWidth / 2 + w), y: p.y }, {
        velocity: dir * Math.max(dir * vx, 900), response: 0.5,
        until: (q) => Math.abs(q.x) > window.innerWidth / 2 + w * 0.75,
        onSettle: () => setLeaving((l) => l.filter((x) => x.event.id !== id)),
      });
      if (next) rise(next);
    }
    go(i + 1);
  };

  /** 1つ前のカードに戻る。この回に決めたことなら取り消す */
  const undo = () => {
    const i = idxRef.current;
    if (i <= 0 || closing.current) return;
    const e = pages[i - 1].event, id = e.id;
    haptic.select();
    const c = choices.get(id);
    const dir = sides.current.get(id) ?? (c === 'like' || (!c && isLiked(e)) ? 1 : -1);
    if (c === 'like') void sendLike(e, false, true, (want) => onLike(e, want));
    if (c === 'pass') restorePassed(id);
    if (c) unchoose(id);
    // 今の一番上は、下の1枚に戻る（戻ってくるカードが近づくにつれて沈む。paint が決める）
    const cur = pages[i]?.event.id;
    const q = cur ? poses.current.get(cur) : undefined;
    if (cur && q) { moves.current.get(cur)?.stop(); rises.current.get(cur)?.stop(); q.x = 0; q.y = 0; }
    moves.current.get(id)?.stop();
    setLeaving((l) => l.filter((x) => x.event.id !== id));
    if (prefersReducedMotion()) {
      poses.current.set(id, { x: 0, y: 0, r: 1 });
      if (cur && q) { q.r = 0; paint(cur); }
    } else {
      // まだ飛んでいる途中ならその位置から、もう消えていたら出ていった側の画面の外から戻ってくる
      if (!els.current.has(id) || !poses.current.has(id)) poses.current.set(id, { x: dir * (window.innerWidth / 2 + width()), y: 0, r: 1 });
      move(id, { x: 0, y: 0 }, { damping: 0.86, response: 0.42 });
    }
    go(i - 1);
  };

  // ─── 下へ払って閉じる ───────────────────────────────────────────
  const rootY = useRef(0);
  const rootSpring = useRef<SpringHandle | null>(null);
  const setRootY = (y: number) => {
    rootY.current = y;
    const el = rootRef.current;
    if (el) el.style.transform = y ? `translate3d(0, ${y}px, 0)` : '';
  };
  const closeDown = (vy: number) => {
    closing.current = true;
    rootSpring.current?.stop();
    if (prefersReducedMotion()) { onCloseRef.current(); return; }
    const h = window.innerHeight;
    let done = false;
    const finish = () => { if (done) return; done = true; s.stop(); onCloseRef.current(); };
    const s: SpringHandle = spring({
      from: rootY.current, to: h + 40, velocity: Math.max(0, vy), response: 0.32,
      onUpdate: (y) => { if (done) return; setRootY(y); if (y >= h) finish(); },
      onSettle: finish,
    });
    rootSpring.current = s;
  };
  const rootBack = (vy: number) => {
    rootSpring.current?.stop();
    if (prefersReducedMotion()) { setRootY(0); return; }
    rootSpring.current = spring({ from: rootY.current, to: 0, velocity: vy, response: 0.34, onUpdate: setRootY });
  };

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      moves.current.forEach((s) => s.stop());
      rises.current.forEach((s) => s.stop());
      rootSpring.current?.stop();
      clearTimeout(pulseTimer.current);
    };
  }, []);

  // ─── 指の動き ───────────────────────────────────────────────────
  const drag = useRef<Drag | null>(null);
  // 払った直後のクリック（指を離したときに出る）で、詳細やボタンが反応しないようにする
  const dragged = useRef(false);
  // 案内が出ているときの最初の1回は、案内を消すだけ
  const tapOnHint = useRef(false);

  // スタンプの選択など、ここから開いた別の層（portal）を触ったときも React では親へ伝わってくるので、この画面の中だけを見る
  const inside = (ev: React.SyntheticEvent) => ev.currentTarget.contains(ev.target as Node);

  const onPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!inside(ev)) return;
    tapOnHint.current = hint;
    closeHint();
    dragged.current = false;
    // 2本目の指は見ない。前の指が離れたのを取りこぼしていても、次の1本目で始め直す
    if (!ev.isPrimary || closing.current || ev.button !== 0) return;
    const stale = drag.current;
    drag.current = null;
    if (stale?.card) settle(stale.card);
    if (stale?.axis === 'y') rootBack(0);
    const target = ev.target as HTMLElement;
    if (target.closest('[data-no-swipe]')) return;
    const id = pages[idxRef.current]?.event.id;
    const card = id && els.current.get(id)?.contains(target) ? id : null;
    // 戻る途中のカードも、その位置でつかめる
    if (card) moves.current.get(card)?.stop();
    const p = card ? poses.current.get(card) : undefined;
    drag.current = {
      pointer: ev.pointerId, sx: ev.clientX, sy: ev.clientY, px: p?.x ?? 0, py: p?.y ?? 0, ry: 0,
      card, axis: null, past: false, at: performance.now(), vx: createVelocityTracker(), vy: createVelocityTracker(),
    };
  };

  const onPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || ev.pointerId !== d.pointer) return;
    const mx = ev.clientX - d.sx, my = ev.clientY - d.sy;
    if (!d.axis) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      // 下へ＝閉じる。それ以外はカードをつかむ（カードの外から始めたときは、下へだけ）
      if (my > 0 && my > Math.abs(mx)) {
        d.axis = 'y';
        rootSpring.current?.stop();
        d.ry = rootY.current;
        if (d.card) settle(d.card);
      }
      else if (d.card) d.axis = 'x';
      else { drag.current = null; return; }
      // 気づいた位置からついていく（8px ぶん飛ばない）
      d.sx = ev.clientX; d.sy = ev.clientY;
      dragged.current = true;
      try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* noop */ }
      return;
    }
    d.at = performance.now();
    if (d.axis === 'y') {
      const y = Math.max(0, d.ry + my);
      d.vy.add(y);
      setRootY(y);
      return;
    }
    const p = d.card ? poses.current.get(d.card) : undefined;
    if (!d.card || !p) return;
    p.x = d.px + mx;
    p.y = d.py + my * 0.3;
    d.vx.add(p.x);
    // しきい値を越えた・戻ったときに軽く震わせる（離せば決まる、が指で分かるように）
    const past = Math.abs(p.x) > threshold();
    if (past !== d.past) { d.past = past; haptic.select(); }
    paint(d.card);
  };
  const release = (ev: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || ev.pointerId !== d.pointer) return;
    drag.current = null;
    // 止めてから離したときは、勢いは無かったことにする（速さは動いている間しか測れない）
    const still = performance.now() - d.at > 80;
    if (d.axis === 'y') {
      const y = rootY.current, vy = still ? 0 : d.vy.get();
      if (!cancelled && y > 24 && y + project(vy, 0.996) > window.innerHeight * 0.28) closeDown(vy);
      else rootBack(vy);
      return;
    }
    if (!d.card) return;
    const p = poses.current.get(d.card);
    if (!p) return;
    if (!cancelled && d.axis === 'x' && pages[idxRef.current]?.event.id === d.card) {
      // 離した位置ではなく、その勢いで向かう先で決める（軽く払っても決まる・引いてから戻せばやめられる）
      const vx = still ? 0 : d.vx.get();
      const dest = p.x + project(vx, 0.996);
      const dir = p.x > 0 ? 1 : -1;
      if (Math.abs(p.x) > 12 && Math.sign(dest) === dir && Math.abs(dest) > threshold()) { decide(dir, vx); return; }
      settle(d.card, vx);
      return;
    }
    settle(d.card);
  };

  // 保存が終わる前にカレンダーを開くと、入れたばかりの予定がまだ出ていない。終わるのを少しだけ待つ
  const leavingForCalendar = useRef(false);
  const toCalendar = async () => {
    if (leavingForCalendar.current) return;
    leavingForCalendar.current = true;
    await Promise.race([Promise.all([...saving.current]), new Promise((r) => setTimeout(r, 2000))]);
    // 待っている間に閉じていたら、開かない
    if (alive.current) onCalendar();
  };

  // おまかせ登録へ。カレンダーへ行くときと同じく、♡ の保存を待ってから
  const toAutoAdd = async (rule: AutoAddRule) => {
    if (leavingForCalendar.current) return;
    leavingForCalendar.current = true;
    await Promise.race([Promise.all([...saving.current]), new Promise((r) => setTimeout(r, 2000))]);
    if (alive.current) onAutoAdd(rule);
  };

  const openDetail = (e: CalendarEvent, tab?: 'stock') => onOpenDetail(e, { page: idxRef.current, choices }, tab);
  const onCardClick = (ev: React.MouseEvent) => {
    if (!inside(ev) || !top) return;
    if (tapOnHint.current) { tapOnHint.current = false; return; }
    if ((ev.target as HTMLElement).closest('button, a, [role="button"]')) return;
    haptic.select();
    openDetail(top.event);
  };

  if (!n) return null;
  const shown = pages[Math.min(idx, n - 1)];
  const at = Math.min(idx, n - 1);
  const cards: { page: StoryPage; role: Role }[] = [
    ...(under ? [{ page: under, role: 'under' as const }] : []),
    ...(top ? [{ page: top, role: 'top' as const }] : []),
    ...leaving.filter((l) => l.event.id !== top?.event.id && l.event.id !== under?.event.id).map((page) => ({ page, role: 'leaving' as const })),
  ];

  // 下のタブ（z-[100]）より上に出す。親の重なり順に左右されないよう body の直下に描く
  return createPortal(
    <div ref={rootRef} role="dialog" aria-modal="true" aria-label={`${group.title}の新着`} className="fixed inset-0 z-[110] flex flex-col select-none"
      style={{ backgroundColor: 'var(--bg-primary)', WebkitTouchCallout: 'none' }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(ev) => release(ev, false)} onPointerCancel={(ev) => release(ev, true)}
      onClickCapture={(ev) => { if (dragged.current && inside(ev)) { dragged.current = false; ev.preventDefault(); ev.stopPropagation(); } }}
      // パソコンのマウスで画像やリンクの上から払うと、そのドラッグが始まって払えないので止める
      onDragStart={(ev) => ev.preventDefault()}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col min-h-0" style={{ paddingTop: 'calc(var(--sat) + 8px)', touchAction: 'none' }}>
        <div style={{ visibility: ended ? 'hidden' : undefined }}>
          {/* 進み具合（1本＝1予定）。見た分と今の1本を塗る。
              多すぎると線が見えないので、21件からは全体のうちどこまで来たかの1本にする */}
          <div className="flex items-center gap-2 px-4">
            {n <= 20 ? (
              <div className="flex-1 flex gap-1">
                {pages.map((p, i) => (
                  <span key={p.event.id} className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }}>
                    {i <= at && <span className="block h-full w-full" style={{ backgroundColor: 'var(--label-primary)' }} />}
                  </span>
                ))}
              </div>
            ) : (
              <span className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }}>
                <span className="block h-full" style={{ width: `${((at + 1) / n) * 100}%`, backgroundColor: 'var(--label-primary)' }} />
              </span>
            )}
            <span className="flex-shrink-0 px-2 py-0.5 rounded-full text-[15px] font-bold tabular-nums" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
              {at + 1}<span className="text-label-tertiary font-bold"> / {n}</span>
            </span>
          </div>
          <div className="flex items-center gap-2 pl-4 pr-3 pt-2.5 pb-2">
            <WorkBadge title={group.title} color={group.color} image={group.image} size={32} label={group.key === WEEK_KEY ? '今週' : group.key === CATCHUP_KEY ? '♡' : undefined} />
            <span className="text-[15px] font-bold truncate">{group.title}</span>
            {group.key !== CATCHUP_KEY && <span className="text-[13px] text-label-tertiary flex-shrink-0">{timeAgo(shown.event.createdAt)}</span>}
            {/* 閉じ方が分からないという声（2026-12-17 柴野）で、矢印だけでなく行き先を書く */}
            <button onClick={() => onClose()} className="pressable ml-auto flex items-center gap-0.5 h-9 pl-2.5 pr-3 rounded-full text-[13px] font-bold flex-shrink-0"
              style={{ backgroundColor: 'var(--fill-tertiary)' }}>
              <ChevronDown size={18} />ホームへ
            </button>
          </div>
        </div>

        <div ref={areaRef} className="relative flex-1 min-h-0 mx-4 mb-5">
          {cards.map(({ page, role }) => (
            <Card key={page.event.id} page={page} role={role} cardRef={register(page.event.id, role)}
              weekly={group.key === WEEK_KEY || group.key === CATCHUP_KEY} color={colorOf(page.event)} likedInit={likedIds.has(page.event.id)}
              promo={FEATURE_PREMIUM && !instantAlerts}
              onClick={onCardClick}
              onShare={() => { haptic.select(); void shareEvent(page.event, page.event.workName); }}
              onShops={() => { haptic.select(); openDetail(page.event, 'stock'); }}
              onPromo={() => { onClose(); navigate('/premium?from=instantAlerts'); }} />
          ))}
          {/* 初めてのときだけ、右と左の意味をカードに重ねて見せる。どこかに触れたら消える */}
          {hint && !ended && (
            <div aria-hidden className="absolute inset-0 z-[4] rounded-[24px] overflow-hidden flex flex-col text-white text-[15px] font-bold pointer-events-none"
              style={{ backgroundColor: 'rgba(0,0,0,0.6)', animation: 'fadeIn .2s ease both' }}>
              <div className="flex-1 flex">
                <div className="flex-1 flex flex-col items-center justify-center gap-2" style={{ borderRight: '1px dashed rgba(255,255,255,0.5)' }}>
                  <X size={34} />スキップ
                </div>
                <div className="flex-1 flex flex-col items-center justify-center gap-2">
                  <Heart size={34} fill="var(--accent-color)" style={{ color: 'var(--accent-color)' }} />カレンダーに入れる
                </div>
              </div>
              <div className="flex items-center justify-center gap-1.5 py-3.5 text-[15px]" style={{ borderTop: '1px dashed rgba(255,255,255,0.5)' }}>
                <ChevronDown size={20} style={{ animation: 'swipeDownNudge 1.2s ease-in-out infinite' }} />下へ引くとホームへ
              </div>
            </div>
          )}
        </div>

        {/* 払う代わりに押せるボタン。♡ だけ目立たせる */}
        <div className="flex items-center justify-center gap-7 px-4" style={{ paddingBottom: 'calc(var(--sab) + 12px)', visibility: ended ? 'hidden' : undefined }}>
          <div className="flex flex-col items-center gap-1.5">
            <button onClick={() => decide(-1)} aria-label="スキップ"
              className="pressable w-[60px] h-[60px] rounded-full flex items-center justify-center border border-subtle" style={{ backgroundColor: 'var(--bg-secondary)' }}>
              <span key={pulse?.dir === -1 ? pulse.n : 0} className="flex" style={pulse?.dir === -1 ? { animation: 'countPop .3s ease' } : undefined}><X size={28} /></span>
            </button>
            <span className="text-[11px] text-label-secondary leading-none">スキップ</span>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <button onClick={undo} disabled={idx === 0} aria-label="戻す"
              className="pressable w-11 h-11 rounded-full flex items-center justify-center border border-subtle disabled:opacity-[0.35]" style={{ backgroundColor: 'var(--bg-secondary)' }}>
              <Undo2 size={20} />
            </button>
            <span className="text-[11px] text-label-secondary leading-none" style={idx === 0 ? { opacity: 0.35 } : undefined}>戻す</span>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <button ref={heartRef} onClick={() => decide(1)} aria-label="いいね" aria-pressed={topLiked}
              className="pressable w-[60px] h-[60px] rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              <span key={pulse?.dir === 1 ? pulse.n : 0} className="flex" style={pulse?.dir === 1 ? { animation: 'countPop .3s ease' } : undefined}>
                <Heart size={28} fill={topLiked || pulse?.dir === 1 ? 'currentColor' : 'none'} />
              </span>
            </button>
            <span className="text-[11px] text-label-secondary leading-none">いいね</span>
          </div>
        </div>
      </div>

      {summary && (
        <SwipeSummary liked={likedNow} passedCount={passed.length} colorOf={colorOf}
          onUndo={undo} onCalendar={() => void toCalendar()} onClose={() => onClose()} onShowPassed={() => setPassedOpen(true)} onAutoAdd={(rule) => void toAutoAdd(rule)} />
      )}
      <PassedSheet open={passedOpen} events={passed} likedIds={likedIds} colorOf={colorOf}
        onClose={() => setPassedOpen(false)} onOpen={(e) => openDetail(e)} onLike={onLike}
        // この束でスキップした予定を ♡ したら、まとめの件数に足す（保存できなかったらスキップに戻る）
        onLiked={(e, ok) => setChoices((m) => (m.get(e.id) === (ok ? 'pass' : 'like') ? new Map(m).set(e.id, ok ? 'like' : 'pass') : m))} />
    </div>,
    document.body,
  );
}

/** 1枚のカード。中身は前の「1件ずつめくる画面」と同じ（画像・なぜ出ているか・状態・名前・日付・値段・お店） */
function Card({ page, role, cardRef, weekly, color, likedInit, promo, onClick, onShare, onShops, onPromo }: {
  page: StoryPage; role: Role; cardRef: (el: HTMLDivElement | null) => void;
  /** 今週のまとめ（いろいろな作品が混ざるので、作品名も出す） */
  weekly: boolean;
  color: string; likedInit: boolean;
  /** 受付開始の即時通知の案内を出してよい人（無料の人） */
  promo: boolean;
  onClick: (ev: React.MouseEvent) => void; onShare: () => void; onShops: () => void; onPromo: () => void;
}) {
  const e = page.event;
  const { liked } = useLike(e.id, { liked: likedInit, count: e.likes ?? 0 });
  const img = displayImageUrls(e.imageUrl, e.authorId)[0];
  // 画像は読み終えてから出す。読めなかったら画像なしの絵にする
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // 下で待つカードとして出てきたときだけ、ふわっと出す（役目が変わるたびにやり直さない）
  const [fadeIn] = useState(role === 'under');
  const type = deriveItemType(e);
  const span = priceSpan(e);
  const price = span ? `¥${span.min.toLocaleString()}${span.max > span.min ? '〜' : ''}` : null;
  const shops = cardShops(e);
  const isTop = role === 'top';
  return (
    <div ref={cardRef} aria-hidden={!isTop} onClick={isTop ? onClick : undefined}
      className="absolute inset-0 rounded-[24px] border border-subtle overflow-hidden flex flex-col shadow-card"
      style={{
        backgroundColor: 'var(--bg-secondary)', transformOrigin: '50% 100%', willChange: 'transform',
        zIndex: role === 'under' ? 1 : isTop ? 2 : 3, pointerEvents: isTop ? undefined : 'none',
        animation: fadeIn ? 'fadeIn .2s ease both' : undefined,
      }}>
      {/* 小さい画面（SE）では画像の方を縮めて、下の文字とお店が切れないようにする */}
      <div className="relative flex-1 min-h-[120px] bg-fill-3 flex items-center justify-center overflow-hidden">
        {img && !failed
          ? <OptImg src={img} w={828} alt={e.title} draggable={false} className="w-full h-full object-contain"
              style={{ opacity: loaded ? 1 : 0, transition: 'opacity 0.15s' }}
              onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
          : <NoImageArt category={e.category} color={color} size="lg" event={e} />}
        {/* なぜ出ているか（締切まであと2日・今週発売・人気・新着）と、♡ 済みの印 */}
        <div className="absolute left-3 top-3 flex items-center gap-1.5">
          {page.badge && (
            <span className="text-[15px] font-bold rounded-full px-3 py-1"
              style={page.badge === '新着' || page.badge === '再入荷'
                ? { backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }
                : page.badge.includes('締切')
                  ? { backgroundColor: 'var(--color-destructive)', color: '#fff' }
                  : { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              {page.badge}
            </span>
          )}
          {liked && (
            <span aria-label="いいねした予定" className="w-[30px] h-[30px] rounded-full flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-secondary)', animation: 'swipePop .45s cubic-bezier(0.34,1.56,0.64,1) both' }}>
              <Heart size={16} fill="var(--accent-color)" style={{ color: 'var(--accent-color)' }} />
            </span>
          )}
        </div>
        {/* スタンプと共有。ここから払い始めない（スタンプは押したまま払って選ぶことがある） */}
        <div data-no-swipe className="absolute right-3 top-3 flex items-center gap-2">
          <span className="min-w-[40px] h-10 px-1 rounded-full flex items-center justify-center border border-subtle" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <ReactionButton eventId={e.id} size={20} />
          </span>
          <button onClick={onShare} aria-label="共有"
            className="pressable w-10 h-10 rounded-full flex items-center justify-center border border-subtle" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <Share2 size={19} className="text-label-secondary" />
          </button>
        </div>
        {/* 引いている間だけ、引いた向きの印が浮かぶ（濃さは引いた量。SwipeCards の paint が --like・--pass を入れる） */}
        <span aria-hidden className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{ opacity: 'var(--like, 0)', transform: 'scale(calc(0.7 + 0.3 * var(--like, 0)))' }}>
          <span className="w-[76px] h-[76px] rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
            <Heart size={38} fill="currentColor" />
          </span>
        </span>
        <span aria-hidden className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none"
          style={{ opacity: 'var(--pass, 0)', transform: 'scale(calc(0.7 + 0.3 * var(--pass, 0)))' }}>
          <span className="w-[76px] h-[76px] rounded-full flex items-center justify-center text-white" style={{ backgroundColor: 'rgba(0,0,0,0.72)' }}>
            <X size={38} />
          </span>
          <span className="px-2.5 py-1 rounded-full text-[13px] font-bold text-white" style={{ backgroundColor: 'rgba(0,0,0,0.72)' }}>スキップ</span>
        </span>
      </div>

      <div className="flex-shrink-0 flex flex-col px-4 pt-3 pb-3.5">
        {weekly && e.workName && <div className="mb-1 text-[13px] text-label-secondary truncate">{e.workName}</div>}
        <div className="flex items-center gap-1.5 flex-wrap">
          {!isBirthdayEvent(e) && <StatusBadge status={deriveStatus(e)} type={type} />}
          {/* お店のリンク（広告を含む）を出すときは PR の印 */}
          {shops.shown.length > 0 && <PrBadge />}
        </div>
        <div className="mt-1.5 text-[17px] font-bold leading-snug line-clamp-2">{e.title}</div>
        <div className="mt-1 text-[13px] text-label-secondary">{itemDateLines(e).join(' / ')}</div>
        {price && <div className="mt-1 text-[20px] font-bold" style={{ color: 'var(--accent-text)' }}>{price}</div>}
        {/* お店はその場で開ける（2店まで）。ほかは詳細の在庫タブへ */}
        {shops.shown.length > 0 && (
          <div className="mt-2 flex flex-col gap-1.5">
            {shops.shown.map((o, i) => {
              const b = !isStockStale(e, o) && stockBadge(o);
              const tone = b && (b.tone === 'ok' ? 'var(--color-success)' : b.tone === 'out' ? 'var(--color-destructive)' : 'var(--status-info)');
              return (
                <a key={`${i}-${o.url}`} href={offerUrl(o)} target="_blank" rel="noopener nofollow" draggable={false} onClick={() => haptic.select()}
                  className="pressable flex items-center gap-2 rounded-[12px] px-3 py-2" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                  <span className="flex-1 min-w-0 text-[13px] truncate" style={b && b.tone === 'out' ? { opacity: 0.55 } : undefined}>
                    {o.label && <span className="font-bold">{o.label}<span className="text-label-tertiary font-normal"> ・ </span></span>}
                    {o.retailer || 'お店'}{isSearchPageUrl(o.url) && o.label !== '検索結果' ? '（検索）' : ''}
                  </span>
                  {b && <span className="flex-shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded" style={{ color: tone as string, background: 'var(--fill-secondary, rgba(120,120,128,0.16))' }}>{b.text}</span>}
                  <span className="flex-shrink-0 text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>{o.price ? `¥${o.price.toLocaleString()}` : '開く ↗'}</span>
                </a>
              );
            })}
            {shops.rest > 0 && (
              <button onClick={onShops} className="pressable self-start flex items-center gap-0.5 text-[13px] text-label-secondary">
                ほか{shops.rest}店を見る<ChevronRight size={14} className="text-label-tertiary" />
              </button>
            )}
          </div>
        )}
        {/* 受付開始の即時通知の案内（無料の人・予約受付がこれから始まるグッズだけ）。押したら閉じて課金の案内へ */}
        {promo && !!e.preorderStartTime && isPreorderSoon({ type, preorderStart: e.preorderStart }, todayStr()) && (
          <PromoLine className="mt-2" icon={<BellRing size={15} />} text={`${e.preorderStartTime} の受付開始に、すぐ通知`} badge="プレミアム" onClick={onPromo} />
        )}
      </div>
    </div>
  );
}
