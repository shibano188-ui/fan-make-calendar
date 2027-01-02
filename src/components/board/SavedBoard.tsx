import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, CalendarPlus, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { CalendarEvent, EventVisit } from '../../types';
import Sheet from '../ui/Sheet';
import OptImg from '../ui/OptImg';
import RollNumber from '../ui/RollNumber';
import NoImageArt from '../item/NoImageArt';
import { todayStr, deriveItemType } from '../../design/tokens';
import { daysBetween } from '../../lib/relativeDay';
import { haptic } from '../../lib/haptics';

import { getOffers, offerUrl, priceSpan, resolveBuy } from '../../lib/affiliate';
import { logBuyClick } from '../../lib/dataLogs';
import { openExternal } from '../../lib/openExternal';
import { noteBuyTap } from '../../lib/review';
import { stripWorkName } from '../../lib/stripWorkName';
import { buildWorkColorMap, eventStyleOf, eventColorFrom } from '../../lib/workColors';
import { usePremium } from '../../lib/premium';
import { MARKS, buildDays, splitDay, momentTime, isDue, longEvents, undatedMoments, splitTentative, monthMoney, type Mark, type Moment, type MoneyItem, type MoneyMark, type MoneySum } from './boardModel';
import WorkIconSheet, { type BoardWork } from './WorkIconSheet';
import { useWorkIcons, WorkDot } from './WorkDot';
import VisitSheet from './VisitSheet';
import CalendarSwipeRow from '../item/CalendarSwipeRow';
import { useEventNotify } from '../item/NotifyBell';
import { useTentative, setTentative } from '../../lib/tentative';
import { useToast } from '../ui/Toast';
import { useCalDotImages } from '../../lib/calDotImages';
import { useBeta } from '../../lib/beta';
import { useMyRecords, type MyRecord } from '../../lib/records';
import { RecordStack, RecordMonthSheet } from '../record/RecordCell';
import { displayImageUrls } from '../../lib/image';
import { pendingArrivals, clearArrivals } from '../../lib/calArrivals';
import { prefersReducedMotion } from '../../lib/fluid';
import { logMoment } from '../../lib/screenLog';

// カレンダーの「ボード」表示（2026-11-06 柴野と試作 → 表示の切り替えに「ボード」として足した）。
// 上に月のカレンダー（下へスクロールすると上部バーの下へ滑り込み、今見ている週の帯だけが残る）、下に「あと○日」で並べた日ごとの予定。
// 作品は点で見せ、作品の画像を選んでいればドット絵の点にする。試作: claude.ai の「推し予定ボード」

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const parse = (s: string) => new Date(s + 'T00:00:00');
const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return todayStr(d); };
const addMonths = (s: string, n: number) => { const d = parse(s); d.setDate(1); d.setMonth(d.getMonth() + n); return todayStr(d); };
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const mdy = (s: string, today: string) => (s.slice(0, 4) === today.slice(0, 4) ? md(s) : `${s.slice(0, 4)}/${md(s)}`);
const dowOf = (s: string) => parse(s).getDay();
const startOfWeek = (s: string) => addDays(s, -dowOf(s));
const dayColor = (dow: number) => (dow === 0 ? 'var(--cal-sunday-color)' : dow === 6 ? 'var(--cal-saturday-color)' : undefined);

type Props = {
  events: CalendarEvent[];
  /** 表示中の月（月表示と共有。上の「今日」ボタン・見出しのため親が持つ） */
  anchor: string;
  setAnchor: (s: string) => void;
  /** 作品ごとに選んだ画像（workImages.ts） */
  workImages: Record<string, string>;
  /** 上部バーの高さ。カレンダーをその下に貼り付ける */
  stickyTop: number;
  onOpen: (e: CalendarEvent, query?: string) => void;
  /** 左へスワイプしたとき（いいねを外す＝カレンダーから外す。元に戻すは親がトーストで出す） */
  onRemove: (e: CalendarEvent) => void;
  /** 行く日を選ぶシートで使う。ログイン前は出さない */
  userId?: string;
  /** 行く日を選び直したとき（親の予定の一覧に映す） */
  onVisits: (e: CalendarEvent, visits: EventVisit[]) => void;
  /** 見出しの「今日」を押した回数（押したら一番上へ戻る） */
  todayTick?: number;
  /** 自分用の予定を足す（カレンダーが開いているときだけ、カレンダーの右下にボタンを出す） */
  onAddPersonal?: () => void;
  /** 増えたらアイコンのシートを開く（上のバーの「その他」から） */
  iconsTick?: number;
  /** スクロールで自動でたたむか（案内の間は止める。案内が行を真ん中へ送ったときにたたまれて、ずれないように） */
  autoFold?: boolean;
  /** 増えたらカレンダーをたたむ（案内が♡した予定を見せるとき） */
  foldTick?: number;
  /** たたんだまま開かないようにする（案内が♡した予定の行を見せている間。ボードを広く使う） */
  lockFold?: boolean;
  /** 案内で見せている予定。日付未定なら、日付未定の欄を開いてその予定を払える行で出す */
  tourId?: string | null;
  /** 詳細から戻ってきたとき（POP）。見ていた位置・カレンダーのたたみ具合を戻す */
  restore?: boolean;
  /** 週の帯にたたんだ形で始める（起動して最初に出たとき）。出す予定が無ければ月のまま */
  startFolded?: boolean;
  /** 検索・絞り込み・作品の並びで予定を減らしているか（今日に隠れた予定があるかもしれないので「予定なし」を出さない） */
  narrowed?: boolean;
  /** 「これから7日」の下に置くもの（おまかせ登録のはじめかた） */
  nudge?: React.ReactNode;
};

type SheetState = { kind: 'day'; day: string } | { kind: 'undated' } | { kind: 'icons' } | { kind: 'visit'; id: string } | { kind: 'money'; ym: string } | null;

export default function SavedBoard({ events, anchor, setAnchor, workImages, stickyTop, onOpen, onRemove, userId, onVisits, todayTick = 0, onAddPersonal, iconsTick = 0, autoFold = true, foldTick = 0, lockFold = false, tourId = null, restore = false, startFolded = false, narrowed = false, nudge }: Props) {
  const today = todayStr();
  const toast = useToast();
  const navigate = useNavigate();
  // beta の人だけ（2026-11-19）: 過ぎた日で記録がある日は、マスがその日の1枚になる。押すとその月の記録をめくれる
  const beta = useBeta(userId);
  const records = useMyRecords(userId, beta);
  const recByDay = useMemo(() => {
    const m = new Map<string, MyRecord[]>();
    for (const r of records) if (r.day <= today) (m.get(r.day) ?? m.set(r.day, []).get(r.day)!).push(r);
    return m;
  }, [records, today]);
  const [recDay, setRecDay] = useState<string | null>(null);
  // 詳細などから戻ったときの位置（画面が消える直前に覚える）。2026-11-08 柴野: 戻るとカレンダーが開いて一番上に戻っていた
  const back = useRef<ReturnPoint | null>(restore ? readReturn() : null).current;
  const [onlyMarks, setOnlyMarks] = useState<Set<Mark>>(() => new Set(back?.marks ?? []));
  const [evOpen, setEvOpen] = useState(back?.evOpen ?? false);

  // 日付未定（下旬・春頃・日付なし）と、そのうち自分で仮に置いたもの
  const tentative = useTentative();
  const undatedAll = useMemo(() => undatedMoments(events, today), [events, today]);
  const { placed, rest: unplaced } = useMemo(() => splitTentative(undatedAll, tentative, today), [undatedAll, tentative, today]);
  const allDays = useMemo(() => {
    const m = buildDays(events, tentative);
    for (const x of placed) { const l = m.get(x.day); if (l) l.push(x); else m.set(x.day, [x]); }
    return m;
  }, [events, placed, tentative]);
  // 開いていたシートも、戻ったら開いた形に（その日の予定がもう無ければ開かない）
  const [sheet, setSheet] = useState<SheetState>(() => (back?.sheet?.kind === 'day' && !allDays.get(back.sheet.day)?.length ? null : back?.sheet ?? null));
  useEffect(() => { if (iconsTick) setSheet({ kind: 'icons' }); }, [iconsTick]);
  const dayBody = useRef<HTMLDivElement>(null);
  const moneyBody = useRef<HTMLDivElement>(null);
  // シートの中で動くのは、中身のすぐ外の箱（ui/Sheet.tsx）
  const sheetBox = () => (sheet?.kind === 'money' ? moneyBody : dayBody).current?.parentElement;
  // 「これから7日」で選んだ種類だけにする（数は選ぶ前のまま出す）
  const days = useMemo(() => {
    if (!onlyMarks.size) return allDays;
    const m = new Map<string, Moment[]>();
    for (const [d, list] of allDays) { const l = list.filter((x) => !x.tentative && onlyMarks.has(x.mark)); if (l.length) m.set(d, l); }
    return m;
  }, [allDays, onlyMarks]);
  // 種類で絞っている間は、上の数（これから7日）と同じ範囲だけを並べる
  const future = useMemo(() => [...days.keys()].filter((d) => d > today && (!onlyMarks.size || daysBetween(today, d) <= 6)).sort(), [days, today, onlyMarks]);
  const ganttList = useMemo(() => (onlyMarks.size && !onlyMarks.has('イ') && !onlyMarks.has('行') ? [] : longEvents(events, today)), [events, today, onlyMarks]);
  const undated = onlyMarks.size ? [] : unplaced;

  // 作品の色と、点に使う画像（ドット絵）
  const works: BoardWork[] = useMemo(() => {
    const m = new Map<string, BoardWork>();
    for (const e of events) if (e.workId && !m.has(e.workId)) m.set(e.workId, { id: e.workId, name: e.workName || '作品' });
    return [...m.values()];
  }, [events]);
  // 作品の色。アイコンの設定で色を変えたら取り直す
  const [colorTick, setColorTick] = useState(0);
  useEffect(() => {
    const on = () => setColorTick((n) => n + 1);
    window.addEventListener('fan-work-colors', on);
    return () => window.removeEventListener('fan-work-colors', on);
  }, []);
  const colors = useMemo(() => buildWorkColorMap(works), [works, colorTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // カレンダーの点の画像（作品のアイコンと同じ／点だけ別の写真／色の点）
  const dotImages = useCalDotImages(workImages);
  const icons = useWorkIcons(dotImages.images);
  // 予定の色とアイコン（プレミアム・2026-12-05）。選んだ予定は、作品の点の代わりにその色とアイコンの丸を出す
  // （前は古いカレンダーの画面でしか出ていなかった）
  const premium = usePremium();
  const styleOf = (id?: string) => (premium && id ? eventStyleOf(colors, id) : null);
  const styled = (id: string) => !!styleOf(id);
  const dot: DotFn = (workId, size, eventId) => {
    const st = styleOf(eventId);
    if (st) return <StyleDot color={st.color ?? (workId ? colors.get(workId) : undefined)} mark={st.mark} size={size} />;
    return <WorkDot workId={workId} size={size} color={workId ? colors.get(workId) : undefined} icons={icons} />;
  };

  // ─ カレンダー（下へスクロールすると、すぐ今見ている週の帯だけにたたむ） ─
  // 2026-11-07 柴野と4回目。決めごと:
  //   ・下へスクロールしたら、すぐ自動でたたむ（今見ている週の帯だけ残す）
  //   ・上へ戻っただけでは開かない。開くのは、帯のつまみを押す・帯を下へ引く・一番上でさらに下へ引く
  //   ・日付を押すと、たたんでその日の予定まで飛ぶ。「これから7日」を押してもたたむ
  // 作り: たたんでもページの高さは変えない（前は高さを縮めていて、一覧が指の下で跳ぶ・飛び先がずれる、が起きた）。
  //   カレンダーと下の一覧を、月の部分の高さだけ transform で上へずらして見せる。スクロール位置も高さも変わらないので、
  //   指のスクロールとぶつからない
  const BAR = 76; // たたんだときに残る帯（週の7日＋つまみ）の高さ
  const monthRef = useRef<HTMLDivElement>(null);
  const [monthH, setMonthH] = useState(0);
  const [folded, setFolded] = useState(() => back?.folded
    ?? (startFolded && (future.length > 0 || !!days.get(today)?.length || ganttList.length > 0 || undated.length > 0)));
  const foldedRef = useRef(folded);
  foldedRef.current = folded;
  const autoFoldRef = useRef(autoFold);
  autoFoldRef.current = autoFold;
  useEffect(() => { if (foldTick) setFolded(true); }, [foldTick]);
  // 開く操作（つまみ・下へ引く・一番上で引く）は、固定している間は効かない
  const lockRef = useRef(lockFold);
  lockRef.current = lockFold;
  // 日付未定の予定を運んでいる間（下の「仮置き」）。その間はカレンダーを開かない
  const draggingRef = useRef(false);
  const open = () => { if (!lockRef.current && !draggingRef.current) setFolded(false); };
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState(today);
  const activeRef = useRef(today);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  // 帯で前後の週を見ているときのずれ（スクロールで今見ている日が変わると0に戻る）
  const [weekShift, setWeekShift] = useState(0);
  // 月の高さ。前は描くたびに offsetHeight を読んでいて、カレンダーを描くたびにレイアウトをやり直させていた（12/19 軽量化）。
  // 高さが変わったときだけ ResizeObserver で知らされる形にした
  useLayoutEffect(() => {
    const el = monthRef.current;
    if (!el) return;
    setMonthH(el.offsetHeight);
    const ro = new ResizeObserver(() => setMonthH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ─ 一番下の余白。最後の日の行が、たたんだカレンダーの帯のすぐ下まで上がれるぶんだけ足す ─
  // 2026-11-08 柴野「やたら下までスクロールできてしまう」: 前は 100dvh から決め打ちで引いていて、
  // たたんだときに一覧を月の高さだけ上へずらす（ページの高さは変えない）ぶんを数えていなかった。
  // 一番下まで行くと最後の日も帯の裏へ隠れ、画面が空になっていた
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const [padH, setPadH] = useState(0);
  const measurePad = () => {
    const pad = padRef.current;
    if (!pad) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-board-day]');
    const last = rows?.[rows.length - 1];
    const top = docTop(pad);
    const lastH = last ? top - docTop(last) : 0; // 最後の日の行の頭から余白まで
    // 余白より下（ボードの下の余白と、ナビのぶんの main の下の余白）。画面より短いページは min-height で伸びるので、
    // ページの高さからは測らない
    const root = rootRef.current!;
    const main = root.closest('main');
    const below = docTop(root) + root.offsetHeight - (top + pad.offsetHeight) + (main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0);
    const h = Math.max(0, Math.round(window.innerHeight - monthRef.current!.offsetHeight - stickyTop - BAR - 6 - lastH - below));
    setPadH((p) => (Math.abs(p - h) > 1 ? h : p));
  };
  // 月の高さ・上の帯の位置が変わったときだけ。一覧の行の増減は下の ResizeObserver が拾う
  useLayoutEffect(measurePad, [monthH, stickyTop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const ro = new ResizeObserver(() => measurePad());
    if (listRef.current) ro.observe(listRef.current);
    window.addEventListener('resize', measurePad);
    return () => { ro.disconnect(); window.removeEventListener('resize', measurePad); };
  }, [stickyTop]); // eslint-disable-line react-hooks/exhaustive-deps

  // 詳細から戻ったら、見ていた位置へ。下の余白が測り終わるまでは届かないことがあるので、届くまで数回やり直す
  const restoringRef = useRef(!!back);
  useLayoutEffect(() => {
    if (!back) return;
    let n = 0, raf = 0;
    const go = () => {
      window.scrollTo(0, back.y);
      if (Math.abs(window.scrollY - back.y) > 2 && ++n < 40) raf = requestAnimationFrame(go);
      else restoringRef.current = false;
    };
    go();
    return () => cancelAnimationFrame(raf);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!back?.sheet) return;
    if (back.sheet.kind === 'money' && back.sheet.ym !== anchor.slice(0, 7)) setAnchor(`${back.sheet.ym}-01`);
    const box = sheetBox();
    if (box) box.scrollTop = back.sheetY;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let last = window.scrollY, raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const y = window.scrollY;
        if (y > last + 2 && y > 0 && !foldedRef.current && autoFoldRef.current && !restoringRef.current) setFolded(true);
        last = y;
        setScrolled(y > 0);
        // 今見ている日（帯の下端より上に来た最後の日）
        const line = stickyTop + BAR + 12;
        let cur = today;
        document.querySelectorAll<HTMLElement>('[data-board-day]').forEach((el) => { if (el.getBoundingClientRect().top <= line) cur = el.dataset.boardDay!; });
        if (cur !== activeRef.current) {
          activeRef.current = cur;
          setActive(cur);
          setWeekShift(0);
          if (cur.slice(0, 7) !== anchorRef.current.slice(0, 7)) setAnchor(cur);
        }
      });
    };
    // 一番上まで戻ったうえで、さらに上へ（指を下へ）50px 引いたら開く。スクロールで戻ってきただけでは開かない。
    // （80px は反応しづらかった・柴野 2026-11-07）
    // 指を置いたときに一番上でなくても、指を動かしている途中で一番上に着いたら、そこから数える
    let pullY: number | null = null;
    const PULL = 50;
    const onTouchStart = () => { pullY = null; };
    const onTouchMove = (e: TouchEvent) => {
      // 日付未定の予定を運んでいる間は開かない（上の端まで運んで自動でスクロールしたとき、指を戻すと開いてしまっていた）
      if (!foldedRef.current || draggingRef.current) return;
      const y0 = e.touches[0].clientY;
      if (window.scrollY > 0) { pullY = null; return; }
      if (pullY === null || y0 < pullY) pullY = y0; // 一番上に着いた位置（上へ戻したら、そこから数え直す）
      if (y0 - pullY > PULL && !lockRef.current) { pullY = null; haptic.select(); setFolded(false); }
    };
    // パソコンのホイール: 一番上でさらに上へ回したら開く
    let wheelUp = 0, wheelTimer: ReturnType<typeof setTimeout> | null = null;
    const onWheel = (e: WheelEvent) => {
      if (!foldedRef.current || draggingRef.current || window.scrollY > 0 || e.deltaY >= 0) { wheelUp = 0; return; }
      wheelUp += -e.deltaY;
      if (wheelTimer) clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => { wheelUp = 0; }, 400);
      if (wheelUp > 200 && !lockRef.current) { wheelUp = 0; haptic.select(); setFolded(false); }
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(raf);
    };
  }, [stickyTop, today, setAnchor]);
  // Android の Chrome が、上の要素の変化に合わせてスクロール位置を勝手に補正しないようにする
  useEffect(() => {
    const els = [document.documentElement, document.body];
    const prev = els.map((el) => el.style.overflowAnchor);
    els.forEach((el) => { el.style.overflowAnchor = 'none'; });
    return () => els.forEach((el, i) => { el.style.overflowAnchor = prev[i]; });
  }, []);
  // 見出しの「今日」を押したら、カレンダーを開いて一番上（今日）へ戻る
  useEffect(() => {
    if (!todayTick) return;
    setFolded(false);
    setWeekShift(0);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [todayTick]);

  const fold = () => setFolded(true);
  // 戻ってきたときのために、画面が消える直前の位置とたたみ具合・絞り込みを覚えておく。
  // 出口（予定・検索の候補・上のバー・プレミアムの案内・ヒント）ごとに書くと抜けるので、ここの1か所だけで覚える。
  // useEffect の後片付けでは遅い（次の画面が出て、スクロールが変わった後になる）
  const rememberRef = useRef(() => {});
  rememberRef.current = () => {
    try { sessionStorage.setItem(RETURN_KEY, JSON.stringify({ y: window.scrollY, folded, evOpen, evFold: evFoldDay, marks: [...onlyMarks], sheet: sheet?.kind === 'icons' ? null : sheet, sheetY: sheetBox()?.scrollTop ?? 0 } satisfies ReturnPoint)); } catch { /* noop */ }
  };
  useLayoutEffect(() => {
    // 開いていたシートや絞り込みを戻すのは1回だけ。控えに残すと、閉じた後に画面が読み込み直された時（appUpdate など）にまた開く
    const kept = readReturn();
    if (kept) try { sessionStorage.setItem(RETURN_KEY, JSON.stringify({ y: kept.y, folded: kept.folded })); } catch { /* noop */ }
    return () => rememberRef.current();
  }, []);
  // たたんだときに、カレンダーと一覧を上へずらす量
  const shift = folded ? monthH : 0;
  // たたんだ形で始まるとき（詳細から戻ったとき）、ひらいた位置から滑って見えないよう、描き終わるまでは動かさない。
  // 1回だけ待つと、ずらすのと同じコマに入って滑ることがある
  const [glide, setGlide] = useState(false);
  useEffect(() => {
    let b = 0;
    const a = requestAnimationFrame(() => { b = requestAnimationFrame(() => setGlide(true)); });
    return () => { cancelAnimationFrame(a); cancelAnimationFrame(b); };
  }, []);
  const slide = { transform: shift ? `translateY(${-shift}px)` : 'none', transition: glide ? 'transform .28s cubic-bezier(0.32,0.72,0,1)' : 'none' };

  const monthStart = `${anchor.slice(0, 7)}-01`;
  const weeks = useMemo(() => {
    const first = parse(monthStart);
    const start = addDays(monthStart, -first.getDay());
    const dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil((first.getDay() + dim) / 7) }, (_, i) => addDays(start, i * 7));
  }, [monthStart]);
  const stripWeek = addDays(startOfWeek(active), weekShift * 7);

  // イベントがある日（始まる日・行く日）。カレンダーで紫の輪
  const eventDays = useMemo(() => {
    const s = new Set<string>();
    for (const [d, list] of allDays) if (list.some((m) => m.mark === 'イ' || m.mark === '行')) s.add(d);
    return s;
  }, [allDays]);

  const jump = (day: string) => {
    haptic.select();
    const row = document.querySelector<HTMLElement>(`[data-board-day="${day}"]`);
    if (!row || day < today) {
      if (days.get(day)?.length) setSheet({ kind: 'day', day });
      return;
    }
    activeRef.current = day;
    setActive(day);
    setWeekShift(0);
    // ページの高さは変わらない。今開いていれば、たたむと一覧が月の高さだけ上へずれるので、その分を引く
    const up = folded ? 0 : monthH;
    setFolded(true);
    window.scrollTo({ top: Math.max(0, window.scrollY + row.getBoundingClientRect().top - up - stickyTop - BAR - 6), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };

  // カレンダーの上で: 横に払うと前後の月（たたんでいるときは前後の週）、上下に引くと 開く・たたむ
  const touch = useRef<{ x: number; y: number } | null>(null);
  const calTouch = {
    onTouchStart: (e: React.TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; },
    onTouchEnd: (e: React.TouchEvent) => {
      if (!touch.current || drag) return;
      const dx = e.changedTouches[0].clientX - touch.current.x, dy = e.changedTouches[0].clientY - touch.current.y;
      touch.current = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        haptic.select();
        if (folded) setWeekShift((n) => n + (dx < 0 ? 1 : -1));
        else setAnchor(addMonths(anchor, dx < 0 ? 1 : -1));
        return;
      }
      if (Math.abs(dy) > 28 && Math.abs(dy) > Math.abs(dx)) { haptic.select(); if (dy < 0) setFolded(true); else open(); }
    },
  };

  // ─ 日付未定の予定を、長押しして好きな日へ運ぶ（仮置き） ─
  // 2026-11-07 柴野: 置けるのはボード（下の日ごとの行）だけ。カレンダーの日には置かない。
  //   運び始めたらカレンダーをたたみ、運んでいる間は開かない（カレンダーに反応して開いてしまい、運びにくかった）。
  //   最初に押した指だけを追う（2本目の指が触れても、運んでいる予定が飛んだり、そこで離したことになったりしない）
  const [drag, setDrag] = useState<{ m: Moment; x: number; y: number; pid: number } | null>(null);
  draggingRef.current = !!drag;
  // 置き先。on＝その日に、between＝2つの日のあいだ（真ん中の日にする）、after＝最後の日より後（1週間後にする）
  const [hot, setHot] = useState<DropTarget | null>(null);
  const hotRef = useRef<DropTarget | null>(null);
  const startDrag = (m: Moment, x: number, y: number, pid: number) => {
    if (draggingRef.current) return;
    draggingRef.current = true;
    haptic.select();
    setFolded(true);
    setDrag({ m, x, y, pid });
  };
  useEffect(() => {
    if (!drag) return;
    const pid = drag.pid;
    let px = drag.x, py = drag.y, raf = 0;
    // 運び始めにカレンダーをたたむと、指の下へ別の日の行が滑り込んでくる。指を動かすまでは置き先にしない
    // （長押ししただけで離したら、何もしない）
    let moved = false;
    const target = () => {
      const t = moved ? dropTargetAt(px, py, !!drag.m.tentative) : null;
      const prev = hotRef.current;
      if (t?.day !== prev?.day || t?.kind !== prev?.kind) { hotRef.current = t; setHot(t); if (t) haptic.select(); }
    };
    // 画面の上下の端に近づいたら、自動でスクロールする
    const loop = () => {
      // 上は帯の下から 70px、下はナビの上から。広めにして、上の日付未定の欄へも運びやすく
      const top = stickyTop + BAR + 70, bottom = window.innerHeight - 140;
      // 日付未定の欄の上にいるときは止める（戻す先が逃げないように）
      if (hotRef.current?.kind === 'back') { /* 止める */ }
      else if (py < top) window.scrollBy(0, -Math.min(14, (top - py) / 3));
      else if (py > bottom) window.scrollBy(0, Math.min(14, (py - bottom) / 3));
      target();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      px = e.clientX; py = e.clientY; setDrag((d) => (d ? { ...d, x: px, y: py } : d));
      if (!moved && Math.hypot(px - drag.x, py - drag.y) > 12) moved = true;
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      const t = hotRef.current, m = drag.m;
      hotRef.current = null; setHot(null); setDrag(null);
      if (!t) return;
      const before = tentative[m.e.id] ?? null;
      setTentative(m.e.id, t.kind === 'back' ? null : t.day);
      toast(t.kind === 'back' ? '日付未定に戻しました' : `${t.label}に仮置きしました`, 'success', { label: '元に戻す', onClick: () => setTentative(m.e.id, before) });
    };
    const cancel = (e: PointerEvent) => { if (e.pointerId !== pid) return; hotRef.current = null; setHot(null); setDrag(null); };
    // 運んでいる間は、指の動きでページがスクロールしないようにする
    const noScroll = (e: TouchEvent) => e.preventDefault();
    // 捕捉の段階で受ける（運んでいる間は、行のスワイプへ指の動きを渡さないので）
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('touchmove', noScroll, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('touchmove', noScroll);
    };
  }, [drag?.m.e.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [undatedOpenPref, setUndatedOpen] = useState(() => { try { return localStorage.getItem(UNDATED_OPEN_KEY) === '1'; } catch { return false; } });
  // 案内で見せている予定が日付未定なら、欄を開いてその予定を払える行で出す（ボードに行が無いため）
  const tourUndated = tourId ? undated.find((m) => m.e.id === tourId) : undefined;
  const undatedOpen = undatedOpenPref || !!tourUndated;
  const toggleUndated = () => {
    haptic.select();
    setUndatedOpen((v) => { try { localStorage.setItem(UNDATED_OPEN_KEY, v ? '0' : '1'); } catch { /* noop */ } return !v; });
  };

  // ─ これから7日（仮置きは数えない） ─
  const week7 = useMemo(() => {
    const c: Partial<Record<Mark, number>> = {};
    for (const [d, list] of allDays) if (d >= today && daysBetween(today, d) <= 6) for (const m of list) if (!m.tentative) c[m.mark] = (c[m.mark] ?? 0) + 1;
    return c;
  }, [allDays, today]);
  // 押したらカレンダーをたたむ（絞った一覧を広く見られるように）
  const toggleMark = (k: Mark) => { haptic.select(); fold(); setOnlyMarks((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; }); };

  // 案内で見せている予定が、ボードのどこにも出ていないとき（終わった・日付の無いものなど）は、今日の行に出す。
  // イベントの欄に入っていれば、欄を開いておく（ふだんは3件までしか見せないため）
  const tourShown = useMemo(() => {
    if (!tourId) return true;
    for (const [d, list] of days) if (d >= today && list.some((m) => m.e.id === tourId)) return true;
    return ganttList.some((e) => e.id === tourId) || undated.some((m) => m.e.id === tourId);
  }, [tourId, days, today, ganttList, undated]);
  useEffect(() => { if (tourId && ganttList.slice(3).some((e) => e.id === tourId)) setEvOpen(true); }, [tourId, ganttList]);
  const tourExtra = !tourShown ? events.find((e) => e.id === tourId) : undefined;
  const todayList = [
    ...(days.get(today) ?? []),
    ...(tourExtra ? [{ day: today, mark: (deriveIsGoods(tourExtra) ? '発' : 'イ') as Mark, e: tourExtra }] : []),
  ];
  // 見ている月に要るお金の目安（♡ した予定の値段を足したもの）。月を切り替えると数字が変わる
  const money = useMemo(() => monthMoney(events, anchor.slice(0, 7), today), [events, anchor, today]);
  const hasMoney = !!money;
  // 出た数と押された数を比べられるように、出たことも残す（開いている間に1回だけ）
  useEffect(() => { if (hasMoney && !moneyShown) { moneyShown = true; logMoment('/money/show'); } }, [hasMoney]);
  const moneyMonth = Number(anchor.slice(5, 7));
  // 内訳は押した時の月のまま（戻った時に、後ろのカレンダーの月がスクロールに合わせて変わっても入れ替わらない）
  const sheetYm = sheet?.kind === 'money' ? sheet.ym : anchor.slice(0, 7);
  const sheetMoney = useMemo(() => (sheetYm === anchor.slice(0, 7) ? money : monthMoney(events, sheetYm, today)), [money, sheetYm, events, anchor, today]);
  const sheetList = sheet?.kind === 'day' ? days.get(sheet.day) ?? allDays.get(sheet.day) ?? [] : [];
  const goingEvents = ganttList.filter((e) => (e.visits ?? []).some((v) => v.end >= today));
  // たたんでいるときに出すイベント。行く日を選んだものがあればそれ、無ければ近い順に3件（何があるかは見えるように）
  const evPreview = goingEvents.length ? goingEvents : ganttList.slice(0, 3);
  const evRest = ganttList.length - evPreview.length;
  // イベントの欄を見出しだけにたたむ（2026-11-08 柴野: 行く日を全部選ぶと全部出て、イベントが多い人は長くなる）。
  // たたんだかは覚えておく。案内でイベントを見せている間は開く
  const [evFoldPref, setEvFold] = useState(() => { try { return localStorage.getItem(EVENTS_FOLD_KEY) === '1'; } catch { return false; } });
  // 今日に締切か受付開始がある日は、開くたびにたたんで始める（箱の高さのぶん、今日の締切が1画面目から外れていた。2027-01）。
  // この日に開け閉めした形は端末に覚えない（締切の無い日の形を変えない）。最後の締切を外しても、箱が急に開かないよう下げない
  const dueDay = useRef(false);
  if (allDays.get(today)?.some((m) => m.mark === '〆' || m.mark === '受')) dueDay.current = true;
  const [evFoldDay, setEvFoldDay] = useState<boolean | null>(back?.evFold ?? null);
  const evFolded = (dueDay.current ? evFoldDay ?? true : evFoldPref) && !(tourId && ganttList.some((e) => e.id === tourId));
  const toggleEvents = () => {
    haptic.select();
    const next = !evFolded;
    setEvOpen(false);
    if (dueDay.current) { setEvFoldDay(next); return; }
    setEvFold(next);
    try { localStorage.setItem(EVENTS_FOLD_KEY, next ? '1' : '0'); } catch { /* noop */ }
  };
  // イベントの行を押したら、行く日を選ぶシート（ログイン前は詳細へ）。
  // 行く日はプレミアム（2026-12-05）。いつもの流れの中では案内を出さない（柴野「ずっと見えているのに押すと誘導は鬱陶しい」）。
  // 無料の人は詳細が開くだけ。行く日を選んだことがある人は、外せるようにシートを開く
  const canVisit = premium;
  const pickVisit = (e: CalendarEvent) => {
    if (!userId || (!canVisit && !(e.visits ?? []).length)) { onOpen(e); return; }
    setSheet({ kind: 'visit', id: e.id });
  };
  // 「お店を見る」。お店が1つ（詳細の「購入リンク」と同じ数え方）ならそのまま開く。選ぶ物がある時だけ詳細の一覧へ
  const openShop = (e: CalendarEvent) => {
    haptic.select(); logMoment('/board/shop');
    const offers = getOffers(e);
    const url = offers.length === 1 ? offerUrl(offers[0]) : '';
    if (!/^https?:/i.test(url)) { onOpen(e, '?tab=links'); return; }
    noteBuyTap(e);
    logBuyClick(e.id, offers[0], 'saved', userId);
    void openExternal(url);
  };
  const visitEvent = sheet?.kind === 'visit' ? events.find((e) => e.id === sheet.id) : undefined;
  const deadlineDays = useMemo(() => {
    const s = new Set<string>();
    for (const [d, list] of allDays) if (list.some(isDue)) s.add(d);
    return s;
  }, [allDays]);

  // ♡ した予定がカレンダーに着く（2026-12-17 柴野「使いたくなる仕掛け」）: ♡ してからここを開くと、その予定の日の点が
  // 上からぽとんと落ちる。見えている月（たたんでいるときは見えている週）にある分だけ1回。見えていない分は、その月を開いたときに。
  // 月は勝手に動かさない。日が多いときは少しずつずらして、全部で1秒以内に終える
  const [arrive, setArrive] = useState<Map<string, { delay: number; ids: Set<string> }>>(() => new Map());
  const arriveTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    try {
      const ids = new Set(pendingArrivals());
      if (!ids.size) return;
      const visible = (d: string) => (folded ? d >= stripWeek && d <= addDays(stripWeek, 6) : d.slice(0, 7) === anchor.slice(0, 7));
      const hit = new Map<string, Set<string>>();
      const shown = new Set<string>();
      for (const [d, list] of days) {
        if (!visible(d)) continue;
        for (const m of list) {
          if (m.mark === '行' || !ids.has(m.e.id)) continue;
          (hit.get(d) ?? hit.set(d, new Set()).get(d)!).add(m.e.id);
          shown.add(m.e.id);
        }
      }
      if (!hit.size) return;
      clearArrivals([...shown]);
      if (prefersReducedMotion()) return;
      const order = [...hit.keys()].sort();
      const step = Math.min(110, 420 / order.length);
      // 画面が切り替わった直後は目が追いつかないので、ひと呼吸おいてから
      setArrive(new Map(order.map((d, i) => [d, { delay: 420 + i * step, ids: hit.get(d)! }])));
      clearTimeout(arriveTimer.current);
      arriveTimer.current = setTimeout(() => setArrive(new Map()), 1500);
    } catch { /* 落ちないだけ。カレンダーはそのまま */ }
  }, [days, anchor, folded, stripWeek]);

  const cell = (d: string, i: number, outside: boolean, compact?: boolean) => (
    <DayCell key={d} d={d} dow={i} today={today} list={days.get(d) ?? []} active={d === active} event={eventDays.has(d)}
      outside={outside} compact={compact} dot={dot} styled={styled} onPick={jump} arrive={arrive.get(d)}
      recs={outside ? undefined : recByDay.get(d)} onRecords={(x) => { haptic.select(); setRecDay(x); }} />
  );
  const handle = (label: string, onClick: () => void) => (
    <button type="button" aria-label={label} className="w-full h-4 flex items-center justify-center flex-shrink-0" onClick={() => { haptic.select(); onClick(); }}>
      <span className="w-9 h-1 rounded-full" style={{ backgroundColor: 'var(--fill-secondary)' }} />
    </button>
  );

  // ── 日付未定（ふだんは1行。開くと画像が並び、長押しで好きな日へ運んで仮に置ける） ──
  const undatedBox = (undated.length > 0 || (!onlyMarks.size && placed.length > 0)) && (
    // 仮置きした予定をここへ運ぶと、仮置きをやめて日付未定に戻る
    <section data-undated-drop className="mt-3 rounded-[16px] overflow-hidden transition-colors"
      style={{ backgroundColor: hot?.kind === 'back' ? 'color-mix(in srgb, var(--accent-color) 22%, var(--bg-primary))' : undefined, boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
      <button className="pressable w-full flex items-center gap-2 px-3 py-2 text-left" aria-expanded={undatedOpen} onClick={toggleUndated}>
        <span className="text-[13px] font-bold whitespace-nowrap">日付未定</span>
        <span className="text-[13px] text-label-secondary tabular-nums">{undated.length}件</span>
        {!undatedOpen && (
          <span className="flex ml-1 min-w-0 overflow-hidden">
            {undated.slice(0, 6).map((m, k) => <span key={m.e.id} className="rounded-[8px] overflow-hidden flex-shrink-0" style={{ marginLeft: k ? -6 : 0, boxShadow: '0 0 0 1.5px var(--bg-primary)' }}><Pic e={m.e} size={26} /></span>)}
          </span>
        )}
        <ChevronDown size={16} className="ml-auto flex-shrink-0 text-label-secondary" style={{ transform: undatedOpen ? 'rotate(180deg)' : undefined, transition: 'transform .25s' }} />
      </button>
      {undatedOpen && (
        <>
          {tourUndated && <div style={{ borderTop: '0.5px solid var(--separator)', borderBottom: '0.5px solid var(--separator)' }}><ItemRow m={tourUndated} hideMark today={today} dot={dot} onOpen={onOpen} onShop={openShop} onRemove={onRemove} /></div>}
          <p className="px-3 pt-1 text-[11px] text-label-secondary">長押しして、好きな場所へ仮置きできます</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar px-3 pt-2 pb-2">
            {undated.map((m) => (
              <LongPress key={m.e.id} onLong={(x, y, pid) => startDrag(m, x, y, pid)} onTap={() => onOpen(m.e)}
                className="flex-shrink-0 w-[64px] text-left" style={{ opacity: drag?.m.e.id === m.e.id ? 0.3 : 1 }} label={m.e.title}>
                <span className="relative block"><Pic e={m.e} size={64} /><span className="absolute right-[2px] bottom-[2px]">{dot(m.e.workId, 13, m.e.id)}</span></span>
                <span className="block mt-1 text-[11px] font-bold leading-tight truncate">{m.label?.replace(/^(発売|開催) /, '')}</span>
              </LongPress>
            ))}
          </div>
          <FootButton onClick={() => setSheet({ kind: 'undated' })}>すべて見る</FootButton>
        </>
      )}
    </section>
  );

  return (
    <PicColor.Provider value={colors}>
    <div ref={rootRef} className="pb-6">
      {recDay && <RecordMonthSheet day={recDay} recs={records} onClose={() => setRecDay(null)} onOpenEvent={(id) => { setRecDay(null); const e = events.find((x) => x.id === id) ?? records.find((r) => r.eventId === id)?.event; if (e) onOpen(e); }} />}
      {/* ── 月のカレンダー。高さは変えず、上部バーの下へ滑り込んで「週の帯」だけを残す ── */}
      <div {...calTouch} data-tour="calendar" className="sticky z-10"
        // 地の色は、見えている部分（開いているときは月、たたんだら帯）にだけ塗る。たたんで上へずらした月が、
        // 上の案内などを地の色で隠さないように。スクロール中は、上部バーのぼかしの下から一覧が透けないよう上へ伸ばす
        style={{ ...slide, top: stickyTop }}>
        <div ref={monthRef} className="-mx-4 px-4"
          style={{
            opacity: folded ? 0 : 1, pointerEvents: folded ? 'none' : 'auto', transition: 'opacity .2s ease',
            backgroundColor: 'var(--bg-primary)', boxShadow: scrolled && !folded ? '0 -24px 0 var(--bg-primary)' : undefined,
          }}>
          <div className="grid grid-cols-7 pt-1">
            {WEEKDAYS.map((w, i) => (
              <div key={w} className="text-center text-[11px] font-bold pb-1" style={{ color: dayColor(i) ?? 'var(--label-secondary)' }}>{w}</div>
            ))}
          </div>
          {weeks.map((w) => (
            <div key={w} className="grid grid-cols-7">{Array.from({ length: 7 }, (_, i) => cell(addDays(w, i), i, addDays(w, i).slice(0, 7) !== anchor.slice(0, 7)))}</div>
          ))}
        </div>
        {/* 下の段（高さ一定）: 開いているときは凡例、たたんだら今見ている週 */}
        <div className="relative -mx-4 px-4"
          style={{ height: BAR, backgroundColor: 'var(--bg-primary)', borderBottom: '0.5px solid var(--separator)', boxShadow: scrolled && folded ? '0 -24px 0 var(--bg-primary)' : undefined }}>
          <div className="absolute inset-y-0 inset-x-4 flex flex-col justify-end" style={{ opacity: folded ? 0 : 1, pointerEvents: folded ? 'none' : 'auto', transition: 'opacity .2s ease' }}>
            <div className="flex-1 flex items-center gap-x-3 gap-y-1 flex-wrap content-center text-[11px] text-label-secondary">
              <span className="flex items-center gap-1"><b style={{ color: MARKS['〆'].color }}>〆</b>締切</span>
              <span className="flex items-center gap-1"><i className="w-[10px] h-[10px] rounded-full" style={{ boxShadow: `inset 0 0 0 1.5px ${MARKS['イ'].color}` }} />イベント</span>
              {/* 自分用の予定を足す。2026-11-07 デザインの一新: 右下に浮かせず、凡例の行の右端に置く */}
              {onAddPersonal && (
                <button aria-label="自分の予定を追加" data-tour="personal"
                  className="pressable tap-h44 ml-auto flex items-center gap-1 h-7 pl-2 pr-2.5 rounded-full text-[13px] font-bold"
                  style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}
                  onClick={() => { haptic.select(); onAddPersonal(); }}>
                  <CalendarPlus size={14} aria-hidden />自分の予定
                </button>
              )}
            </div>
            {handle('カレンダーをたたむ', fold)}
          </div>
          <div className="absolute inset-y-0 inset-x-4 flex flex-col" style={{ opacity: folded ? 1 : 0, pointerEvents: folded ? 'auto' : 'none', transition: 'opacity .2s ease' }} aria-hidden={!folded}>
            <div className="grid grid-cols-7 pt-0.5">{Array.from({ length: 7 }, (_, i) => cell(addDays(stripWeek, i), i, false, true))}</div>
            {handle('カレンダーを開く', open)}
          </div>
        </div>
      </div>

      {/* カレンダーより下は、たたんだときにカレンダーと一緒に上へずらす */}
      <div ref={listRef} style={slide}>
      {/* ── これから7日 ── */}
      {/* 2026-11-07 デザインの一新: 箱をやめ、色の付いた大きな数字だけを並べる。押すとその種類だけに絞る */}
      {/* 右端は、見ている月に要るお金の目安（2026-12-16）。欄を増やすとボードが窮屈になるので、見出しの行の空きに置く。
          値段のある予定が無い月は出さない。押すと内訳 */}
      <div className="flex items-baseline gap-1.5 pt-4 pb-1 text-[13px] font-extrabold whitespace-nowrap">
        {/* 幅が足りないときは、日付が途中で切れないように丸ごと隠す（折り返した2行目を見せない） */}
        <span className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 h-5 leading-5 overflow-hidden">
          <span>これから7日</span><span className="num text-[13px] font-bold text-label-secondary">{md(today)}–{md(addDays(today, 6))}</span>
        </span>
        {money && (
          <button data-month-money className="pressable tap-44 ml-auto flex items-baseline gap-1 flex-shrink-0 text-[13px] font-bold text-label-secondary"
            onClick={() => { haptic.select(); logMoment('/money/open'); setSheet({ kind: 'money', ym: anchor.slice(0, 7) }); }}>
            {moneyMonth}月の目安<b className="num text-[15px] font-extrabold text-label-primary tabular-nums">{yenOf(money.total)}</b>
            <ChevronRight size={14} aria-hidden className="self-center -ml-0.5 text-label-tertiary" />
          </button>
        )}
      </div>
      <div className={`grid ${canVisit ? 'grid-cols-4' : 'grid-cols-3'} -mx-1`}>
        {((canVisit ? ['〆', '発', '受', '行'] : ['〆', '発', '受']) as Mark[]).map((k) => {
          const on = onlyMarks.has(k);
          const n = week7[k] ?? 0;
          return (
            <button key={k} onClick={() => toggleMark(k)} aria-pressed={on}
              className="pressable mx-1 rounded-[16px] pt-1.5 pb-2 flex flex-col items-start pl-2.5 transition-opacity"
              style={{ backgroundColor: on ? 'var(--fill-tertiary)' : undefined, opacity: onlyMarks.size && !on ? 0.4 : 1 }}>
              <b className="num text-[34px] font-extrabold leading-none" style={{ color: n ? (k === '行' ? 'var(--cal-visit-num)' : MARKS[k].color) : 'var(--label-tertiary)' }}><RollNumber value={n} rollKey={`week7:${k}`} from="up" /></b>
              <span className="mt-1 text-[11px] font-bold text-label-secondary">{MARKS[k].long}</span>
            </button>
          );
        })}
      </div>

      {tourUndated && undatedBox}

      {/* ── 今日 ── */}
      <DayRow day={today} today={today} hot={hot?.kind === 'on' && hot.day === today}>
        {ganttList.length > 0 && (
          <section className="rounded-[16px] overflow-hidden" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
            <button className={`pressable w-full flex items-center gap-2 px-3 text-left ${evFolded ? 'py-2' : 'pt-2.5 pb-1.5'}`} aria-expanded={!evFolded}
              onClick={toggleEvents}>
              <span className="text-[13px] font-bold whitespace-nowrap">イベント</span>
              <span className="text-[11px] text-label-secondary whitespace-nowrap">{ganttList.length}件{canVisit && `・行く日 ${goingEvents.reduce((n, e) => n + (e.visits ?? []).filter((v) => v.end >= today).length, 0)}日`}</span>
              {evFolded && (
                <span className="flex ml-1 min-w-0 overflow-hidden">
                  {ganttList.slice(0, 6).map((e, k) => <span key={e.id} className="rounded-[8px] overflow-hidden flex-shrink-0" style={{ marginLeft: k ? -6 : 0, boxShadow: '0 0 0 1.5px var(--bg-primary)' }}><Pic e={e} size={26} /></span>)}
                </span>
              )}
              <ChevronDown size={16} className="ml-auto flex-shrink-0 text-label-secondary" style={{ transform: evFolded ? undefined : 'rotate(180deg)', transition: 'transform .25s' }} />
            </button>
            {evFolded ? null : evOpen ? (
              <>
                <Gantt list={ganttList} today={today} colors={colors} dot={dot} canVisit={canVisit} onDetail={onOpen} onVisit={pickVisit} onRemove={onRemove} />
              </>
            ) : (
              <>
                <Gantt list={evPreview} today={today} colors={colors} dot={dot} canVisit={canVisit} onDetail={onOpen} onVisit={pickVisit} onRemove={onRemove} />
                {evRest > 0 && (
                  <FootButton onClick={() => setEvOpen(true)}>{goingEvents.length ? `ほかのイベント ${evRest}件を見る` : `イベント ${ganttList.length}件をすべて見る`}</FootButton>
                )}
              </>
            )}
          </section>
        )}
        {todayList.length > 0 && <Group list={todayList} pin={tourId} today={today} dot={dot} onOpen={onOpen} onShop={openShop} onRemove={onRemove} onDrag={startDrag} onAll={() => setSheet({ kind: 'day', day: today })} />}
        {/* 空白だと読み込めていないように見える。縦は点、左はイベントの箱の字にそろえる */}
        {!ganttList.length && !todayList.length && !onlyMarks.size && !narrowed && (future.length > 0 || undated.length > 0) && (
          <span className="pt-4 pl-3 text-[13px] leading-5 text-label-secondary">予定なし</span>
        )}
      </DayRow>

      {/* ── これからの日 ── */}
      {future.map((d, i) => (
        <DayRow key={d} day={d} today={today} hot={hot?.kind === 'on' && hot.day === d} last={i === future.length - 1} due={days.get(d)!.some(isDue)}
          guess={days.get(d)!.every((m) => m.tentative)}>
          <Group list={days.get(d)!} pin={tourId} today={today} dot={dot} onOpen={onOpen} onShop={openShop} onRemove={onRemove} onDrag={startDrag} onAll={() => setSheet({ kind: 'day', day: d })} />
        </DayRow>
      ))}

      {!future.length && !todayList.length && !ganttList.length && !undated.length && (
        <div className="text-center py-14">
          {onlyMarks.size ? <p className="text-label-secondary text-[13px]">この種類の予定はありません</p> : (
            <>
              <p className="text-[17px] font-extrabold">まだ予定がありません</p>
              <p className="mt-1.5 text-[13px] text-label-secondary">♡した予定がここに並びます</p>
              {/* 何も無いカレンダーで行き止まりにしない（2026-12-17）。♡ を押せる所へ、ここから1回で行ける */}
              <button onClick={() => { haptic.select(); navigate('/explore'); }}
                className="pressable mt-4 inline-flex items-center gap-1.5 h-10 pl-3.5 pr-4 rounded-full text-[15px] font-bold"
                style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                <Search size={16} strokeWidth={2.6} aria-hidden />予定を探す
              </button>
            </>
          )}
        </div>
      )}
      {/* 2026-12-17 柴野: 予定の行がすぐ見えるように、日付未定とおまかせ登録のはじめかたは、並びの下へ移した
          （最初の案内で見せている予定が日付未定のときだけは、上に出す） */}
      {!tourUndated && undatedBox}
      {nudge}
      {/* 最後の日まで、帯のすぐ下へ飛べるように下に余白を足す（高さは上で測る） */}
      <div ref={padRef} aria-hidden style={{ height: padH }} />
      </div>

      {/* 運んでいる予定（指の下に出す） */}
      {drag && hot && (hot.kind === 'between' || hot.kind === 'after') && createPortal(
        // 日と日のあいだ・最後の日より後に置くときの線
        <div className="fixed pointer-events-none flex items-center" style={{ left: 60, right: 12, top: hot.y - 1, zIndex: 499 }}>
          <span className="w-2.5 h-2.5 -ml-1 rounded-full" style={{ backgroundColor: 'var(--accent-color)' }} />
          <span className="flex-1 h-[3px] rounded-full" style={{ backgroundColor: 'var(--accent-color)' }} />
        </div>,
        document.body,
      )}
      {drag && createPortal(
        <div className="fixed pointer-events-none" style={{ left: drag.x - 32, top: drag.y - 40, zIndex: 500 }}>
          <div className="rounded-[12px] shadow-float" style={{ transform: 'scale(1.05) rotate(-3deg)' }}><Pic e={drag.m.e} size={64} /></div>
          <div className="mt-1 -ml-8 w-[128px] text-center text-[11px] font-bold rounded-full px-1.5 py-0.5"
            style={{ backgroundColor: hot ? 'var(--label-primary)' : 'var(--fill-secondary)', color: hot ? 'var(--bg-primary)' : 'var(--label-secondary)' }}>
            {hot ? (hot.kind === 'back' ? '日付未定に戻す' : `${hot.label}に置く`) : '置きたい場所で離す'}
          </div>
        </div>,
        document.body,
      )}

      {/* その日の全部・日付未定の一覧（外をタップするか下へ引くと閉じる） */}
      <Sheet open={sheet?.kind === 'day' || sheet?.kind === 'undated'} onClose={() => setSheet(null)}
        // 払える行は地の色を持つので、行の外（端と下）も同じ地にそろえる
        contentClassName={sheet?.kind === 'day' ? 'bg-bg-primary' : ''}
        title={sheet?.kind === 'day'
          ? <span className="flex items-baseline gap-2"><b className="text-[17px]" style={{ color: dayColor(dowOf(sheet.day)) }}>{md(sheet.day)}（{WEEKDAYS[dowOf(sheet.day)]}）</b><span className="text-[13px] text-label-secondary">{relLabel(sheet.day, today)}・{sheetList.length}件</span></span>
          : <b className="text-[17px]">日付未定 {undatedAll.length}件</b>}>
        <div ref={dayBody} className={sheet?.kind === 'undated' ? 'px-4 pb-6' : 'px-3 pb-6'}>
          {sheet?.kind === 'day' && sheetList.map((m) => <ItemRow key={`${m.e.id}-${m.mark}-${m.label ?? ''}`} m={m} today={today} dot={dot} onOpen={onOpen} onShop={openShop} onRemove={onRemove} />)}
          {sheet?.kind === 'undated' && undatedAll.map((m) => {
            const at = tentative[m.e.id] && tentative[m.e.id] >= today ? tentative[m.e.id] : null;
            return (
              <div key={m.e.id} className="flex items-center gap-2.5 py-2.5" style={{ borderBottom: '0.5px solid var(--separator)' }}>
                <button className="pressable flex items-center gap-2.5 flex-1 min-w-0 text-left" onClick={() => onOpen(m.e)}>
                  <Pic e={m.e} size={48} />
                  <span className="min-w-0">
                    <span className="block text-[11px] font-bold">{m.label}{at && <span className="ml-1.5 text-label-secondary">仮置き {md(at)}</span>}</span>
                    <span className="text-[13px] font-bold leading-snug line-clamp-2">{stripWorkName(m.e.title, m.e.workName)}</span>
                  </span>
                </button>
                {at && (
                  <button className="pressable flex-shrink-0 px-2.5 py-1.5 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--fill-tertiary)' }}
                    onClick={() => { haptic.select(); setTentative(m.e.id, null); }}>仮置きをやめる</button>
                )}
              </div>
            );
          })}
        </div>
      </Sheet>
      {/* その月の内訳。日付の順に並べ、押すと詳細へ。値段の出ていないグッズは下に分けて、＋α の値段の欄へつなぐ */}
      <Sheet open={sheet?.kind === 'money' && !!sheetMoney} onClose={() => setSheet(null)}
        title={sheetMoney && <span className="flex items-baseline gap-2"><b className="text-[17px]">{Number(sheetYm.slice(5))}月の目安</b><b className="num text-[17px] font-extrabold">{yenOf(sheetMoney.total)}</b></span>}>
        {sheetMoney && (
          <div ref={moneyBody} className="px-4 pb-6">
            <div className="flex flex-wrap gap-x-4 gap-y-1 pb-2">
              {(['〆', '発', 'イ'] as MoneyMark[]).filter((k) => sheetMoney.sum[k].n > 0).map((k) => (
                <span key={k} className="flex items-baseline gap-1 whitespace-nowrap text-[13px] text-label-secondary">
                  <b style={{ color: MARKS[k].color }}>{MARKS[k].short}</b>
                  <b className="num text-[15px] font-extrabold text-label-primary tabular-nums">{yenOf(sheetMoney.sum[k])}</b>
                  <span className="num">{sheetMoney.sum[k].n}件</span>
                </span>
              ))}
            </div>
            {sheetMoney.items.filter((it) => it.min != null).map((it) => (
              <MoneyRow key={it.e.id} it={it} onOpen={() => { haptic.select(); onOpen(it.e); }}>
                <b className="num flex-shrink-0 text-[15px] font-extrabold">¥{it.min!.toLocaleString('ja-JP')}{it.open ? '〜' : ''}</b>
              </MoneyRow>
            ))}
            {sheetMoney.unpriced > 0 && <div className="pt-5 pb-0.5 text-[13px] font-extrabold">値段未定<span className="num ml-1.5 text-[13px] font-bold text-label-secondary">{sheetMoney.unpriced}件</span></div>}
            {sheetMoney.items.filter((it) => it.min == null).map((it) => (
              <MoneyRow key={it.e.id} it={it} onOpen={() => { haptic.select(); onOpen(it.e); }}>
                <button className="pressable tap-44 flex-shrink-0 h-8 px-3 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}
                  onClick={() => { haptic.select(); logMoment('/money/price'); onOpen(it.e, '?add=price'); }}>値段を追加</button>
              </MoneyRow>
            ))}
          </div>
        )}
      </Sheet>
      {sheet?.kind === 'icons' && <WorkIconSheet works={works} colors={colors} icons={icons} workImages={workImages} own={dotImages.own} onClose={() => setSheet(null)} />}
      {visitEvent && userId && (
        <VisitSheet event={visitEvent} userId={userId} deadlineDays={deadlineDays}
          onChange={(v) => onVisits(visitEvent, v)}
          onOpenDetail={() => onOpen(visitEvent)}
          onClose={() => setSheet(null)} />
      )}
    </div>
    </PicColor.Provider>
  );
}

/** 「◯月の目安」の内訳の1行。右に値段か「値段を追加」 */
function MoneyRow({ it, onOpen, children }: { it: MoneyItem; onOpen: () => void; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5" style={{ borderBottom: '0.5px solid var(--separator)' }}>
      <button className="pressable min-w-0 flex-1 flex items-center gap-2.5 py-2.5 text-left" onClick={onOpen}>
        <Pic e={it.e} size={48} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[11px] text-label-secondary">
            <MarkChip mark={it.mark} small /><span className="num font-bold text-label-primary">{md(it.day)}</span>
            <span className="truncate">{it.e.workName}</span>
          </span>
          <span className="mt-0.5 text-[13px] font-bold leading-snug line-clamp-2">{stripWorkName(it.e.title, it.e.workName)}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

let moneyShown = false;
const yenOf = (s: MoneySum) => `¥${s.yen.toLocaleString('ja-JP')}${s.open ? '〜' : ''}`;

const UNDATED_OPEN_KEY = 'fan_board_undated_open';
const EVENTS_FOLD_KEY = 'fan_board_events_folded';
const RETURN_KEY = 'fan_board_return';

type ReturnPoint = { y: number; folded: boolean; evOpen: boolean; evFold: boolean | null; marks: Mark[]; sheet: SheetState; /** シートの中の動かした量 */ sheetY: number };
function readReturn(): ReturnPoint | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? 'null');
    return v && typeof v.y === 'number' ? { y: v.y, folded: !!v.folded, evOpen: !!v.evOpen, evFold: typeof v.evFold === 'boolean' ? v.evFold : null, marks: Array.isArray(v.marks) ? v.marks : [], sheet: v.sheet?.kind ? v.sheet : null, sheetY: Number(v.sheetY) || 0 } : null;
  } catch { return null; }
}

/** 文書の頭からの位置（transform のずれを含めない） */
function docTop(el: HTMLElement): number {
  let y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
  return y;
}

type DropTarget = { kind: 'on' | 'between' | 'after' | 'back'; day: string; label: string; y: number };

/** 指の位置から置き先を決める。置けるのはボードの行だけ（上のカレンダー・週の帯の日には置かない・2026-11-07 柴野）。
 *  一覧の日の境目（上下12px）＝2つの日のあいだ（真ん中の日）。日の行の上＝その日。最後の日の下＝その1週間後 */
function dropTargetAt(px: number, py: number, placed: boolean): DropTarget | null {
  const at = document.elementFromPoint(px, py);
  // 仮置きしたものを日付未定の欄へ戻す
  if (placed && at?.closest('[data-undated-drop]')) return { kind: 'back', day: '', label: '日付未定', y: py };
  // カレンダー（たたんだ週の帯）の上では置かない
  if (at?.closest('[data-tour="calendar"]')) return null;
  const rows = [...document.querySelectorAll<HTMLElement>('[data-board-day]')];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].getBoundingClientRect(), d = rows[i].dataset.boardDay!;
    if (i > 0 && Math.abs(py - r.top) <= 12) {
      const prev = rows[i - 1].dataset.boardDay!;
      const gap = daysBetween(prev, d);
      const mid = gap > 1 ? addDays(prev, Math.floor(gap / 2)) : prev;
      return { kind: 'between', day: mid, label: `${md(prev)}と${md(d)}のあいだ`, y: r.top };
    }
    if (py > r.top && py < r.bottom) return { kind: 'on', day: d, label: md(d), y: py };
  }
  const last = rows[rows.length - 1];
  if (last) {
    const r = last.getBoundingClientRect();
    if (py >= r.bottom && py <= r.bottom + 90) return { kind: 'after', day: addDays(last.dataset.boardDay!, 7), label: `${md(last.dataset.boardDay!)}より後`, y: r.bottom };
  }
  return null;
}

/** 長押しで運び始める（指を 8px 以上動かすと、ふつうのスクロール・横の並びのスクロールに任せる）。短く押すと onTap */
function LongPress({ onLong, onTap, className, style, label, children }: {
  onLong: (x: number, y: number, pid: number) => void; onTap: () => void; className?: string; style?: React.CSSProperties; label?: string; children: ReactNode;
}) {
  const t = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> | null; fired: boolean } | null>(null);
  const clear = () => { if (t.current?.timer) clearTimeout(t.current.timer); };
  return (
    <button type="button" aria-label={label} className={`pressable select-none ${className ?? ''}`}
      style={{ ...style, WebkitTouchCallout: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        // 2本目の指では運び始めない
        if (!e.isPrimary) return;
        const x = e.clientX, y = e.clientY, pid = e.pointerId;
        t.current = { x, y, fired: false, timer: setTimeout(() => { if (t.current) { t.current.fired = true; onLong(x, y, pid); } }, 380) };
      }}
      onPointerMove={(e) => {
        const c = t.current;
        // 運び始めたら、外側の行のスワイプに指の動きを渡さない
        if (c?.fired) { e.stopPropagation(); return; }
        if (c && Math.hypot(e.clientX - c.x, e.clientY - c.y) > 8) { clear(); t.current = null; }
      }}
      onPointerUp={() => { clear(); }}
      onPointerCancel={() => { clear(); if (!t.current?.fired) t.current = null; }}
      onClick={() => { const fired = t.current?.fired; t.current = null; if (!fired) { haptic.select(); onTap(); } }}>
      {children}
    </button>
  );
}

// ─ カレンダーの部品 ─

/** カレンダーの1日。作品の点（最大3つ）・締切の〆・イベントの紫の輪。compact は週の帯（曜日を中に書く） */
function DayCell({ d, dow, today, list: all, active, event, outside, compact, dot, styled, onPick, recs, onRecords, arrive }: {
  d: string; dow: number; today: string; list: Moment[]; active: boolean; event: boolean; outside: boolean; compact?: boolean;
  dot: DotFn; styled?: (eventId: string) => boolean; onPick: (d: string) => void; recs?: MyRecord[]; onRecords?: (d: string) => void;
  /** ♡ したばかりの予定がこの日にある。その点を落とす（ids＝その予定、delay＝ずらす時間 ms） */
  arrive?: { delay: number; ids: Set<string> };
}) {
  if (outside) return <span className="h-[54px]" />;
  // 記録がある日（beta）: マスがその日の1枚になる。日付はマスの左上の小さな札。月を開くたびに日付の順に貼られる
  if (recs?.length && onRecords) {
    const isToday = d === today;
    return (
      <button type="button" data-cal-day={d} onClick={() => onRecords(d)} aria-label={`${md(d)}・記録`}
        className={`pressable relative flex items-center justify-center rounded-[12px] ${compact ? 'h-[56px] pt-[8px]' : 'h-[54px] pt-[2px]'}`}
        style={{ backgroundColor: active && !isToday ? 'var(--fill-tertiary)' : undefined }}>
        <RecordStack recs={recs} delay={+d.slice(8) * 28} h={compact ? 44 : 48} />
        <span className="num absolute left-[2px] top-[1px] z-[2] min-w-[18px] h-[15px] px-[3px] rounded-[4px] text-[11px] font-extrabold leading-[15px] text-center"
          style={isToday ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--bg-primary)', color: dayColor(dow) ?? 'var(--label-primary)', boxShadow: '0 0 0 .5px var(--separator)' }}>
          {parse(d).getDate()}
        </span>
      </button>
    );
  }
  const list = all.filter((m) => m.mark !== '行');
  // 点は作品ごとに1つ。色とアイコンを選んだ予定だけは、その予定の丸を別に出す
  const ws: { key: string; workId?: string; eventId?: string }[] = [];
  // ♡ したばかりの予定の点（落とす）
  const fresh = new Set<string>();
  for (const m of list) {
    const own = styled?.(m.e.id);
    const key = own ? `e:${m.e.id}` : (m.e.workId ?? '');
    if (!ws.some((w) => w.key === key)) ws.push({ key, workId: m.e.workId, eventId: own ? m.e.id : undefined });
    if (arrive?.ids.has(m.e.id)) fresh.add(key);
  }
  const drop = arrive ? { animationDelay: `${arrive.delay}ms` } : undefined;
  // 日付と輪は、点が着く瞬間に合わせる
  const landed = arrive ? { animationDelay: `${arrive.delay + 250}ms` } : undefined;
  const deadline = list.some(isDue);
  const isToday = d === today, past = d < today;
  return (
    <button type="button" data-cal-day={d} onClick={() => onPick(d)} aria-label={`${md(d)}${list.length ? `・予定${list.length}件` : ''}${deadline ? '・締切あり' : ''}`}
      className={`pressable relative flex flex-col items-center gap-[3px] rounded-[12px] ${compact ? 'h-[56px] pt-[2px] gap-[2px]' : 'h-[54px] pt-[3px]'}`}
      style={{ backgroundColor: active && !isToday ? 'var(--fill-tertiary)' : undefined }}>
      {compact && <span className="text-[11px] font-bold leading-none" style={{ color: dayColor(dow) ?? 'var(--label-secondary)' }}>{WEEKDAYS[dow]}</span>}
      <span className={`num ${compact ? 'w-7 h-7 text-[15px]' : 'w-8 h-8 text-[17px]'} rounded-full flex items-center justify-center font-bold ${arrive ? 'cal-arrive-num' : ''}`}
        style={isToday ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', fontWeight: 700, ...landed }
          : { color: past ? 'var(--label-tertiary)' : dayColor(dow) ?? 'var(--label-primary)', boxShadow: event ? `inset 0 0 0 1.5px ${MARKS['イ'].color}` : undefined, ...landed }}>
        {parse(d).getDate()}
      </span>
      {/* 点が着いた瞬間に、日付のまわりに輪が1回ひろがる */}
      {arrive && <span aria-hidden className={`cal-arrive-ring absolute left-1/2 rounded-full pointer-events-none ${compact ? 'top-[14px] w-7 h-7 -ml-3.5' : 'top-[3px] w-8 h-8 -ml-4'}`} style={landed} />}
      <span className="flex items-center justify-center h-5" style={{ opacity: past ? 0.35 : 1 }}>
        {ws.slice(0, 3).map((w, k) => <span key={w.key || k} className={fresh.has(w.key) ? 'cal-arrive-dot' : undefined} style={{ marginLeft: k ? -3 : 0, ...(fresh.has(w.key) ? drop : undefined) }}>{dot(w.workId || undefined, list.length >= 6 ? 20 : 18, w.eventId)}</span>)}
        {ws.length > 3 && <span className="text-[11px] font-bold text-label-secondary ml-px">+</span>}
      </span>
      {deadline && (
        <span className="absolute text-[11px] font-extrabold leading-none px-[2px] rounded-[4px]"
          style={{ top: compact ? 12 : 0, left: 'calc(50% + 9px)', color: MARKS['〆'].color, backgroundColor: 'var(--bg-primary)', opacity: past ? 0.35 : 1 }}>〆</span>
      )}
    </button>
  );
}

function relLabel(day: string, today: string): string {
  const n = daysBetween(today, day);
  return n === 0 ? '今日' : n > 0 ? `あと${n}日` : `${-n}日前`;
}

// ─ 日ごとの行 ─

/** 左に「あと○日」（大きな数字）と日付、縦の線でつなぎ、右に中身。2026-11-07 デザインの一新: 数字を主役にした */
function DayRow({ day, today, last, hot, guess, due, children }: { day: string | null; today: string; last?: boolean; /** 締切・支払いのある日か（赤はこの2つだけ） */ due?: boolean; hot?: boolean; guess?: boolean; children: ReactNode }) {
  const isToday = day === today;
  const n = day ? daysBetween(today, day) : 0;
  const soon = day && !isToday && n <= 3 && due;
  const dow = day ? dowOf(day) : 0;
  const ink = soon ? MARKS['〆'].color : 'var(--label-primary)';
  return (
    // hot＝日付未定の予定を運んでいて、この日の上にいる
    <div data-board-day={day ?? undefined} className="grid rounded-[16px] transition-colors" style={{ gridTemplateColumns: '66px 14px minmax(0,1fr)', backgroundColor: hot ? 'color-mix(in srgb, var(--accent-color) 22%, transparent)' : undefined }}>
      <div className="flex flex-col items-center pt-3 text-center">
        {day === null ? (
          <span className="text-[11px] font-bold text-label-secondary pt-2 leading-tight">日付<br />未定</span>
        ) : guess && !isToday ? (
          // 仮置きだけの日。日付は自分の見立てなので、日付も「あと○日」も出さない
          null
        ) : isToday ? (
          <>
            <span className="text-[24px] font-black leading-none">今日</span>
            <span className="num mt-1.5 text-[13px] font-bold text-label-secondary whitespace-nowrap">{md(day)}<span style={{ color: dayColor(dow) }}>（{WEEKDAYS[dow]}）</span></span>
          </>
        ) : (
          <>
            <span className="text-[11px] font-extrabold leading-none" style={{ color: soon ? ink : 'var(--label-secondary)' }}>あと</span>
            <span className="num text-[38px] font-extrabold leading-[0.95] whitespace-nowrap" style={{ color: ink }}>
              {n}<small className="text-[13px] font-extrabold ml-px">日</small>
            </span>
            <span className="num mt-1 text-[13px] font-bold text-label-secondary whitespace-nowrap">
              {md(day)}<span style={{ color: dayColor(dow) }}>（{WEEKDAYS[dow]}）</span>
            </span>
          </>
        )}
      </div>
      <div className="relative">
        <span className="absolute left-1/2 -ml-px w-[2px]" style={{ top: isToday ? 30 : 0, bottom: last ? 'auto' : 0, height: last ? 30 : undefined, backgroundColor: 'var(--fill-tertiary)' }} />
        {day !== null && (
          <span className="absolute left-1/2 rounded-full" style={{
            top: 24, width: isToday ? 12 : 10, height: isToday ? 12 : 10, marginLeft: isToday ? -6 : -5,
            backgroundColor: isToday ? 'var(--accent-color)' : soon ? ink : 'var(--bg-primary)',
            border: guess ? '2px dashed var(--label-tertiary)' : isToday || soon ? 'none' : '2px solid var(--label-tertiary)',
          }} />
        )}
      </div>
      <div className="min-w-0 pt-1 pb-4 flex flex-col gap-3">{children}</div>
    </div>
  );
}

type DotFn = (workId: string | undefined, size: number, eventId?: string) => ReactNode;

/** 予定の色とアイコンの丸（EventStylePicker の見本と同じ見た目）。アイコンが無ければ色の点だけ */
function StyleDot({ color, mark, size }: { color?: string; mark: string; size: number }) {
  if (!mark) {
    const s = Math.round(size * 0.42);
    return <span className="block rounded-full flex-shrink-0" style={{ width: s, height: s, margin: (size - s) / 2 - 1, backgroundColor: color ?? 'var(--label-tertiary)' }} />;
  }
  const s = Math.round(size * 0.9);
  return (
    <span className="flex items-center justify-center rounded-full flex-shrink-0 font-bold leading-none"
      style={{ width: s, height: s, margin: (size - s) / 2, backgroundColor: color ?? 'var(--accent-color)', color: '#141414', fontSize: Math.round(s * 0.6), boxShadow: '0 0 0 1.5px var(--bg-primary)' }}>
      {mark}
    </span>
  );
}

/** その日の予定。多い日は、発売・イベントを小さい画像で並べる（分け方は splitDay） */
function Group({ list, pin, today, dot, onOpen, onShop, onRemove, onAll, onDrag }: {
  list: Moment[]; pin?: string | null; today: string; dot: DotFn; onOpen: (e: CalendarEvent) => void; onShop: (e: CalendarEvent) => void; onRemove: (e: CalendarEvent) => void; onAll: () => void;
  onDrag?: (m: Moment, x: number, y: number, pid: number) => void;
}) {
  const { rows, rest } = splitDay(list, pin);
  return (
    <section>
      {rows.map((m, i) => (
        <div key={`${m.e.id}-${m.mark}-${m.label ?? ''}`} style={{ borderTop: i ? '0.5px solid var(--separator)' : undefined }}>
          <ItemRow m={m} today={today} dot={dot} onOpen={onOpen} onShop={onShop} onRemove={onRemove} onDrag={onDrag} />
        </div>
      ))}
      {rest.length > 0 && (
        <>
          <div style={{ borderTop: '0.5px solid var(--separator)' }}><Thumbs list={rest} dot={dot} onOpen={onOpen} more={onAll} /></div>
          <FootButton onClick={onAll}>この日の{list.length}件をすべて見る</FootButton>
        </>
      )}
    </section>
  );
}

function FootButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button className="pressable w-full py-2.5 text-[13px] font-bold" style={{ borderTop: '0.5px solid var(--separator)' }}
      onClick={() => { haptic.select(); onClick(); }}>
      {children}
    </button>
  );
}

// 画像の無い予定の絵に使う、作品の色（Pic が行のあちこちで使われるので、ここから取る）
const PicColor = createContext<Map<string, string>>(new Map());

function Pic({ e, size }: { e: CalendarEvent; size?: number }) {
  const src = displayImageUrls(e.imageUrl, e.authorId)[0];
  const [err, setErr] = useState(false);
  const colors = useContext(PicColor);
  return (
    <span className="block overflow-hidden rounded-[12px] flex-shrink-0" style={{ width: size, height: size, aspectRatio: size ? undefined : '1', backgroundColor: 'var(--fill-quaternary)' }}>
      {src && !err
        ? <OptImg src={src} w={192} alt="" loading="lazy" className="w-full h-full object-contain" onError={() => setErr(true)} />
        // 画像の無い予定は、探すのカードと同じ絵（作品の色と種類のアイコン）。自分だけの予定は種類が無いので灰色のまま
        : !e.personal && <NoImageArt category={e.category} color={eventColorFrom(colors, e)} size="sm" />}
    </span>
  );
}

function MarkChip({ mark, label = true, text, small }: { mark: Mark; label?: boolean; /** 「締切」などの代わりに出す字 */ text?: string; small?: boolean }) {
  const k = MARKS[mark];
  return (
    <span className="inline-flex items-center gap-1 flex-shrink-0 text-[11px] font-bold whitespace-nowrap">
      <b className="inline-flex items-center justify-center rounded-[8px]"
        style={{ width: small ? 16 : 18, height: small ? 16 : 18, fontSize: small ? 10 : 11, backgroundColor: k.color, color: k.ink }}>{mark}</b>
      {label && <span style={{ color: mark === '行' ? 'var(--cal-visit-text)' : k.color }}>{text ?? k.short}</span>}
    </span>
  );
}

/** 多い日にたたむ小さい画像。押すと詳細 */
function Thumbs({ list, dot, onOpen, more }: { list: { e: CalendarEvent; mark?: Mark }[]; dot: DotFn; onOpen: (e: CalendarEvent) => void; more: () => void }) {
  const cut = list.length > 10 ? 9 : 10;
  return (
    <div className="grid grid-cols-5 gap-1.5 p-3 pt-2">
      {list.slice(0, cut).map(({ e, mark }, i) => (
        <button key={`${e.id}-${mark ?? ''}-${i}`} className="pressable relative" aria-label={e.title} onClick={() => { haptic.select(); onOpen(e); }}>
          <Pic e={e} />
          {mark && <span className="absolute left-[3px] top-[3px]"><MarkChip mark={mark} label={false} small /></span>}
          <span className="absolute right-[2px] bottom-[2px]">{dot(e.workId, 14, e.id)}</span>
        </button>
      ))}
      {list.length > cut && (
        <button className="pressable rounded-[8px] flex items-center justify-center text-[13px] font-bold" style={{ backgroundColor: 'var(--fill-tertiary)', aspectRatio: '1' }}
          onClick={() => { haptic.select(); more(); }}>+{list.length - cut}</button>
      )}
    </div>
  );
}

/** 予定1件の行。押すと詳細、左へスワイプでカレンダーから外す */
function ItemRow({ m, today, dot, onOpen, onShop, onRemove, hideMark, onDrag }: {
  m: Moment; today: string; dot: DotFn; onOpen: (e: CalendarEvent) => void; onShop: (e: CalendarEvent) => void; onRemove: (e: CalendarEvent) => void; hideMark?: boolean;
  onDrag?: (m: Moment, x: number, y: number, pid: number) => void;
}) {
  const e = m.e;
  const notify = useEventNotify(e, true).on;
  // 仮に置いた日付未定の予定。点線の枠で見分け、長押しで別の日へ・日付未定の欄へ運び直せる。スワイプはほかの行と同じ
  if (m.tentative) {
    return (
      <CalendarSwipeRow event={e} onRemove={onRemove}>
        <LongPress onLong={(x, y, pid) => onDrag?.(m, x, y, pid)} onTap={() => onOpen(e)} label={e.title}
          className="relative w-full flex items-center gap-3 px-1 py-2.5 text-left"
          style={{ backgroundColor: 'var(--bg-primary)' }}>
          <span aria-hidden className="absolute inset-1 rounded-[12px] pointer-events-none" style={{ border: '1.5px dashed var(--label-tertiary)' }} />
          <Pic e={e} size={64} />
          <span className="min-w-0 flex-1 flex flex-col gap-[3px]">
            <span className="flex items-center gap-1.5 min-w-0 text-[11px] text-label-secondary">
              <b className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-[8px] text-[11px]" style={{ border: '1.5px dashed var(--label-secondary)', color: 'var(--label-primary)' }}>仮</b>
              <MarkChip mark={m.mark} label={false} />
              <span className="font-bold text-label-primary truncate flex-shrink-0 max-w-[40%]">{m.label?.replace(/^(発売|開催) /, '')}</span>
              <span className="flex items-center gap-1 min-w-0">{dot(e.workId, 15, e.id)}<span className="truncate">{e.workName}</span></span>
            </span>
            <span className="text-[13px] font-bold leading-snug line-clamp-2">
              {notify && <BellRing aria-label="通知ON" size={13} className="inline -mt-0.5 mr-1" style={{ color: 'var(--accent-color)' }} />}{stripWorkName(e.title, e.workName)}
            </span>
          </span>
        </LongPress>
      </CalendarSwipeRow>
    );
  }
  // ＋αで直した値段（幅も）・種類違いのリンクの幅を出す（「¥330〜」）
  const span = priceSpan(e);
  const toShop = !e.personal && m.mark === '〆' && m.day >= today && m.day <= addDays(today, 3) && resolveBuy(e).mode !== 'none';
  // 何時までかが要るのは今日と明日だけ。「18:00 受付」だと始まりか終わりか読めないので、時刻の後は「受付開始」
  const time = m.day >= today && m.day <= addDays(today, 1) ? momentTime(m) : undefined;
  const sub = m.mark === '行' || (m.mark === 'イ' && m.end)
    ? `${m.mark === '行' ? (m.end ? `${md(m.day)}〜${md(m.end)}・` : '') : ''}会期 ${e.date ? mdy(e.date, today) : ''}${e.endDate ? `〜${mdy(e.endDate, today)}` : ''}`
    : null;
  return (
    <CalendarSwipeRow event={e} onRemove={onRemove}>
      <button data-card-id={e.id} className="relative w-full flex items-center gap-3 px-1 py-2.5 text-left select-none"
        style={{ backgroundColor: 'var(--bg-primary)' }}
        onClick={() => { haptic.select(); onOpen(e); }}>
        <Pic e={e} size={64} />
        <span className="min-w-0 flex-1 flex flex-col gap-1">
          <span className="flex items-center gap-1.5 min-w-0 text-[11px] text-label-secondary">
            {!hideMark && <MarkChip mark={m.mark} label={!m.label} text={time && `${time} ${m.mark === '受' ? MARKS['受'].long : MARKS[m.mark].short}`} />}
            {m.label && <span className={`font-bold text-label-primary truncate flex-shrink-0 ${time ? 'max-w-[60%]' : 'max-w-[40%]'}`} style={m.own === 'pay' ? { color: MARKS['〆'].color } : undefined}>{time && `${time} `}{m.label}</span>}
            <span className="flex items-center gap-1 min-w-0">{dot(e.workId, 15, e.id)}<span className="truncate">{e.workName}</span></span>
          </span>
          <span className="text-[15px] font-bold leading-snug line-clamp-2">
            {notify && <BellRing aria-label="通知ON" size={13} className="inline -mt-0.5 mr-1" style={{ color: 'var(--accent-color)' }} />}{stripWorkName(e.title, e.workName)}
          </span>
          <span className="flex items-center gap-2 text-[13px] tabular-nums">
            {sub ? <span className="text-label-secondary">{sub}</span>
              : span ? <b className="num text-[15px] font-extrabold">¥{span.min.toLocaleString('ja-JP')}{span.max > span.min ? '〜' : ''}</b>
              : deriveIsGoods(e) ? <span className="text-label-secondary text-[11px]">価格未定</span> : null}
            {/* 締切が3日以内で、買えるページが分かっているもの。お店が1つならそのまま開く */}
            {toShop && (
              <span role="button" className="pressable tap-44 flex-shrink-0 ml-auto h-7 px-2.5 whitespace-nowrap rounded-full flex items-center text-[11px] font-bold" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}
                onClick={(ev) => { ev.stopPropagation(); onShop(e); }}>お店を見る</span>
            )}
          </span>
        </span>
      </button>
    </CalendarSwipeRow>
  );
}

const deriveIsGoods = (e: CalendarEvent) => deriveItemType(e) === 'goods';

/** 会期の帯。全部のイベントを同じ目盛りで並べ、今日の線と行く日の点を重ねる。
 *  画像とイベント名を押すと詳細、帯と「行く日を選ぶ」を押すと行く日のカレンダー（2026-11-07 柴野） */
function Gantt({ list, today, colors, dot, canVisit, onDetail, onVisit, onRemove }: {
  list: CalendarEvent[]; today: string; colors: Map<string, string>; dot: DotFn; canVisit: boolean; onDetail: (e: CalendarEvent) => void; onVisit: (e: CalendarEvent) => void;
  onRemove: (e: CalendarEvent) => void;
}) {
  const g0 = addDays(today, -7), g1 = addDays(today, 75);
  const span = daysBetween(g0, g1);
  const x = (d: string) => (Math.max(0, Math.min(span, daysBetween(g0, d))) / span) * 100;
  const months: string[] = [];
  for (let m = addMonths(g0, 1); m <= g1; m = addMonths(m, 1)) months.push(m);
  return (
    <div className="px-3 pb-2">
      <div className="relative h-4 text-[11px] text-label-secondary" style={{ marginLeft: 52 }}>
        {months.map((m) => <span key={m} className="absolute top-0" style={{ left: `${x(m)}%` }}>{Number(m.slice(5, 7))}月</span>)}
      </div>
      {list.map((e) => {
        const a = x(e.date!), b = x(e.endDate!);
        const visits = (e.visits ?? []).filter((v) => v.end >= today).sort((p, q) => p.start.localeCompare(q.start));
        const rest = e.date! > today ? <><b className="text-label-primary">{daysBetween(today, e.date!)}日後</b>から</> : e.endDate === today ? <b className="text-label-primary">今日まで</b> : <>あと<b className="text-label-primary">{daysBetween(today, e.endDate!)}日</b></>;
        const color = (e.workId && colors.get(e.workId)) || 'var(--accent-color)';
        return (
          // 左へ払うと外す・右へ払うと通知（ほかの行と同じ）
          <div key={e.id} style={{ borderTop: '0.5px solid var(--separator)' }}>
          <CalendarSwipeRow event={e} onRemove={onRemove}>
          <div data-card-id={e.id} className="flex gap-2 py-2" style={{ backgroundColor: 'var(--bg-primary)' }}>
            <button className="pressable flex-shrink-0 self-start" aria-label={`${e.title}の詳細`} onClick={() => { haptic.select(); onDetail(e); }}>
              <Pic e={e} size={44} />
            </button>
            <div className="flex-1 min-w-0">
              <button className="pressable w-full flex items-center gap-1.5 text-left" onClick={() => { haptic.select(); onDetail(e); }}>
                {dot(e.workId, 15, e.id)}
                <span className="flex-1 min-w-0 truncate text-[13px] font-bold">{stripWorkName(e.title, e.workName)}</span>
                <span className="text-[11px] text-label-secondary whitespace-nowrap tabular-nums">{rest}</span>
              </button>
              <button data-hint={canVisit ? 'cal-visit' : undefined} className="pressable block w-full text-left" onClick={() => { haptic.select(); onVisit(e); }}>
                <span className="relative block h-3.5 mt-1.5">
                  <span className="absolute inset-x-0 top-[6px] h-[2px]" style={{ backgroundColor: 'var(--fill-tertiary)' }} />
                  {months.map((m) => <span key={m} className="absolute inset-y-0 w-px" style={{ left: `${x(m)}%`, backgroundColor: 'var(--separator)' }} />)}
                  <span className="absolute top-1 h-1.5 rounded-full" style={{ left: `${a}%`, width: `${Math.max(1.5, b - a)}%`, backgroundColor: color }} />
                  <span className="absolute -top-0.5 -bottom-0.5 w-[2px] -ml-px" style={{ left: `${x(today)}%`, backgroundColor: 'var(--label-primary)' }} />
                  {visits.map((v) => (
                    <span key={v.id} className="absolute top-px w-3 h-3 -ml-1.5 rounded-full"
                      style={{ left: `${x(v.start)}%`, backgroundColor: MARKS['行'].color, border: '2px solid var(--bg-primary)' }} />
                  ))}
                </span>
                <span className="block mt-1 text-[11px]" style={{ color: visits.length ? 'var(--cal-visit-text)' : 'var(--label-secondary)', fontWeight: visits.length ? 600 : 400 }}>
                  {visits.length
                    ? `行く日 ${visits.map((v) => `${md(v.start)}（${WEEKDAYS[dowOf(v.start)]}）`).join('・')} ›`
                    : `会期 ${mdy(e.date!, today)}〜${mdy(e.endDate!, today)}${canVisit ? '・行く日を選ぶ ›' : ''}`}
                </span>
              </button>
            </div>
          </div>
          </CalendarSwipeRow>
          </div>
        );
      })}
    </div>
  );
}

// 開いたとき、カレンダーの高さが決まる前に位置がずれないよう、最初の1回だけ測り直す
export function useStickyTop(ref: React.RefObject<HTMLElement>): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setH(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return h;
}
