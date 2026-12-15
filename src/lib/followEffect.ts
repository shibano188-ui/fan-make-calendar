// 作品をフォローした瞬間の動き（2026-12-17 柴野「使いたくなる仕掛け」「序盤にも体験できる操作に」）。
// 押したボタンに、その作品の色（カレンダーの点と同じ色）が端から満ちて引き、右上にチェックが描かれて消える。
// アプリで最初にやる操作（作品選び）なので、ここで「押すと気持ちいい」を先に知ってもらう。
// likeEffect と同じく、React の state は使わず body に直に描いて自分で消す。ボタンの大きさ・並びは変えない。
// 失敗してもフォローそのものは成立する（全部 try/catch・操作は受けない）

import { prefersReducedMotion } from './fluid';
import { buildWorkColorMap, WORK_COLORS } from './workColors';

/**
 * workId をフォローしたときに呼ぶ。el は押したボタン。
 * 押したあとにボタンが消える所（検索の結果から選んだ等）は、画面に出た `data-follow-work="<作品のid>"` の要素で動かす。
 * どちらも無ければ何もしない
 */
export function followEffect(workId: string, el?: HTMLElement | null): void {
  try {
    if (prefersReducedMotion()) return;
    // 押した結果が画面に映ってから測る（ボタンの文字や並びが変わるため）
    requestAnimationFrame(() => requestAnimationFrame(() => { try { run(workId, el ?? null); } catch { /* 動かないだけ */ } }));
  } catch { /* 動かないだけ */ }
}

function run(workId: string, el: HTMLElement | null): void {
  const target = el && el.isConnected ? el : document.querySelector<HTMLElement>(`[data-follow-work="${CSS.escape(workId)}"]`);
  if (!target) return;
  const r = target.getBoundingClientRect();
  if (!r.width || !r.height || r.bottom < 0 || r.top > window.innerHeight) return;
  // 色はここで決めて覚える（まだ色の無い作品は、カレンダーを開いたときと同じ決め方で割り当てる）。
  // フォローのときに見た色が、そのままカレンダーの点の色になる
  const color = buildWorkColorMap([{ id: workId }]).get(workId) ?? WORK_COLORS[0];

  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`
    + `border-radius:${getComputedStyle(target).borderRadius || '999px'};overflow:hidden;pointer-events:none;z-index:99998;`;
  // 色は左の端から丸くひろがって、ボタンを満たしてから引く
  const d = Math.hypot(r.width, r.height) * 2;
  const wave = document.createElement('div');
  wave.style.cssText = `position:absolute;left:${-d / 2}px;top:${r.height / 2 - d / 2}px;width:${d}px;height:${d}px;border-radius:50%;background:${color};will-change:transform,opacity;`;
  box.appendChild(wave);
  wave.animate(
    [
      { transform: 'scale(0.05)', opacity: 0.62 },
      { transform: 'scale(1)', opacity: 0.62, offset: 0.55 },
      { transform: 'scale(1)', opacity: 0 },
    ],
    { duration: 620, easing: 'cubic-bezier(0.2,0.7,0.3,1)', fill: 'both' },
  );

  // 右上のチェック。丸が出て、線が描かれて、消える
  const badge = document.createElement('div');
  badge.style.cssText = `position:fixed;left:${r.right - 13}px;top:${r.top - 7}px;width:20px;height:20px;border-radius:50%;pointer-events:none;z-index:99999;`
    + `background:${color};box-shadow:0 0 0 2px var(--bg-primary,#fff),0 2px 6px rgba(0,0,0,0.18);display:flex;align-items:center;justify-content:center;will-change:transform,opacity;`;
  badge.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 6.4l2.4 2.4 4.8-5.4" stroke-dasharray="11" stroke-dashoffset="11"/></svg>';
  badge.animate(
    [
      { transform: 'scale(0)', opacity: 0 },
      { transform: 'scale(1.18)', opacity: 1, offset: 0.2 },
      { transform: 'scale(1)', opacity: 1, offset: 0.32 },
      { transform: 'scale(1)', opacity: 1, offset: 0.8 },
      { transform: 'scale(0.8)', opacity: 0 },
    ],
    { duration: 1000, delay: 160, easing: 'ease-out', fill: 'both' },
  );
  badge.querySelector('path')?.animate([{ strokeDashoffset: 11 }, { strokeDashoffset: 0 }], { duration: 240, delay: 300, easing: 'ease-out', fill: 'both' });

  document.body.appendChild(box);
  document.body.appendChild(badge);
  setTimeout(() => { box.remove(); badge.remove(); }, 1250);
}
