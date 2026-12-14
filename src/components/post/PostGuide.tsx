import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Link2, CalendarCheck } from 'lucide-react';
import PostBuildCard from './PostBuildCard';
import type { PartialEvent } from '../../lib/partialEvents';
import { haptic } from '../../lib/haptics';
import { useBackToClose } from '../../lib/backStack';

// 初めて下の「＋」を押したときに出す、投稿の案内（2026-12-16 柴野。今使っている人にも1回出す）。
// 例のポストで「貼る → 予定のカードができる」を1回やってもらう。通信はしない（ここで作るカードは絵。
// 本物の投稿画面と同じ部品 PostBuildCard を、決めた順に埋めていくだけ）ので、電波が悪くても同じ速さで見られる。
// 見たかどうかは端末に覚える。閉じても「見た」にする（もう一度は出さない）。

const SEEN_KEY = 'fan_post_guide_seen';
export function postGuideSeen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
}
function markSeen(): void {
  try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* 覚えられなければ次も出る */ }
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const after = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };

// 例の予定。日付はいつ見ても先になるように、今日から数える（文面とカードで同じ日を使う）
const TITLE = 'でふぉめトレーディングアクリルスタンド';
const WORK = '呪術廻戦';
function sample(): { text: string; steps: PartialEvent[] } {
  const end = after(12), sale = after(58);
  const md = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日`;
  const base: PartialEvent = { work: WORK, category: 'アクスタ' };
  const full: PartialEvent = { ...base, title: TITLE };
  return {
    text: `【予約受付中】\n${WORK} ${TITLE}\n${md(end)}まで受付／${md(sale)}発売\n価格 880円(税込)`,
    steps: [
      full,
      { ...full, date: ymd(sale) },
      { ...full, date: ymd(sale), isOrderMade: true, preorderEnd: ymd(end) },
      { ...full, date: ymd(sale), isOrderMade: true, preorderEnd: ymd(end), price: 880 },
    ],
  };
}

type Stage = 'intro' | 'paste' | 'build' | 'done';

export default function PostGuide({ onStart, onClose }: { onStart: () => void; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>('intro');
  const [event, setEvent] = useState<PartialEvent>({});
  const data = useRef(sample()).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);
  useEffect(() => { markSeen(); }, []);
  useBackToClose(true, onClose);

  const later = (ms: number, fn: () => void) => { timers.current.push(setTimeout(fn, ms)); };
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const play = () => {
    if (stage !== 'intro') return;
    haptic.select();
    if (reduce) { setEvent(data.steps[data.steps.length - 1]); setStage('done'); return; }
    setStage('paste');
    // リンクが欄に入る → カードの枠が出る → 作品・名前（1文字ずつ）→ 日付 → 締切 → 値段
    let t = 520;
    later(t, () => { setStage('build'); setEvent({}); });
    t += 420;
    later(t, () => setEvent({ work: WORK, category: 'アクスタ' }));
    t += 180;
    for (let i = 1; i <= TITLE.length; i++) {
      const n = i;
      later(t + n * 34, () => setEvent({ work: WORK, category: 'アクスタ', title: TITLE.slice(0, n) }));
    }
    t += TITLE.length * 34 + 260;
    data.steps.slice(1).forEach((s, i) => later(t + i * 340, () => { setEvent(s); haptic.select(); }));
    t += (data.steps.length - 1) * 340 + 240;
    later(t, () => { setStage('done'); haptic.success(); });
  };

  const building = stage === 'build' || stage === 'done';
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="投稿のしかた" className="fixed inset-0 z-[300] flex justify-center"
      style={{ backgroundColor: 'var(--bg-primary)', animation: 'slideUpPanel 0.32s cubic-bezier(0.32,0.72,0,1) both' }}>
      <div className="w-full max-w-app flex flex-col px-5" style={{ paddingTop: 'calc(var(--sat) + 8px)', paddingBottom: 'max(20px, var(--sab))' }}>
        <div className="flex justify-end">
          <button onClick={() => { haptic.select(); onClose(); }} aria-label="閉じる" className="pressable tap-44 p-1 -mr-1 text-label-secondary"><X size={22} /></button>
        </div>

        <h2 key={stage === 'done' ? 'd' : 'i'} className="text-[24px] font-extrabold leading-snug mt-1" style={{ animation: 'fadeIn 0.3s both' }}>
          {stage === 'done' ? '予定になりました' : <>Xのリンクを<br />貼るだけ</>}
        </h2>

        <div className="flex-1 min-h-0 overflow-y-auto mt-5 -mx-1 px-1" style={{ scrollbarWidth: 'none' }}>
          {/* 例のポスト。押したら小さくなって、下のリンクの欄に入る */}
          {!building && (
            <div className="rounded-[16px] p-3.5"
              style={{
                backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--separator, rgba(128,128,128,0.2))',
                transformOrigin: '50% 100%', transition: 'transform 0.45s cubic-bezier(0.5,0,0.2,1), opacity 0.45s',
                ...(stage === 'paste' ? { transform: 'translateY(46px) scale(0.5)', opacity: 0 } : {}),
              }}>
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-full flex items-center justify-center text-[13px] font-black" style={{ backgroundColor: 'var(--fill-tertiary)' }}>𝕏</span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold leading-tight">グッズ情報（例）</span>
                  <span className="block text-[11px] text-label-tertiary leading-tight">@example_goods</span>
                </span>
              </div>
              <p className="text-[13px] leading-relaxed whitespace-pre-line mt-2">{data.text}</p>
            </div>
          )}

          {/* リンクの欄。入ったら色が付く */}
          <div className="flex items-center gap-2 rounded-full px-3.5 h-11 mt-3"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: `1px solid ${stage === 'intro' ? 'var(--separator, rgba(128,128,128,0.2))' : 'var(--accent-color)'}`,
              transition: 'border-color 0.3s 0.3s',
            }}>
            <Link2 size={16} className="flex-shrink-0" style={{ color: stage === 'intro' ? 'var(--label-tertiary)' : 'var(--accent-text)' }} />
            <span className="text-[13px] truncate" style={{ color: stage === 'intro' ? 'var(--label-tertiary)' : 'var(--label-primary)' }}>
              {stage === 'intro' ? 'ポストのリンク' : 'x.com/example_goods/status/1846…'}
            </span>
          </div>

          {building && (
            <div className="mt-3" style={{ animation: 'slideUpIn 0.35s cubic-bezier(0.2,0.9,0.3,1.2) both' }}>
              <PostBuildCard image={null} event={event} phase={stage === 'done' ? 'done' : 'ai'} goods={stage === 'done' ? true : undefined} />
            </div>
          )}
          {stage === 'done' && (
            <p className="flex items-center justify-center gap-1.5 text-[13px] font-semibold mt-4" style={{ color: 'var(--accent-text)', animation: 'slideUpIn 0.35s 0.15s both' }}>
              <CalendarCheck size={16} />あなたのカレンダーにも入ります
            </p>
          )}
        </div>

        <button onClick={() => { if (stage === 'intro') play(); else if (stage === 'done') { haptic.select(); onStart(); } }}
          disabled={stage === 'paste' || stage === 'build'}
          className="pressable w-full mt-4 py-3.5 rounded-full text-[16px] font-bold"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', opacity: stage === 'paste' || stage === 'build' ? 0.35 : 1, transition: 'opacity 0.25s' }}>
          {stage === 'done' ? '投稿をはじめる' : '貼ってみる'}
        </button>
      </div>
    </div>,
    document.body,
  );
}
