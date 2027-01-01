// ♡ を押した瞬間に、その予定の小さな絵が下の「カレンダー」へ飛び込む（2026-12-17 柴野「もっと気持ちよく」
// 「いいねをどんどんして便利さを体験してもらうのが足りない」）。♡＝カレンダーに入る、を毎回目で見せる。
// likeEffect から呼ぶ（各画面の ♡ ボタンは触らない）。React の state は使わず body に直に描いて、着いたら消す。
// 全員の ♡ が通る所なので、ここで何が起きても ♡ そのものは成功のままにする（全部 try/catch・操作は一切受けない）。
// 保存できなかった ♡ は、途中でも消して着地させない（「入れられませんでした」と「+1」が同時に見えないように）

import { spring, prefersReducedMotion } from './fluid';
import { haptic } from './haptics';
import { onLikeFail } from './likeQueue';

/** 同時に飛ばす数。続けて押したときに重くしない（超えた分は飛ばさず、着地の跳ねだけ） */
const MAX_FLYING = 4;
const SIZE = 54;
let flying = 0;

type Point = { x: number; y: number };

/** カレンダーのタブの位置。タブが無い画面（詳細など）は、タブがあるはずの位置 */
function landing(): { at: Point; tab: HTMLElement | null } {
  const tab = document.querySelector<HTMLElement>('[data-nav-cal]');
  const r = tab?.getBoundingClientRect();
  // 入力中はタブが画面の下へ隠れている（visibility: hidden でも大きさはある）ので、画面の中にあるときだけ使う
  if (tab && r && r.width > 0 && r.top < window.innerHeight - 8) return { at: { x: r.left + r.width / 2, y: r.top + 20 }, tab };
  const vw = window.innerWidth;
  const navW = Math.min(vw, 480);
  return { at: { x: (vw - navW) / 2 + navW * 0.7, y: window.innerHeight - 40 }, tab: null };
}

/** ♡ ボタンの近くにある予定の絵（カード・詳細の上の絵）。見つからなければ null */
function findArt(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el;
  for (let i = 0; i < 12 && node && node !== document.body; i++) {
    const arts: NodeListOf<HTMLElement> = node.querySelectorAll<HTMLElement>('[data-fly-art]');
    if (arts.length === 1) return arts[0];
    // 絵がいくつもある所まで上がったら、そこは一覧。ほかの予定の絵を飛ばさない
    if (arts.length > 1) return null;
    node = node.parentElement;
  }
  return null;
}

/** 飛ばす絵の中身。画像があれば同じ画像（切らない・縦横比を変えない）、無ければ作品の色とアイコンの絵をそのまま写す */
function buildGhost(art: HTMLElement | null): HTMLElement {
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:0;top:0;width:${SIZE}px;height:${SIZE}px;border-radius:12px;overflow:hidden;`
    + 'pointer-events:none;z-index:99998;will-change:transform,opacity;opacity:0;'
    + 'background:var(--bg-primary,#fff);box-shadow:0 6px 18px rgba(0,0,0,0.22),0 0 0 2px var(--accent-color,#FBC000);';
  const img = art?.querySelector<HTMLImageElement>('img');
  if (img && img.complete && img.naturalWidth > 0) {
    const copy = document.createElement('img');
    copy.src = img.currentSrc || img.src;
    copy.alt = '';
    copy.decoding = 'sync';
    copy.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;';
    box.appendChild(copy);
    return box;
  }
  const drawn = art?.querySelector<HTMLElement>('[data-noimage-art]');
  const icon = drawn?.querySelector('svg');
  if (drawn && icon) {
    // 作品の色の地に、種類のアイコンだけ（詳細の大きな絵は文字も入っているので、そのまま写さない）
    box.style.background = drawn.style.background;
    box.style.display = 'flex';
    box.style.alignItems = 'center';
    box.style.justifyContent = 'center';
    const copy = icon.cloneNode(true) as SVGElement;
    copy.removeAttribute('class');
    // 形は currentColor（作品の色）で塗るので、元の色を写す。写さないと黒（暗い画面では白）になる
    copy.setAttribute('style', `width:52%;height:52%;opacity:0.95;color:${getComputedStyle(icon).color};`);
    box.appendChild(copy);
    return box;
  }
  // 絵が見つからない所（一覧の小さな行など）は ♡
  box.style.background = 'var(--accent-color,#FBC000)';
  box.style.borderRadius = '50%';
  box.style.display = 'flex';
  box.style.alignItems = 'center';
  box.style.justifyContent = 'center';
  box.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="var(--accent-on,#111)"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.300 1.500 4.050 3 5.500l7 7Z"/></svg>';
  return box;
}

/** 着地: タブが跳ねて「+1」が上へ抜ける。タブが無い画面では、その位置に小さなカレンダーを出す。返すのは「+1」を消す関数 */
function land(at: Point, tab: HTMLElement | null): () => void {
  try { haptic.select(); } catch { /* 振動しないだけ */ }
  if (tab) {
    tab.animate(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.28)' }, { transform: 'scale(0.96)' }, { transform: 'scale(1)' }],
      { duration: 420, easing: 'cubic-bezier(0.34,1.56,0.64,1)' },
    );
  }
  const wrap = document.createElement('div');
  wrap.style.cssText = `position:fixed;left:${at.x}px;top:${at.y}px;width:0;height:0;pointer-events:none;z-index:99999;`;
  if (!tab) {
    // 下のタブが無い画面。飛んだ先が分かるように、カレンダーの印を出す
    const cal = document.createElement('div');
    cal.style.cssText = 'position:absolute;left:-20px;top:-20px;width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;'
      + 'background:var(--label-primary,#111);color:var(--bg-primary,#fff);box-shadow:0 6px 18px rgba(0,0,0,0.28);';
    cal.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/></svg>';
    wrap.appendChild(cal);
    cal.animate(
      [
        { opacity: 0, transform: 'scale(0.4)' },
        { opacity: 1, transform: 'scale(1.18)', offset: 0.3 },
        { opacity: 1, transform: 'scale(1)', offset: 0.5 },
        { opacity: 1, transform: 'scale(1)', offset: 0.8 },
        { opacity: 0, transform: 'scale(0.9)' },
      ],
      { duration: 900, easing: 'ease-out', fill: 'both' },
    );
  }
  const plus = document.createElement('div');
  plus.textContent = '+1';
  plus.style.cssText = 'position:absolute;left:-18px;top:-34px;width:36px;text-align:center;font:800 14px/20px system-ui,sans-serif;border-radius:10px;'
    + 'background:var(--accent-color,#FBC000);color:var(--accent-on,#111);box-shadow:0 2px 8px rgba(0,0,0,0.18);';
  wrap.appendChild(plus);
  plus.animate(
    [
      { opacity: 0, transform: 'translateY(10px) scale(0.6)' },
      { opacity: 1, transform: 'translateY(-4px) scale(1.1)', offset: 0.25 },
      { opacity: 1, transform: 'translateY(-10px) scale(1)', offset: 0.7 },
      { opacity: 0, transform: 'translateY(-22px) scale(0.95)' },
    ],
    { duration: tab ? 760 : 900, easing: 'ease-out', fill: 'both' },
  );
  document.body.appendChild(wrap);
  setTimeout(() => wrap.remove(), 1000);
  return () => wrap.remove();
}

/** 探すで右へ払って ♡ にしたとき（押した ♡ ボタンが無い）。その予定の行から飛ばす */
export function likeFlyEvent(eventId: string): void {
  try {
    const row = document.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(eventId)}"]`);
    if (row) likeFly(row, eventId);
  } catch { /* 飛ばないだけ */ }
}

/** ♡ ボタン（el）の位置から、近くの予定の絵をカレンダーへ飛ばす。♡ を付けたときにだけ呼ぶ */
export function likeFly(el: HTMLElement, eventId: string): void {
  try {
    const { at, tab } = landing();
    let failed = false;
    let clear = () => {};
    onLikeFail(eventId, 2600, () => { failed = true; clear(); });
    // 「動きを減らす」の端末・続けて押して飛んでいる数が多いときは、飛ばさずに着地だけ
    if (prefersReducedMotion() || flying >= MAX_FLYING) { clear = land(at, tab); return; }
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const from: Point = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const ghost = buildGhost(findArt(el));
    document.body.appendChild(ghost);
    flying++;

    // 山なりの道。いったん ♡ の上へ持ち上がってから、カレンダーへ落ちる（投げ入れる感じ）。
    // ♡ がタブのほぼ真上にあるとまっすぐ落ちるだけになるので、そのときは横へふくらませる
    const dx = at.x - from.x;
    const dy = at.y - from.y;
    const lift = Math.min(190, 110 + Math.abs(dy) * 0.16);
    const side = Math.abs(dx) < 110 ? (from.x > window.innerWidth / 2 ? -1 : 1) * (110 - Math.abs(dx)) * 0.9 : 0;
    const ctrl: Point = { x: from.x + dx * 0.35 + side, y: Math.min(from.y, at.y) - lift };
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      flying = Math.max(0, flying - 1);
      ghost.remove();
      if (failed) return;
      try { clear = land(at, tab); } catch { /* 着地の絵が出ないだけ */ }
    };
    // ばねは 0〜1000 で動かす（0〜1 だと、fluid の「0.1 より近づいたら止める」に当たって手前で止まる）
    const s = spring({
      from: 0, to: 1000, damping: 1, response: 0.62,
      onUpdate: (v) => {
        const p = Math.max(0, Math.min(1, v / 1000));
        // ばねは終わりがゆっくりなので、道の上の位置は後半を早める（落ちていく勢い）
        const u = p * (0.55 + 0.45 * p);
        const x = (1 - u) * (1 - u) * from.x + 2 * (1 - u) * u * ctrl.x + u * u * at.x;
        const y = (1 - u) * (1 - u) * from.y + 2 * (1 - u) * u * ctrl.y + u * u * at.y;
        // 出てすぐふくらみ、落ちながら小さくなる
        const grow = Math.min(1, p / 0.18);
        const scale = (0.35 + 0.7 * grow) * (1 - 0.55 * u * u);
        ghost.style.opacity = String(Math.min(1, p / 0.08));
        ghost.style.transform = `translate3d(${x - SIZE / 2}px, ${y - SIZE / 2}px, 0) scale(${scale.toFixed(3)})`;
        // ほぼ着いたら、ばねが止まるのを待たずに終える（最後の数 px をゆっくり進む間が間のびする）
        if (p > 0.985) { s.stop(); finish(); }
      },
      onSettle: finish,
    });
    clear = () => { s.stop(); finish(); };
    // 画面が裏に回るなどでコマが止まっても、絵を残さない
    setTimeout(() => { try { s.stop(); } catch { /* noop */ } finish(); }, 1600);
  } catch { /* 飛ばないだけ。♡ は成立している */ }
}
