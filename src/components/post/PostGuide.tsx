import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, ArrowLeft, Heart, SmilePlus, Bell, BellRing, Share2, Share, MessageCircle, Repeat2, BarChart2, Bookmark,
  MessageSquare, Mail, StickyNote, MoreHorizontal, Copy, CalendarCheck, Hand, ChevronRight,
} from 'lucide-react';
import FanHiveMark from '../FanHiveMark';
import StageStepper from '../item/StageStepper';
import { MARKS } from '../board/boardModel';
import type { CalendarEvent } from '../../types';
import { haptic } from '../../lib/haptics';
import { spring, prefersReducedMotion } from '../../lib/fluid';
import { useBackToClose } from '../../lib/backStack';
import { setStoryAdsSuppressed } from '../../lib/adSuppress';

// 投稿の案内（2026-12-16 柴野）。初めて下の「＋」を押したとき・しばらく使った人への声かけ（PostNudge）から開く。
// 2026-12-17 柴野: リンクの欄があると「リンクを入れないといけないのか」と迷うので外し、X の共有から送る流れを体験してもらう形に。
//   ポストの共有を押す → 共有のシートで FanHive を押す → 予定の詳細ページが組み上がっていく（画像 → 名前 → 締切と値段 →
//   段階 → 日付 → ボタン → タブ → ♡）。最後は「投稿してみる」だけ（「もう一度見る」は外した・2026-12-17 柴野）。
// 押す所は2か所（共有・FanHive）。押さなくても数秒で指が出てきて先へ進む。
// 詳細ページは本物（pages/ItemDetail.tsx）と同じ並び・同じ見た目の絵。通信はしない。画像は FanHive 自前の絵（権利の心配が無い）。
// 見たかどうかは端末に覚える。閉じても「見た」にする（もう一度は出さない）。

const SEEN_KEY = 'fan_post_guide_seen';
export function postGuideSeen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
}
function markSeen(): void {
  try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* 覚えられなければ次も出る */ }
}

// 例の予定（架空の作品・架空のグッズ）。日付はいつ見ても先になるように、今日から数える
const WORK = 'ハニカムスターズ';
const TITLE = 'ちびキャラ アクリルスタンド 全6種';
const PRICE = 880;
const COLOR = '#e0669a';
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const after = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const mdw = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAYS[d.getDay()]}）`;
const END_IN = 12;

type Stage = 'post' | 'sheet' | 'build' | 'done';
// 上に並べる手順（今どこかを灯す）
const STEPS = ['Xで共有', 'FanHive を選ぶ', '予定になる'];

// 組み上がる順（build の中の段）。数字が大きいものほど後
const S = { frame: 1, work: 2, image: 3, title: 4, count: 5, stepper: 6, row1: 7, row2: 8, actions: 9, tabs: 10, like: 11 } as const;
// 各段が始まる時刻（ms・組み上げの始まりから）
const AT: [number, number][] = [
  [S.frame, 0], [S.work, 200], [S.image, 380], [S.title, 820], [S.count, 1900], [S.stepper, 2550],
  [S.row1, 2850], [S.row2, 3080], [S.actions, 3400], [S.tabs, 3700], [S.like, 4350],
];
const DONE_AT = 4750;
// 押さなかったときに先へ進むまで（指が出てくるのはその少し前）
const AUTO_POST = 4200;
const AUTO_SHEET = 3400;
const POINTER_LEAD = 1500;

export default function PostGuide({ onStart, onClose }: { onStart: () => void; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>('post');
  const [step, setStep] = useState(0);
  const [typed, setTyped] = useState(0);
  const [price, setPrice] = useState(0);
  const [pointer, setPointer] = useState(false);
  const [run, setRun] = useState(0); // FanHive を押したら増やす（組み上げを始める）
  const reduce = useRef(prefersReducedMotion()).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (ms: number, fn: () => void) => { timers.current.push(setTimeout(fn, ms)); };
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  useEffect(() => () => clearTimers(), []);
  useEffect(() => { markSeen(); }, []);
  // 開いている間はバナーを伏せる（バナーは WebView の外に出るので、見出しと × がその下に隠れる。iOS は戻るが無く閉じられなくなる）
  useEffect(() => { setStoryAdsSuppressed(true); return () => setStoryAdsSuppressed(false); }, []);
  useBackToClose(true, onClose);

  const dates = useRef({ end: after(END_IN), sale: after(58) }).current;
  const event = useRef({
    id: 'guide', title: TITLE, workName: WORK, category: 'グッズ,アクスタ', type: 'goods',
    date: ymd(dates.sale), preorderEnd: ymd(dates.end), isOrderMade: true,
  } as unknown as CalendarEvent).current;

  // 押さなくても進む。指を先に出して、押す所を見せてから進める
  useEffect(() => {
    if (stage !== 'post' && stage !== 'sheet') return;
    setPointer(false);
    const wait = stage === 'post' ? AUTO_POST : AUTO_SHEET;
    const t1 = setTimeout(() => setPointer(true), wait - POINTER_LEAD);
    const t2 = setTimeout(() => (stage === 'post' ? openSheet() : pickFanHive()), wait);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const openSheet = () => { if (stage !== 'post') return; haptic.select(); setStage('sheet'); };
  const pickFanHive = () => {
    if (stage !== 'sheet') return;
    haptic.light();
    if (reduce) { finishNow(); return; }
    setStage('build');
    setRun((n) => n + 1);
  };
  const finishNow = () => {
    clearTimers();
    setStep(S.like); setTyped(TITLE.length); setPrice(PRICE); setStage('done');
  };

  // 組み上げ
  useEffect(() => {
    if (stage !== 'build') return;
    clearTimers();
    setStep(0); setTyped(0); setPrice(0);
    for (const [k, t] of AT) later(t, () => { setStep(k); if (k === S.image || k === S.like) haptic.select(); });
    // 名前は1文字ずつ
    const titleAt = AT.find(([k]) => k === S.title)![1];
    for (let i = 1; i <= TITLE.length; i++) { const n = i; later(titleAt + n * 38, () => setTyped(n)); }
    later(DONE_AT, () => { setStage('done'); haptic.success(); });
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps

  // 値段は 0 から数え上げる
  useEffect(() => {
    if (step !== S.count || reduce) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 650);
      setPrice(Math.round(PRICE * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step, reduce]);

  const building = stage === 'build' || stage === 'done';
  const stepAt = stage === 'post' ? 0 : stage === 'sheet' ? 1 : 2;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="投稿のしかた" className="fixed inset-0 z-[300] flex justify-center"
      style={{ backgroundColor: 'var(--bg-primary)', animation: 'slideUpPanel 0.32s cubic-bezier(0.32,0.72,0,1) both' }}>
      <div className="w-full max-w-app flex flex-col" style={{ paddingTop: 'calc(var(--sat) + 8px)', paddingBottom: 'max(20px, var(--sab))' }}>
        {/* 何の案内かを先に言う（2026-12-17 柴野「＋を押した時に唐突に始まってしまう」）。
            ページは足さず、上に「投稿のしかた」と3つの手順を置いて、今どこかを灯す */}
        <div className="flex items-center px-5">
          <div className="flex-1 min-w-0">
            <p className="text-[12px] font-bold" style={{ color: 'var(--accent-text)' }}>投稿のしかた</p>
            <h2 key={stage === 'done' ? 'd' : 'p'} className="font-extrabold leading-snug whitespace-nowrap" style={{ fontSize: 'clamp(16px, 5.3vw, 20px)', animation: 'fadeIn 0.3s both' }}>
              {stage === 'done' ? '予定になりました' : 'Xで見つけたら、共有するだけ'}
            </h2>
          </div>
          <button onClick={() => { haptic.select(); onClose(); }} aria-label="閉じる" className="pressable tap-44 p-1 -mr-1 text-label-secondary"><X size={22} /></button>
        </div>
        <ol className="flex items-center gap-1.5 px-5 mt-2.5" aria-label="手順">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-1.5 min-w-0">
              {i > 0 && <ChevronRight size={12} aria-hidden className="text-label-tertiary flex-shrink-0" />}
              <span className="flex items-center gap-1 text-[12px] font-bold whitespace-nowrap"
                style={{ color: i === stepAt ? 'var(--label-primary)' : 'var(--label-tertiary)', transition: 'color 0.25s' }}>
                <span className="w-[18px] h-[18px] rounded-full flex items-center justify-center text-[11px] flex-shrink-0"
                  style={{
                    backgroundColor: i <= stepAt ? 'var(--accent-color)' : 'var(--fill-tertiary)',
                    color: i <= stepAt ? 'var(--accent-on)' : 'var(--label-tertiary)', transition: 'background-color 0.25s',
                  }}>{i + 1}</span>
                {label}
              </span>
            </li>
          ))}
        </ol>

        <div className="relative flex-1 min-h-0 mt-3 mx-4 rounded-[24px] overflow-hidden"
          style={{ backgroundColor: 'var(--bg-secondary)', boxShadow: 'inset 0 0 0 0.5px var(--separator)' }}>
          {!building && <XPost onShare={openSheet} pointer={pointer && stage === 'post'} dim={stage === 'sheet'} />}
          {stage === 'sheet' && <ShareSheet onPick={pickFanHive} pointer={pointer} />}
          {building && (
            <DetailBuild key={run} step={reduce ? S.like : step} typed={typed} price={price} event={event}
              end={dates.end} sale={dates.sale} done={stage === 'done'} />
          )}
          {/* 画面のふち（中身の上に重ねる） */}
          <span aria-hidden className="absolute inset-0 rounded-[24px] pointer-events-none" style={{ boxShadow: 'inset 0 0 0 1px var(--separator)' }} />
        </div>

        <div className="flex gap-2.5 px-5 mt-4">
          {stage === 'done' ? (
            <button onClick={() => { haptic.select(); onStart(); }}
              className="pressable flex-1 h-[52px] rounded-full text-[16px] font-bold"
              style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', animation: 'slideUpIn 0.3s both' }}>
              投稿してみる
            </button>
          ) : (
            // 組み上がる間は、下の段の高さだけ取っておく（ボタンが出たときに上が動かないように）
            <div className="h-[52px] w-full flex items-center justify-center">
              {stage === 'build' ? (
                <button onClick={() => { haptic.select(); finishNow(); }} className="pressable text-[13px] font-semibold text-label-tertiary px-3 py-2">すぐに見る</button>
              ) : (
                // 自分で押せることを伝える（押さなくても進む）
                <p key={stage} className="text-[14px] font-bold text-label-secondary" style={{ animation: 'fadeIn 0.3s both' }}>
                  {stage === 'post' ? '共有のボタンを押してみてください' : 'FanHive を選んでください'}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 指。押す所の上に出てきて、軽く押す */
function Pointer() {
  return (
    <span aria-hidden className="absolute pointer-events-none" style={{ right: -10, bottom: -26, animation: 'guideTap 1.5s ease-in-out both' }}>
      <Hand size={30} fill="#fff" strokeWidth={1.6} style={{ color: '#1c1d21', transform: 'rotate(-18deg)', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.25))' }} />
    </span>
  );
}

/** 例のポスト（X の見た目に寄せた絵。架空のアカウント） */
function XPost({ onShare, pointer, dim }: { onShare: () => void; pointer: boolean; dim: boolean }) {
  const end = after(END_IN), sale = after(58);
  const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
  return (
    <div className="absolute inset-0 overflow-hidden px-4 pt-4" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div style={{ transition: 'filter 0.3s, opacity 0.3s', ...(dim ? { opacity: 0.45 } : {}) }}>
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-full flex items-center justify-center text-white text-[16px] font-black flex-shrink-0"
            style={{ background: `linear-gradient(135deg, ${COLOR}, #8a5cf0)` }}>★</span>
          <span className="flex-1 min-w-0">
            <span className="block text-[14px] font-bold leading-tight">グッズ情報（例）</span>
            <span className="block text-[12px] text-label-tertiary leading-tight">@goods_info_example</span>
          </span>
          <span className="text-[18px] font-black text-label-secondary">𝕏</span>
        </div>
        <p className="text-[14px] leading-relaxed mt-2.5 whitespace-pre-line">
          {`【予約受付中】\n${WORK}\n${TITLE}\n${md(end)}まで受付／${md(sale)}発売\n価格 ${PRICE}円(税込)`}
        </p>
        <div className="mt-2.5 rounded-[16px] overflow-hidden" style={{ height: 150, boxShadow: 'inset 0 0 0 0.5px var(--separator)' }}>
          <AcrylicArt />
        </div>
        <div className="flex items-center justify-between mt-2 px-1 text-label-tertiary">
          <MessageCircle size={18} />
          <Repeat2 size={18} />
          <Heart size={18} />
          <BarChart2 size={18} />
          <Bookmark size={18} />
          {/* 共有。ここを押してもらう */}
          <button onClick={onShare} aria-label="共有" className="relative pressable tap-44 -m-2.5 p-2.5 rounded-full" style={{ color: 'var(--accent-text)' }}>
            <span className="absolute inset-1 rounded-full" style={{ animation: 'tourPulse 1.4s ease-out infinite' }} />
            <Share size={19} strokeWidth={2.4} />
            {pointer && <Pointer />}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 端末の共有シートの絵。OS に寄せすぎない中立の形 */
function ShareSheet({ onPick, pointer }: { onPick: () => void; pointer: boolean }) {
  const apps: { label: string; bg: string; icon: React.ReactNode; fh?: boolean }[] = [
    { label: 'メッセージ', bg: '#34c759', icon: <MessageSquare size={24} color="#fff" fill="#fff" /> },
    { label: 'メール', bg: '#2f7cf6', icon: <Mail size={24} color="#fff" /> },
    { label: 'FanHive', bg: 'transparent', icon: <FanHiveMark size={56} />, fh: true },
    { label: 'メモ', bg: '#f5c400', icon: <StickyNote size={24} color="#fff" /> },
    { label: 'その他', bg: 'var(--fill-secondary, rgba(120,120,128,0.3))', icon: <MoreHorizontal size={24} /> },
  ];
  return (
    <div className="absolute inset-x-0 bottom-0 rounded-t-[22px] px-4 pt-2.5 pb-5 shadow-float"
      style={{ backgroundColor: 'var(--bg-primary)', animation: 'slideUpPanel 0.38s cubic-bezier(0.32,0.72,0,1) both' }}>
      <div className="mx-auto w-9 h-[5px] rounded-full" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.3))' }} />
      <div className="flex items-center gap-2.5 mt-3 pb-3" style={{ borderBottom: '0.5px solid var(--separator)' }}>
        <span className="w-10 h-10 rounded-[10px] overflow-hidden flex-shrink-0"><AcrylicArt small /></span>
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold truncate">{WORK} {TITLE}</span>
          <span className="block text-[11px] text-label-tertiary">x.com</span>
        </span>
      </div>
      <div className="flex justify-between mt-4 px-0.5">
        {apps.map((a) => (
          <button key={a.label} onClick={a.fh ? onPick : undefined} disabled={!a.fh} aria-label={a.label}
            className="pressable relative flex flex-col items-center gap-1.5 w-[58px]" style={a.fh ? undefined : { opacity: 0.5 }}>
            <span className="relative w-14 h-14 rounded-[14px] flex items-center justify-center overflow-hidden"
              style={{ backgroundColor: a.bg, ...(a.fh ? { animation: 'guideGlow 1.3s ease-in-out infinite' } : {}) }}>
              {a.icon}
            </span>
            <span className={`text-[11px] leading-none whitespace-nowrap ${a.fh ? 'font-bold' : 'text-label-secondary'}`}>{a.label}</span>
            {a.fh && pointer && <Pointer />}
          </button>
        ))}
      </div>
      <div className="mt-4 rounded-[12px] px-3.5 h-11 flex items-center justify-between text-[14px] text-label-tertiary"
        style={{ backgroundColor: 'var(--bg-secondary)' }}>
        リンクをコピー<Copy size={17} />
      </div>
    </div>
  );
}

/** 例のグッズの絵（自前・権利の無いもの）。作品の色の地に、ちびキャラのアクリルスタンド */
function AcrylicArt({ small = false }: { small?: boolean }) {
  return (
    <svg viewBox="0 0 200 150" preserveAspectRatio="xMidYMid meet" width="100%" height="100%" aria-hidden>
      <defs>
        <linearGradient id="pg-bg" gradientUnits="userSpaceOnUse" x1="-60" y1="0" x2="260" y2="150">
          <stop offset="0" stopColor={COLOR} />
          <stop offset="1" stopColor="#8a5cf0" />
        </linearGradient>
        <linearGradient id="pg-shine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id="pg-plate"><rect x="68" y="14" width="64" height="104" rx="12" /></clipPath>
      </defs>
      {/* 地は枠の外まで塗る（横長・縦長の枠でも、絵は切らずに地だけ広がる） */}
      <rect x="-300" y="-200" width="800" height="550" fill="url(#pg-bg)" />
      {!small && [[24, 30], [170, 22], [36, 118], [178, 104], [150, 64], [-30, 70], [230, 50], [-20, 130], [222, 128]].map(([x, y], i) => (
        <path key={i} d={`M${x} ${y - 5}l1.6 3.4 3.4 1.6-3.4 1.6-1.6 3.4-1.6-3.4-3.4-1.6 3.4-1.6z`} fill="#fff" opacity="0.55" />
      ))}
      {/* 台座 */}
      <ellipse cx="100" cy="128" rx="40" ry="8" fill="#fff" opacity="0.45" />
      <rect x="94" y="114" width="12" height="12" rx="2" fill="#fff" opacity="0.55" />
      {/* 板 */}
      <rect x="68" y="14" width="64" height="104" rx="12" fill="#fff" fillOpacity="0.22" stroke="#fff" strokeOpacity="0.9" strokeWidth="2" />
      <g clipPath="url(#pg-plate)">
        {/* ちびキャラ: 髪・顔・体 */}
        <path d="M76 66c0-20 11-32 24-32s24 12 24 32c0 6-3 10-6 12H82c-3-2-6-6-6-12z" fill="#3b2a5c" />
        <circle cx="100" cy="64" r="17" fill="#ffe2cf" />
        <path d="M83 58c3-11 10-16 17-16s14 5 17 16c-6-4-12-6-17-6s-11 2-17 6z" fill="#3b2a5c" />
        <circle cx="93" cy="66" r="2.4" fill="#3b2a5c" />
        <circle cx="107" cy="66" r="2.4" fill="#3b2a5c" />
        <ellipse cx="89" cy="71" rx="3" ry="1.8" fill="#ff8fb1" opacity="0.7" />
        <ellipse cx="111" cy="71" rx="3" ry="1.8" fill="#ff8fb1" opacity="0.7" />
        <path d="M97 72q3 2.5 6 0" stroke="#3b2a5c" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <path d="M114 44l3 5 5 1-4 4 1 5-5-2-5 2 1-5-4-4 5-1z" fill="#ffd34d" />
        <path d="M84 112c0-16 7-26 16-26s16 10 16 26z" fill="#fff" />
        <path d="M92 90l8 8 8-8" stroke={COLOR} strokeWidth="3" fill="none" />
        {/* つやの線（横に流れる） */}
        <rect x="-40" y="0" width="30" height="150" fill="url(#pg-shine)" transform="skewX(-18)" style={small ? undefined : { animation: 'guideShine 3.2s ease-in-out 0.6s infinite' }} />
      </g>
    </svg>
  );
}

/** 詳細ページが組み上がっていく絵。並びは pages/ItemDetail.tsx と同じ */
function DetailBuild({ step, typed, price, event, end, sale, done }: {
  step: number; typed: number; price: number; event: CalendarEvent; end: Date; sale: Date; done: boolean;
}) {
  const on = (k: number) => step >= k;
  const line = '0.5px solid var(--separator)';
  const scroller = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLDivElement>(null);

  // 新しく出た段が見えるように、ついていく
  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-step="${step}"]`);
    if (!el || !scroller.current) return;
    const box = scroller.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.bottom > box.bottom - 12) scroller.current.scrollBy({ top: r.bottom - box.bottom + 24, behavior: 'smooth' });
  }, [step]);

  // 画像はばねで上から落ちてきて、少しはずんで止まる
  useLayoutEffect(() => {
    const el = imgRef.current;
    if (!el || step < S.image) return;
    if (step > S.image) { el.style.transform = ''; el.style.opacity = '1'; return; }
    const s = spring({
      from: 0, to: 1000, damping: 0.52, response: 0.5,
      onUpdate: (v) => {
        const p = v / 1000;
        el.style.opacity = String(Math.min(1, p * 2.5));
        el.style.transform = `translateY(${(1 - p) * -70}px) scale(${0.86 + 0.14 * p}) rotate(${(1 - p) * -5}deg)`;
      },
    });
    return () => { s.stop(); };
  }, [step >= S.image]); // eslint-disable-line react-hooks/exhaustive-deps

  const pop = (k: number, delay = 0) => (on(k) ? { animation: `guidePop 0.42s cubic-bezier(0.34,1.56,0.64,1) ${delay}ms both` } : { opacity: 0 });
  const rise = (k: number, delay = 0) => (on(k) ? { animation: `slideUpIn 0.36s cubic-bezier(0.2,0.9,0.3,1.2) ${delay}ms both` } : { opacity: 0 });
  // まだの所は薄い灰色の型（場所を取っておく。型から中身に入れ替わる）
  const ghost = (k: number, cls: string) => !on(k) && <span className={`absolute inset-0 rounded-[8px] ${cls}`} style={{ backgroundColor: 'var(--fill-tertiary)' }} />;
  const tabs = ['詳細', 'リンク', '在庫情報', 'Contributors'];

  return (
    <div className="absolute inset-0 flex flex-col" style={{ backgroundColor: 'var(--bg-primary)', animation: 'fadeIn 0.2s both' }}>
      <div className="flex items-center h-11 px-1.5 flex-shrink-0">
        <span className="p-2 text-label-secondary"><ArrowLeft size={20} /></span>
      </div>
      <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto pb-16" style={{ scrollbarWidth: 'none' }}>
        <div className="px-4 pb-3">
          <div className="relative h-[18px] w-[150px]" data-step={S.work}>
            {ghost(S.work, '')}
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-label-secondary whitespace-nowrap" style={pop(S.work)}>
              <span>{WORK}</span>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: COLOR }} />
              <span>グッズ・アクスタ</span>
            </div>
          </div>
          <div className="relative mt-1.5 min-h-[56px]" data-step={S.title}>
            {!on(S.title) && <>
              <span className="block h-[20px] w-[92%] rounded-[8px] mt-1.5" style={{ backgroundColor: 'var(--fill-tertiary)' }} />
              <span className="block h-[20px] w-[55%] rounded-[8px] mt-2" style={{ backgroundColor: 'var(--fill-tertiary)' }} />
            </>}
            {on(S.title) && (
              <h1 className="text-[21px] font-extrabold leading-[1.4]">
                {TITLE.slice(0, typed)}
                {typed < TITLE.length && <span className="inline-block w-[2px] h-[1em] align-[-0.12em] ml-0.5" style={{ backgroundColor: 'var(--accent-color)', animation: 'introDot 0.7s infinite' }} />}
              </h1>
            )}
          </div>
        </div>

        <div className="px-4" data-step={S.image}>
          <div className="relative rounded-[18px] overflow-hidden" style={{ height: 176 }}>
            {!on(S.image) && <span className="absolute inset-0" style={{ backgroundColor: 'var(--fill-tertiary)' }} />}
            <div ref={imgRef} className="absolute inset-0" style={{ opacity: 0, transformOrigin: '50% 0%' }}>
              <AcrylicArt />
            </div>
          </div>
        </div>

        <div className="px-4 pt-5">
          <div className="relative flex items-end justify-between gap-3 min-h-[62px]" data-step={S.count}>
            {ghost(S.count, '')}
            <div style={pop(S.count)}>
              <div className="text-[12px] font-bold text-label-secondary">締切まで</div>
              <div className="flex items-baseline mt-0.5">
                <span className="text-[13px] font-extrabold mr-0.5">あと</span>
                <span className="num text-[46px] font-extrabold leading-[0.9]">{END_IN}</span>
                <span className="text-[15px] font-extrabold ml-0.5">日</span>
              </div>
            </div>
            <div className="num text-[28px] font-extrabold leading-none tabular-nums" style={pop(S.count, 80)}>¥{price.toLocaleString()}</div>
          </div>

          <div className="relative mt-5 min-h-[34px]" data-step={S.stepper}>
            {ghost(S.stepper, '')}
            <div style={rise(S.stepper)}><StageStepper event={event} /></div>
          </div>

          <div className="mt-5" style={{ borderTop: line, borderBottom: line }}>
            {([
              [S.row1, '〆', '予約締切', mdw(end)],
              [S.row2, '発', '発売', mdw(sale)],
            ] as const).map(([k, mark, label, value], i) => (
              <div key={label} data-step={k} className="relative flex items-center gap-2.5 min-h-[46px] py-1.5" style={{ borderTop: i ? line : undefined }}>
                <b className="inline-flex items-center justify-center w-[18px] h-[18px] rounded-[5px] text-[11px] flex-shrink-0"
                  style={{ backgroundColor: on(k) ? MARKS[mark].color : 'var(--fill-tertiary)', color: MARKS[mark].ink, ...(on(k) ? { animation: 'guideStamp 0.4s cubic-bezier(0.34,1.56,0.64,1) both' } : {}) }}>
                  {on(k) ? mark : ''}
                </b>
                <span className="w-[60px] flex-shrink-0 text-[12px] font-bold text-label-secondary" style={rise(k, 40)}>{label}</span>
                <span className="num text-[17px] font-extrabold" style={rise(k, 90)}>{value}</span>
              </div>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-around py-2.5" data-step={S.actions} style={{ borderTop: line, borderBottom: line }}>
            {[
              { icon: <Heart size={22} fill={on(S.like) ? 'var(--accent-color)' : 'none'} style={{ color: on(S.like) ? 'var(--accent-color)' : 'var(--label-secondary)' }} />, label: on(S.like) ? '1' : 'いいね', heart: true },
              { icon: <SmilePlus size={22} className="text-label-secondary" />, label: 'スタンプ' },
              { icon: on(S.like) ? <BellRing size={22} style={{ color: 'var(--accent-color)' }} /> : <Bell size={22} className="text-label-secondary" />, label: on(S.like) ? '通知ON' : '通知' },
              { icon: <Share2 size={22} className="text-label-secondary" />, label: '共有' },
            ].map((a, i) => (
              <span key={i} className="relative flex flex-col items-center gap-0.5" style={pop(S.actions, i * 60)}>
                <span className="relative flex" style={a.heart && on(S.like) ? { animation: 'countPop 0.4s ease' } : undefined}>
                  {a.icon}
                  {a.heart && on(S.like) && <Burst />}
                </span>
                <span className="text-[10px] text-label-tertiary leading-none">{a.label}</span>
              </span>
            ))}
          </div>

          <div className="mt-7 flex items-end gap-5" data-step={S.tabs} style={{ borderBottom: line }}>
            {tabs.map((t, i) => (
              <span key={t} className="relative pb-2 pt-1 text-[15px] font-extrabold whitespace-nowrap"
                style={{ color: i === 0 ? 'var(--label-primary)' : 'var(--label-tertiary)', ...rise(S.tabs, i * 70) }}>
                {t}
                {i === 0 && on(S.tabs) && (
                  <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full"
                    style={{ backgroundColor: 'var(--label-primary)', transformOrigin: 'left', animation: 'guideLine 0.4s cubic-bezier(0.2,0.9,0.3,1) 0.32s both' }} />
                )}
              </span>
            ))}
          </div>
          <p className="text-[14px] leading-relaxed mt-4" style={rise(S.tabs, 380)}>
            全6種のランダム。予約は公式通販で受付中。
          </p>
        </div>
      </div>

      {/* 最後に、カレンダーに入ったことを下から */}
      {done && (
        <div className="absolute inset-x-0 bottom-3 flex justify-center pointer-events-none">
          <span className="flex items-center gap-1.5 px-4 h-10 rounded-full text-[14px] font-bold shadow-float"
            style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'toastIn 0.42s cubic-bezier(0.34,1.4,0.64,1) both' }}>
            <CalendarCheck size={17} />カレンダーに入りました
          </span>
        </div>
      )}
    </div>
  );
}

/** ♡ のまわりにはじける粒 */
function Burst() {
  const n = 8;
  return (
    <span aria-hidden className="absolute left-1/2 top-1/2 pointer-events-none">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return (
          <span key={i} className="absolute w-[6px] h-[6px] rounded-full"
            style={{
              backgroundColor: i % 2 ? 'var(--accent-color)' : '#ffd34d',
              ['--ptx' as string]: `${Math.cos(a) * 26}px`, ['--pty' as string]: `${Math.sin(a) * 26}px`,
              animation: 'particleBurst 0.6s ease-out both',
            }} />
        );
      })}
    </span>
  );
}
