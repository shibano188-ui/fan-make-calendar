import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useTourStep } from './OnboardingTour';
import { haptic } from '../lib/haptics';
import { ONBOARDING_KEY } from '../lib/constants';
import { loadHintsSeen, markHintsSeen, hintShownToday, markHintShownToday } from '../lib/hintsSeen';

// 場面ごとのヒント（2026-11-07 柴野）。最初の案内（OnboardingTour）は「♡・カレンダー・ベル」だけにして、
// ほかは、初めてその画面でその部品が見えたときに、小さな吹き出しで1回だけ出す。
//   ・**1日に1つだけ**（2026-12-16 柴野「連続でヒントが出るならそれはオンボーディングと同じ」）。前は「OK」で閉じると
//     同じ画面の次のヒントを続けて出していた。最初の案内を終えた日も出さない
//   ・数も絞った（前は14個。見れば分かるものは外し、気づかれていない機能と、見ても分からない操作だけ残した）
//   ・案内の途中・シートが開いているときは出さない
//   ・指している部品やそのまわり（32px）・吹き出しに触れたら、「OK」を押さなくても閉じる（教えた操作をそのまま
//     やってもらえばよい。触れた操作はそのまま部品に届く）
//   ・見たものは端末に覚える（lib/hintsSeen.ts）。今使っている人にも出す

type Hint = {
  id: string;
  /** その画面のパス。'/' で終わるものは前方一致（'/item/' は予定の詳細すべて）、それ以外は一致 */
  path: string;
  /** 指す部品。画面に見えていないときは出さない */
  find: () => Element | null;
  text: string;
};

/** 画面に実際に見えている（真ん中がほかの物に隠れていない・下のナビより上にある）最初の要素 */
const visible = (sel: string) => () => {
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.top < 0 || r.bottom > window.innerHeight - 100) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 24));
    if (hit && el.contains(hit)) return el;
  }
  return null;
};

// 上にあるものほど先に出す（同じ画面に2つ見えていたら、上の行のもの）
const HINTS: Hint[] = [
  // 最初の案内から外した説明（2026-12-16）
  { id: 'cal-personal', path: '/saved', find: visible('[data-tour="personal"]'), text: '自分だけの予定も入れられます' },
  { id: 'my-account', path: '/mypage', find: visible('[data-tour="account"]'), text: 'メールを登録すると、機種変更しても引き継げます' },
  // あるのに気づかれていない機能（アンケート 2026-12）
  { id: 'ex-birthday', path: '/explore', find: visible('[data-hint="ex-birthday"]'), text: '推しの誕生日はここに' },
  { id: 'my-notify', path: '/mypage', find: visible('[data-hint="my-notify"]'), text: '何日前に知らせるか、ここで変えられます' },
  { id: 'my-sync', path: '/mypage', find: visible('[data-hint="my-sync"]'), text: 'いつものカレンダーに予定を入れられます' },
  // 見ても分からない操作
  { id: 'ex-swipe', path: '/explore', find: visible('[data-event-id]'), text: '右へ払うと追加、左へ払うと非表示' },
];

const loadSeen = loadHintsSeen;
const markSeen = (id: string) => markHintsSeen(id);

export default function HintLayer() {
  const { pathname } = useLocation();
  const tour = useTourStep();
  const [hint, setHint] = useState<{ h: Hint; el: Element } | null>(null);
  useEffect(() => { setHint(null); }, [pathname]);

  // 出せるヒントを探す（画面に部品が見えるまで待つ）。今日もう出していたら探さない
  useEffect(() => {
    if (tour || hint) return;
    let onboarded = false;
    try { onboarded = localStorage.getItem(ONBOARDING_KEY) === '1'; } catch { /* 出さない */ }
    if (!onboarded || hintShownToday()) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      // シート・ダイアログ・案内が開いているときは待つ
      // シート・検索の候補が開いている間は出さない
      if (document.querySelector('[role="dialog"], [data-search-suggest], [data-post-nudge]') || document.body.dataset.tourStep) { timer = setTimeout(look, 1000); return; }
      const seen = loadSeen();
      const onPath = (h: Hint) => (h.path.length > 1 && h.path.endsWith('/') ? pathname.startsWith(h.path) : h.path === pathname);
      const found = HINTS.filter((h) => onPath(h) && !seen.has(h.id))
        .map((h) => ({ h, el: h.find() }))
        .find((x): x is { h: Hint; el: Element } => !!x.el);
      if (found) { markHintShownToday(); setHint(found); return; }
      timer = setTimeout(look, 1000);
    };
    // 開いてすぐは少し待つ（画面を見る間）
    timer = setTimeout(look, 900);
    return () => clearTimeout(timer);
  }, [pathname, tour, hint]);

  if (!hint || tour) return null;
  return <HintBubble key={hint.h.id} hint={hint.h} el={hint.el} onClose={() => { haptic.select(); markSeen(hint.h.id); setHint(null); }} />;
}

function HintBubble({ hint, el, onClose }: { hint: Hint; el: Element; onClose: () => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  // 部品の位置を追う。スクロールで見えなくなったら閉じる（覚えないので、次に見えたときにまた出る）
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const r = el.isConnected ? el.getBoundingClientRect() : null;
      setRect((prev) => (r && prev && Math.abs(prev.top - r.top) < 0.5 && Math.abs(prev.left - r.left) < 0.5 ? prev : r));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [el]);
  const ref = useRef<HTMLDivElement>(null);
  // 部品のまわり・吹き出しに触れたら閉じる（教えた操作をやってもらえば、OK を押さなくてよい）。
  // 触れた操作は止めない（スワイプ・長押し・タップはそのまま部品に届く）
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const PAD = 32;
    const onDown = (ev: PointerEvent) => {
      if (ref.current?.contains(ev.target as Node)) return; // 吹き出しの中は OK ボタンと同じに扱う（下で）
      const r = el.isConnected ? el.getBoundingClientRect() : null;
      if (r && ev.clientX >= r.left - PAD && ev.clientX <= r.right + PAD && ev.clientY >= r.top - PAD && ev.clientY <= r.bottom + PAD) closeRef.current();
    };
    document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    return () => document.removeEventListener('pointerdown', onDown, { capture: true });
  }, [el]);
  const [h, setH] = useState(0);
  useLayoutEffect(() => { setH(ref.current?.offsetHeight ?? 0); }, [rect === null]);
  if (!rect || rect.bottom < 0 || rect.top > window.innerHeight - 90) return null;

  const vw = window.innerWidth;
  // 部品の上に余裕があれば上、無ければ下
  const above = rect.top - h - 14 > 70;
  const top = above ? rect.top - h - 12 : rect.bottom + 12;
  const arrowX = Math.min(Math.max(rect.left + rect.width / 2, 28), vw - 28);
  return createPortal(
    <>
      {/* 指している部品の縁取り（押すのは邪魔しない） */}
      <div className="fixed pointer-events-none rounded-[12px]"
        style={{ zIndex: 240, top: rect.top - 3, left: rect.left - 3, width: rect.width + 6, height: rect.height + 6, boxShadow: '0 0 0 2px var(--accent-color)', animation: 'tourPulse 1.4s ease-out infinite' }} />
      <div ref={ref} data-hint-bubble onClick={onClose} className="fixed left-4 right-4 max-w-[360px] mx-auto rounded-[14px] pl-3.5 pr-2 py-2.5 shadow-float flex items-center gap-2"
        style={{ zIndex: 241, top, backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)', animation: 'tourBubbleIn 0.3s cubic-bezier(0.32,0.72,0,1) both' }}>
        <span className="absolute w-3 h-3 rotate-45"
          style={{ backgroundColor: 'var(--label-primary)', left: `calc(${arrowX}px - 6px - ${ref.current?.getBoundingClientRect().left ?? 16}px)`, ...(above ? { bottom: -5 } : { top: -5 }) }} />
        <p className="flex-1 text-[13px] font-semibold leading-snug">{hint.text}</p>
        <button className="pressable flex-shrink-0 px-3 h-8 rounded-full text-[13px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}
          onClick={(ev) => { ev.stopPropagation(); onClose(); }}>OK</button>
      </div>
    </>,
    document.body,
  );
}
