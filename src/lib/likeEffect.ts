// いいねの瞬間の演出。Nothing OS風の細線が連鎖しながら放射し、
// カレンダータブへサーキット状のライン＋光点が走って「どこに追加されたか」を同時に教える。
// React stateを使わず document.body に直接描画して自動削除する（どのカードからでも1関数で呼べる）。
// 2026-12-17: シート・新着のカードの外では、線の代わりに予定の絵がカレンダーへ飛び込む（lib/likeFly.ts）。

import { haptic } from './haptics';
import { likeFly } from './likeFly';
import { onLikeFail } from './likeQueue';

const SVG_NS = 'http://www.w3.org/2000/svg';

function accentColor(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--accent-color').trim() || '#FBBF00';
}

/** いいねON時に呼ぶ。el はハートボタン要素、eventId は sendLike に渡す予定の id（保存できなかった時に止める）。 */
export function likeEffect(el: HTMLElement, eventId: string): void {
  try {
    haptic.light(); // 各ページの haptic.select(selectionStart) は無振動なので、実振動はここで鳴らす
    // シート・新着のカードの中では、下のタブが隠れているので今までどおり線で（カードは自分で右へ飛ぶ）。
    // それ以外では、線の代わりに予定の絵がカレンダーへ飛び込む（lib/likeFly.ts）
    const inDialog = !!el.closest('[role="dialog"]');
    if (!inDialog) likeFly(el, eventId);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    run(r.left + r.width / 2, r.top + r.height / 2, inDialog ? eventId : null);
  } catch { /* 演出はベストエフォート。失敗してもいいね自体は成立する */ }
}

/** lineFor: カレンダーへ線を走らせる予定の id（絵を飛ばす時は null） */
function run(cx: number, cy: number, lineFor: string | null): void {
  // viewBox を viewport サイズで明示し、パス座標(px)と画面座標を確実に1:1にする
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  svg.setAttribute('width', `${vw}`);
  svg.setAttribute('height', `${vh}`);
  svg.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:99999;';
  document.body.appendChild(svg);
  const color = accentColor();

  // ① 放射する線連鎖（6方向・各線は途中で1〜2回折れて連鎖する）
  for (let i = 0; i < 6; i++) {
    let a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
    let x = cx + Math.cos(a) * 10;
    let y = cy + Math.sin(a) * 10;
    let d = `M ${x.toFixed(1)} ${y.toFixed(1)}`;
    const segs = 2 + (Math.random() < 0.5 ? 1 : 0);
    for (let s = 0; s < segs; s++) {
      const len = 12 + Math.random() * 14;
      x += Math.cos(a) * len;
      y += Math.sin(a) * len;
      d += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
      a += (Math.random() < 0.5 ? 1 : -1) * (Math.PI / 4) * (0.5 + Math.random() * 0.8);
    }
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', color);
    p.setAttribute('stroke-width', '1.5');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(p);
    const L = p.getTotalLength();
    // 先端が描かれながら根元が消える＝線が「走り抜ける」
    p.style.strokeDasharray = `${L} ${L}`;
    p.animate(
      [{ strokeDashoffset: `${L}` }, { strokeDashoffset: `${-L}` }],
      { duration: 480, delay: i * 22, easing: 'cubic-bezier(0.22,1,0.36,1)', fill: 'both' },
    );
  }

  // ② 中心リング（タップ点の確認）。transform ではなく r 自体をアニメーションさせる
  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', `${cx}`);
  ring.setAttribute('cy', `${cy}`);
  ring.setAttribute('r', '4');
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', color);
  ring.setAttribute('stroke-width', '1.5');
  svg.appendChild(ring);
  ring.animate(
    [
      { r: '4px', opacity: 0.9 },
      { r: '20px', opacity: 0 },
    ],
    { duration: 420, easing: 'ease-out', fill: 'both' },
  );

  // ③ カレンダータブへのサーキットライン（直角に折れて走る）＋光点＋到着でタブが弾む。
  // タブが無い画面（詳細ページ等）でも、タブがあるべき位置へ線を走らせてミニカレンダーを出す
  // （「いいね＝カレンダーに追加」の教育を全画面で一貫させる）。
  const tab = document.querySelector<HTMLElement>('[data-nav-cal]');
  const tr = tab?.getBoundingClientRect();
  if (lineFor !== null) {
    let arrive: ReturnType<typeof setTimeout> | undefined;
    onLikeFail(lineFor, 1100, () => { clearTimeout(arrive); svg.remove(); });
    let tx: number, ty: number;
    if (tab && tr && tr.width > 0) {
      tx = tr.left + tr.width / 2;
      ty = tr.top + 8;
    } else {
      // BottomNav のレイアウト（max-w-app=480px 中央寄せ・5等分の4列目）からタブ位置を再現
      const navW = Math.min(vw, 480);
      tx = (vw - navW) / 2 + navW * 0.7;
      ty = vh - 44;
    }
    const my = ty - 26; // タブ手前で水平に曲がる高さ
    const d = `M ${cx} ${cy} L ${cx} ${my} L ${tx} ${my} L ${tx} ${ty}`;
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', color);
    p.setAttribute('stroke-width', '2');
    p.setAttribute('stroke-linejoin', 'round');
    p.setAttribute('stroke-linecap', 'round');
    svg.appendChild(p);
    const L = p.getTotalLength();
    const seg = Math.max(40, L * 0.22); // 走るパルスの長さ
    p.style.strokeDasharray = `${seg} ${L}`;
    p.animate(
      [{ strokeDashoffset: `${seg}` }, { strokeDashoffset: `${-L}` }],
      { duration: 520, delay: 60, easing: 'cubic-bezier(0.4,0,0.2,1)', fill: 'both' },
    );

    // 光点: SMIL の animateMotion でパス上を走らせる（座標系の食い違いが起きない）。
    // begin は文書タイムライン基準の絶対時刻なので "0.06s" 固定だと常に過去＝走らない。
    // begin="indefinite" にして挿入後に beginElementAt で相対開始する。
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('r', '3');
    dot.setAttribute('fill', color);
    dot.setAttribute('opacity', '0');
    const motion = document.createElementNS(SVG_NS, 'animateMotion');
    motion.setAttribute('path', d);
    motion.setAttribute('dur', '0.52s');
    motion.setAttribute('begin', 'indefinite');
    motion.setAttribute('fill', 'freeze');
    motion.setAttribute('keySplines', '0.4 0 0.2 1');
    motion.setAttribute('keyTimes', '0;1');
    motion.setAttribute('calcMode', 'spline');
    dot.appendChild(motion);
    svg.appendChild(dot);
    try { (motion as SVGAnimateMotionElement & { beginElementAt: (t: number) => void }).beginElementAt(0.06); } catch { /* SMIL非対応環境では光点なし */ }
    dot.animate(
      [
        { opacity: 0 },
        { opacity: 1, offset: 0.15 },
        { opacity: 1, offset: 0.85 },
        { opacity: 0 },
      ],
      { duration: 520, delay: 60, fill: 'both' },
    );

    if (tab && tr && tr.width > 0) {
      // 到着でタブが弾む
      arrive = setTimeout(() => {
        tab.animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }],
          { duration: 300, easing: 'cubic-bezier(0.34,1.56,0.64,1)' },
        );
      }, 500);
    } else {
      // タブが無い画面: 到着点にミニカレンダーをポップさせて「カレンダーに入った」ことを示す
      const g = document.createElementNS(SVG_NS, 'g');
      const box = document.createElementNS(SVG_NS, 'rect');
      box.setAttribute('x', `${tx - 9}`); box.setAttribute('y', `${ty - 7}`);
      box.setAttribute('width', '18'); box.setAttribute('height', '16');
      box.setAttribute('rx', '3');
      box.setAttribute('fill', 'none'); box.setAttribute('stroke', color); box.setAttribute('stroke-width', '1.8');
      const top = document.createElementNS(SVG_NS, 'line');
      top.setAttribute('x1', `${tx - 9}`); top.setAttribute('y1', `${ty - 2.5}`);
      top.setAttribute('x2', `${tx + 9}`); top.setAttribute('y2', `${ty - 2.5}`);
      top.setAttribute('stroke', color); top.setAttribute('stroke-width', '1.4');
      for (const dx of [-4.5, 4.5]) {
        const pin = document.createElementNS(SVG_NS, 'line');
        pin.setAttribute('x1', `${tx + dx}`); pin.setAttribute('y1', `${ty - 10}`);
        pin.setAttribute('x2', `${tx + dx}`); pin.setAttribute('y2', `${ty - 6}`);
        pin.setAttribute('stroke', color); pin.setAttribute('stroke-width', '1.8'); pin.setAttribute('stroke-linecap', 'round');
        g.appendChild(pin);
      }
      g.appendChild(box); g.appendChild(top);
      g.style.transformOrigin = `${tx}px ${ty}px`;
      svg.appendChild(g);
      g.animate(
        [
          { opacity: 0, transform: 'scale(0.4)' },
          { opacity: 1, transform: 'scale(1.15)', offset: 0.55 },
          { opacity: 1, transform: 'scale(1)', offset: 0.75 },
          { opacity: 0, transform: 'scale(1)' },
        ],
        { duration: 560, delay: 480, easing: 'cubic-bezier(0.34,1.56,0.64,1)', fill: 'both' },
      );
    }
  }

  setTimeout(() => svg.remove(), 1100);
}
