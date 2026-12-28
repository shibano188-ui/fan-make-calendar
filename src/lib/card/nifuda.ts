import { outline, type Face } from './fonts';
import type { NifudaInk } from './palettes';
import type { CardItem, CardPhoto, DayArt, OshiArt, WorksArt } from './types';

// 刷り方「荷札」。1枚は「紙」と「インク2色」。A=大きな字の版、B=細かい字と写真の版。重なりが3色目になる。
// canvas 2D だけで刷る（SVG・フィルタは使わない。iOS では効かない）。字は輪郭で描くので、どの端末でも同じ形になる。
// 試作（type-src/c/suri.js）を移したもの

/** 飾りと刷りムラの強さ。ここだけで調整する。試作のままに戻すなら NIFUDA_TONE に LOUD を入れる */
export type Tone = {
  /** 四隅の三角 */ corner: boolean;
  /** 白抜きの箱（推しポイント・今月・推し・曜日・ならべるの帯・載せる物の券の塗り）。無い時は罫線も細い1本になる */ boxes: boolean;
  /** ふちのゆらぎ */ rough: number;
  /** 紙のざらつき（粒） */ grain: number;
  /** 濃さのむら */ cloud: number;
  /** 日付の丸い判の大きさ */ stamp: number;
};
export const LOUD: Tone = { corner: true, boxes: true, rough: 1, grain: 1, cloud: 1, stamp: 1 };
export const QUIET: Tone = { corner: false, boxes: false, rough: .5, grain: .5, cloud: .45, stamp: .78 };
export const NIFUDA_TONE: Tone = QUIET;

const W = 1080, H = 1350;
type F = 'big' | 'num' | 'txt';
const CHAIN: Record<F, Face[]> = { big: ['dela', 'kaisei'], num: ['gravitas', 'kaisei'], txt: ['kaisei', 'dela'] };
type O = { cut?: boolean; line?: number; hi?: number; lo?: number; ax?: number; ay?: number; ref?: string; one?: boolean; f?: F };
type G = CanvasRenderingContext2D;

const mk = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const ctx = (c: HTMLCanvasElement, read = false): G => c.getContext('2d', read ? { willReadFrequently: true } : undefined)!;
const rnd = (seed: number) => { let s = seed; return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };

// ── 字。輪郭を 1字=200 の大きさで持っておき、描く時に伸ばす
type Ch = { p: Path2D; l: number; r: number; t: number; b: number; adv: number };
const U = 200;
let chars = new Map<string, Ch>();
/** 書体が増えた時に、代わりの字で覚えた形を捨てる */
export const forgetChars = () => { chars = new Map(); inks = new Map(); };
function charOf(f: F, c: string): Ch {
  const key = f + c, hit = chars.get(key); if (hit) return hit;
  const o = outline(CHAIN[f], c), k = o.k * U / 1000, p = new Path2D(); let l = 1e9, r = -1e9, t = 1e9, b = -1e9;
  for (const { command, args } of o.cmds) {
    const a = args.map((v, i) => (i % 2 ? -v : v) * k);
    for (let i = 0; i < a.length; i += 2) { l = Math.min(l, a[i]); r = Math.max(r, a[i]); t = Math.min(t, a[i + 1]); b = Math.max(b, a[i + 1]); }
    if (command === 'moveTo') p.moveTo(a[0], a[1]); else if (command === 'lineTo') p.lineTo(a[0], a[1]);
    else if (command === 'quadraticCurveTo') p.quadraticCurveTo(a[0], a[1], a[2], a[3]);
    else if (command === 'bezierCurveTo') p.bezierCurveTo(a[0], a[1], a[2], a[3], a[4], a[5]); else p.closePath();
  }
  if (l > r) l = r = t = b = 0;
  const v = { p, l, r, t, b, adv: o.advance * U / 1000 }; chars.set(key, v); return v;
}
type Ink = { l: number; r: number; t: number; b: number; adv: number; run: { c: Ch; x: number }[] };
let inks = new Map<string, Ink>();
/** 字の並びの、墨の外枠。ref があれば上下はその字に合わせる */
function ink(s: string, f: F, ref?: string): Ink {
  const key = `${f}${s}|${ref ?? ''}`, hit = inks.get(key); if (hit) return hit;
  let x = 0, l = 1e9, r = -1e9, t = 1e9, b = -1e9; const run: Ink['run'] = [];
  for (const c of s) { const h = charOf(f, c); run.push({ c: h, x }); if (h.r > h.l) { l = Math.min(l, x + h.l); r = Math.max(r, x + h.r); t = Math.min(t, h.t); b = Math.max(b, h.b); } x += h.adv; }
  if (l > r) { l = 0; r = Math.max(1, x); t = -U; b = 0; }
  if (ref) { const q = ink(ref, f); t = Math.min(q.t, 0); b = q.b; }
  const v = { l, r, t, b, adv: x, run }; inks.set(key, v); return v;
}
const wide = (s: string, z: number, f: F) => ink(s, f).adv * z / U;

// ── 版。inv の間は、描く所と抜く所が逆になる（「今日」の全面刷り）
class Plate {
  c = mk(W, H); g = ctx(this.c); inv = false;
  reset(color: string, inv = false): this {
    const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, W, H);
    g.fillStyle = g.strokeStyle = color; g.lineCap = 'round'; this.inv = inv; if (inv) g.fillRect(0, 0, W, H); return this;
  }
  op(o?: O) { this.g.globalCompositeOperation = !!o?.cut !== this.inv ? 'destination-out' : 'source-over'; }
  rect(x: number, y: number, w: number, h: number, o?: O) { this.op(o); this.g.fillRect(x, y, w, h); }
  path(p: string, o: O = {}) { this.op(o); const q = new Path2D(p); if (o.line) { this.g.lineWidth = o.line; this.g.stroke(q); } else this.g.fill(q); }
  circle(x: number, y: number, r: number, o: O = {}) { this.op(o); this.g.beginPath(); this.g.arc(x, y, r, 0, 7); if (o.line) { this.g.lineWidth = o.line; this.g.stroke(); } else this.g.fill(); }
  /** 字の並びを、sx・sy 倍して (x,y) を起点に描く */
  run(i: Ink, x: number, y: number, sx: number, sy: number, o: O = {}) {
    const g = this.g; this.op(o); if (o.line) { g.lineJoin = 'round'; g.lineWidth = o.line / ((sx + sy) / 2); }
    for (const q of i.run) { g.save(); g.translate(x + q.x * sx, y); g.scale(sx, sy); if (o.line) g.stroke(q.c.p); else g.fill(q.c.p); g.restore(); }
  }
}
/** 字を枠いっぱいに伸ばす（木活字のように縦横の比を変える）。hi/lo=縦横比の上限・下限、ax/ay=余った時の寄せ。戻り値=字の左右の端 */
function fit(P: Plate, s: string, x: number, y: number, w: number, h: number, f: F, o: O = {}): [number, number] {
  const i = ink(s, f, o.ref), hi = o.hi ?? 1.9, lo = o.lo ?? .8; let sx = w / (i.r - i.l), sy = h / (i.b - i.t);
  if (sy / sx > hi) sy = sx * hi; if (sy / sx < lo) sx = sy / lo;
  if ((i.r - i.l) * sx > w) sx = w / (i.r - i.l);
  const rw = (i.r - i.l) * sx, rh = (i.b - i.t) * sy, tx = x + (w - rw) * (o.ax ?? 0) - i.l * sx, ty = y + (h - rh) * (o.ay ?? .5) - i.t * sy;
  P.run(i, tx, ty, sx, sy, o); return [tx + i.l * sx, tx + i.r * sx];
}
function text(P: Plate, s: string, x: number, y: number, z: number, f: F, o: O & { an?: 'right' | 'center' } = {}): number {
  const i = ink(s, f), k = z / U, w = i.adv * k; P.run(i, x - (o.an === 'right' ? w : o.an === 'center' ? w / 2 : 0), y, k, k, o); return w;
}
/** 縦組み。cx=行のまん中、y=上端 */
function vert(P: Plate, s: string, cx: number, y: number, z: number, f: F, o: O = {}): number {
  const g = P.g;
  for (const ch of s) {
    if (ch === ' ') { y += z * .45; continue; }
    if (/[ー〜～\-–]/.test(ch)) { g.save(); g.translate(cx, y + z / 2); g.rotate(Math.PI / 2); text(P, ch, 0, z * .38, z, f, { ...o, an: 'center' }); g.restore(); }
    else { const sm = /[ァィゥェォッャュョぁぃぅぇぉっゃゅょ]/.test(ch), pn = /[、。]/.test(ch); text(P, ch, cx + (sm ? z * .1 : pn ? z * .6 : 0), y + z * (sm ? .79 : pn ? .3 : .88), z, f, { ...o, an: 'center' }); }
    y += z;
  }
  return y;
}

// ── 網点。rf(tx,ty)=その場所のインクの量（0〜1）
function dots(P: Plate, x: number, y: number, w: number, h: number, step: number, rf: (tx: number, ty: number) => number, ang = 45) {
  const g = P.g, a = ang * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), n = Math.ceil(Math.hypot(w, h) / 2 / step) + 1, mx = x + w / 2, my = y + h / 2;
  P.op(); g.beginPath();
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
    const px = mx + (i * c - j * s) * step, py = my + (i * s + j * c) * step; if (px < x - step / 2 || px > x + w + step / 2 || py < y || py > y + h) continue;
    const v = rf((px - x) / w, (py - y) / h); if (!(v > .012)) continue; const r = step * (v < .5 ? Math.sqrt(v / Math.PI) : .399 + (v - .5) * .66);
    g.moveTo(px + r, py); g.arc(px, py, r, 0, 6.2832);
  }
  g.fill();
}
/** 写真。小さく縮めて明るさだけを読み、明るさの幅をそろえてから網にする。mid=見える所のまん中（写真の見せたい高さをそこへ合わせる） */
function tone(photo: CardPhoto, w: number, h: number, dark: boolean, mid?: number): (tx: number, ty: number) => number {
  const cw = Math.round(w / 7), ch = Math.round(h / 7), g = ctx(mk(cw, ch), true), im = photo.image, k = Math.max(cw / im.width, ch / im.height), pw = im.width * k, ph = im.height * k;
  g.imageSmoothingQuality = 'high'; g.drawImage(im, (cw - pw) / 2, Math.min(0, Math.max(ch - ph, (mid ?? .5) * ch - (photo.at ?? .5) * ph)), pw, ph);
  const d = g.getImageData(0, 0, cw, ch).data, n = cw * ch, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = (.299 * d[i * 4] + .587 * d[i * 4 + 1] + .114 * d[i * 4 + 2]) / 255;
  const s = Float32Array.from(L).sort(), lo = s[n * .03 | 0], sp = Math.max(.12, s[n * .97 | 0] - lo), md = Math.min(.95, Math.max(.05, (s[n >> 1] - lo) / sp));
  // まん中の明るさが決まった濃さになるように曲げる（暗い写真も明るい写真も、同じくらいのインクの量に）
  const gg = Math.min(2.2, Math.max(.4, Math.log(dark ? .42 : .6) / Math.log(md))); for (let i = 0; i < n; i++) L[i] = Math.pow(Math.min(1, Math.max(0, (L[i] - lo) / sp)), gg);
  // まわりとの差を少し強める（暗い写真でも物の形が残るように）
  const R = Math.round(cw / 12), box = (src: Float32Array, len1: number, st1: number, len2: number, st2: number) => {
    const o = new Float32Array(n);
    for (let j = 0; j < len2; j++) {
      let sum = 0, q = 0; const at = (i: number) => src[j * st2 + i * st1]; for (let i = 0; i < Math.min(R, len1); i++) { sum += at(i); q++; }
      for (let i = 0; i < len1; i++) { if (i + R < len1) { sum += at(i + R); q++; } if (i - R - 1 >= 0) { sum -= at(i - R - 1); q--; } o[j * st2 + i * st1] = sum / q; }
    }
    return o;
  };
  const m = box(box(L, cw, 1, ch, cw), ch, cw, cw, 1); for (let i = 0; i < n; i++) L[i] = Math.min(1, Math.max(0, L[i] + (L[i] - m[i]) * .7));
  return (tx, ty) => {
    const x = Math.min(cw - 1.001, Math.max(0, tx * cw - .5)), y = Math.min(ch - 1.001, Math.max(0, ty * ch - .5)), a = x | 0, b = y | 0, u = x - a, v = y - b, q = b * cw + a;
    const l = (L[q] * (1 - u) + L[q + 1] * u) * (1 - v) + (L[q + cw] * (1 - u) + L[q + cw + 1] * u) * v; return dark ? l : 1 - l;
  };
}

// ── 字の割り方
const WORDS = ['アクリル', 'スタンド', 'キーホルダー', 'コレクション', 'トレーディング', 'カード', 'ポップ', 'アップ', 'ストア', 'コラボ', 'カフェ', 'クリア', 'ファイル', 'ぬいぐるみ', '缶バッジ', 'タペストリー', 'マスコット', 'フィギュア', 'ブロマイド', 'ステッカー', 'セット'];
const len = (s: string) => [...s].length;
const wl = (s: string) => [...s].reduce((a, c) => a + (/[ -~]/.test(c) ? .55 : 1), 0); // 組んだ時の幅（英数字は半分ほど）
const latin = (s: string) => /^[ -~]+$/.test(s);
function cuts(s: string): Record<number, number> {
  const c = [...s], o: Record<number, number> = {}, ty = (ch: string) => (/[ぁ-ん]/.test(ch) ? 1 : /[ァ-ヶー]/.test(ch) ? 2 : /[A-Za-z0-9]/.test(ch) ? 4 : 3);
  for (let i = 1; i < c.length; i++) {
    if (/[ーッャュョァィゥェォっゃゅょぁぃぅぇぉ、。!！?？・:：…)）」』 　]/.test(c[i]) || (c[i] === '〜' && c[i - 1] !== ' ') || c[i - 1] === '第' || (ty(c[i]) === 4 && ty(c[i - 1]) === 4)) continue;
    o[i] = /[0-9]/.test(c[i - 1]) && ty(c[i]) === 3 ? 4 : c[i - 1] === '・' ? -1.5 : /[ 　!！?？:：]/.test(c[i - 1]) ? 0 : /[のと]/.test(c[i - 1]) ? .4 : ty(c[i]) !== ty(c[i - 1]) && ty(c[i]) !== 1 ? .7 : ty(c[i]) === 2 ? 5 : 3;
  }
  for (const w of WORDS) { const p = s.indexOf(w); if (p >= 0) { for (let i = p + 1; i < p + w.length; i++) if (o[i] !== undefined) o[i] = 5; if (p) o[p] = .1; if (p + w.length < c.length) o[p + w.length] = .1; } }
  return o;
}
/** k 行に割る（行の長さがそろい、切れ目のよい所） */
function split(s: string, k: number): string[] {
  const c = [...s], n = c.length; if (k < 2 || n < 2) return [s]; const o = cuts(s), at = Object.keys(o).map(Number); let best: string[] | null = null, bs = 1e9;
  const go = (st: number, left: number, acc: string[], sc: number) => {
    if (sc >= bs) return;
    if (left === 1) { const m = [...acc, c.slice(st).join('').trim()], x = sc + Math.abs(len(m[k - 1]) - n / k) * .9; if (x < bs) { bs = x; best = m; } return; }
    for (const i of at) if (i > st && i <= n - left + 1) go(i, left - 1, [...acc, c.slice(st, i).join('').trim()], sc + Math.max(0, o[i]) + Math.abs(i - st - n / k) * .9 + Math.min(0, o[i]) * .3);
  };
  go(0, k, [], 0); return best ?? [s];
}

const KANJI = /[\u3400-\u9fff々]/;
let plates: { A: Plate; B: Plate; C: Plate; t1: Plate; t2: Plate; m: Plate } | null = null;
let grain: HTMLCanvasElement, cloud: HTMLCanvasElement, wob: number[], work: HTMLCanvasElement;
function prep() {
  const r = rnd(7), N = 256; grain = mk(N, N); const g = ctx(grain), d = g.createImageData(N, N), a = Float32Array.from({ length: N * N }, () => r());
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const x1 = (x + 1) % N, y1 = (y + 1) % N, v = (a[y * N + x] + a[y * N + x1] * .8 + a[y1 * N + x] * .8 + a[y1 * N + x1] * .5) / 3.1; d.data[(y * N + x) * 4 + 3] = 255 * Math.min(.8, Math.max(0, (v - .58) * 2.2 + .04)); }
  g.putImageData(d, 0, 0);
  cloud = mk(9, 40); const k = ctx(cloud), e = k.createImageData(9, 40); for (let i = 0; i < 360; i++) e.data[i * 4 + 3] = r() * r() * 110; k.putImageData(e, 0, 0);
  let v = 0; wob = Array.from({ length: 700 }, () => (v = v * .78 + (r() - .5) * .95)); work = mk(W, H);
  plates = { A: new Plate(), B: new Plate(), C: new Plate(), t1: new Plate(), t2: new Plate(), m: new Plate() };
}
/** 仕上げ: ふちのゆらぎ → 粒 → 濃さのむら */
function finish(P: Plate, seed: number, rough: number, gr: number, cl: number): HTMLCanvasElement {
  const g = P.g, t = ctx(work), copy = () => { t.globalCompositeOperation = 'copy'; t.drawImage(P.c, 0, 0); };
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  if (rough) {
    copy(); g.clearRect(0, 0, W, H); for (let y = 0, i = seed * 31; y < H; y += 4, i++) g.drawImage(work, 0, y, W, 4, wob[i % 700] * rough, y, W, 4);
    copy(); g.clearRect(0, 0, W, H); for (let x = 0, i = seed * 57; x < W; x += 4, i++) g.drawImage(work, x, 0, 4, H, x, wob[i % 700] * rough, 4, H);
  }
  g.globalCompositeOperation = 'destination-out'; const ox = seed * 83 % 256, oy = seed * 47 % 256;
  g.save(); g.globalAlpha = gr; g.translate(-ox, -oy); g.fillStyle = g.createPattern(grain, 'repeat')!; g.fillRect(ox, oy, W, H); g.restore();
  g.save(); g.globalAlpha = cl; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(cloud, 0, 0, 9, 40, -W * .1, -H * .05, W * 1.2, H * 1.1); g.restore(); return P.c;
}

/** 荷札を1枚刷る */
export function drawNifuda(art: OshiArt | WorksArt | DayArt, c: NifudaInk, photo: CardPhoto | null, tn: Tone = NIFUDA_TONE, seed = 0): HTMLCanvasElement {
  if (!plates) prep();
  const { A, B, C, t1, t2, m } = plates!, today = art.kind === 'day' && art.days <= 0;
  A.reset(c.a); B.reset(c.b, today); C.reset(c.c ?? c.b);
  const spot = (cc: 'ring' | 'stamp') => (c.c ? C : cc === 'ring' ? A : B); // 差し色のある組だけ、輪と判を3つめの版で刷る

  /** 字の形の中だけに網をかける（別の版に作ってから写す） */
  const inside = (P: Plate, shape: (p: Plate) => void, screen: (p: Plate) => void) => {
    const col = P.g.fillStyle as string; shape(t1.reset(col)); screen(t2.reset(col));
    t1.g.globalCompositeOperation = 'destination-in'; t1.g.drawImage(t2.c, 0, 0); P.op(); P.g.drawImage(t1.c, 0, 0);
  };
  const rule = (P: Plate, y: number, up = false) => { // 太細の2本の罫。静かな時は細い1本
    if (!tn.boxes) { P.rect(50, y + 5, 980, 4); return; }
    if (up) { P.rect(50, y, 980, 3); P.rect(50, y + 8, 980, 9); } else { P.rect(50, y, 980, 9); P.rect(50, y + 14, 980, 3); }
  };
  /** 「推し活カレンダー」＋「FanHive で検索」の欄。max=使える右端。右下の値段にぶつかる時だけ、「推し活カレンダー」を欄の上の行へ逃がす */
  const search = (P: Plate, x: number, y: number, h = 58, max = 1030) => {
    const z = h * .7, g = P.g, s = '推し活カレンダー', lw = wide(s, 40, 'txt') + 18, box = h * 1.46 + wide('FanHive', z, 'num') + z * .18 + wide('で検索', z * .94, 'txt');
    if (x + lw + box > max) { text(P, s, x, y + 1, 31, 'txt'); y += 8; } else { text(P, s, x, y + h * .74, 40, 'txt'); x += lw; }
    const cx = x + h * .62; P.circle(cx, y + h * .45, h * .19, { line: h * .085 }); P.path(`M${cx + h * .15} ${y + h * .6}L${cx + h * .31} ${y + h * .76}`, { line: h * .11 });
    let e = x + h * 1.12; e += text(P, 'FanHive', e, y + h * .74, z, 'num') + z * .18; e += text(P, 'で検索', e, y + h * .75, z * .94, 'txt') + h * .34;
    P.op(); g.lineWidth = tn.boxes ? 5 : 3; g.lineJoin = 'miter'; g.strokeRect(x + 2.5, y + 2.5, e - x - 5, h - 5);
  };
  const field = (P: Plate, s: string, x: number, y: number, w: number, h: number, z: number) => { P.rect(x, y, w, h); vert(P, s, x + w / 2, y + (h - z * len(s)) / 2, z, 'txt', { cut: true }); };
  const giant = (P: Plate, n: string, x: number, y: number, w: number, h: number, o: O = {}) => {
    const L = len(n) <= (o.one ? 9 : 5) ? [n] : split(n, wl(n) > 11 ? 3 : 2), g = h / L.length;
    L.forEach((s, i) => fit(P, s, x, y + g * i + (i ? 10 : 0), w, g - (i ? 10 : 0), o.f ?? 'big', { hi: 2.6, lo: latin(s) ? .5 : .62, ax: .5, ay: .5, ...o }));
  };
  const giantH = (n: string, max: number, one: boolean) => { if (len(n) > 5 && !one) return max * .66; const i = ink(n, 'big'); return Math.min(max, (i.b - i.t) * 1036 / (i.r - i.l) * 2.3); };
  /** 漢字の名前は太い書体だと中がつぶれる。字の縁をぐるりと細く削って、すき間を開ける（太さの感じは残す） */
  const nameMask = (n: string, x: number, y: number, w: number, h: number, o: O) => { m.reset(c.a); giant(m, n, x, y, w, h, o); if (KANJI.test(n)) giant(m, n, x, y, w, h, { ...o, cut: true, line: 9 }); return m.c; };
  const title = (P: Plate, t: string, y: number, h: number, two: boolean, o: O = {}) => {
    const L = two ? split(t, wl(t) > 22 ? 3 : 2) : [t], g = h / L.length;
    L.forEach((s, i) => fit(P, s, 50, y + g * i, 980, g - (two ? 14 : 0), 'txt', { ref: '国', hi: 1.75, lo: latin(s) ? (two ? .5 : .66) : two ? .66 : .9, ay: two ? .5 : 1, ...o }));
  };
  const head = () => {
    const R = spot('ring'); R.circle(540, 98, tn.boxes ? 80 : 64); R.circle(540, 98, tn.boxes ? 33 : 27, { cut: true });
    if (tn.corner) B.path('M0 0H138L0 138ZM1080 0H942L1080 138Z');
    B.circle(540, 98, tn.boxes ? 34 : 28); B.path('M533 98C520 60 548 30 530 -20M548 96C560 62 536 34 556 -20', { line: tn.boxes ? 7 : 5 });
  };
  const stamp = (cx: number, cy: number, d: { since: string; years: string }, k = 1) => {
    if (!d.since) return; const P = spot('stamp'), g = P.g, r = 108;
    g.save(); g.translate(cx + (1 - tn.stamp) * 40, cy); g.rotate(-8 * Math.PI / 180); g.scale(k * tn.stamp, k * tn.stamp); const ln = tn.boxes ? 7 : 6;
    P.circle(0, 0, r, { line: ln }); P.path(`M${-r * .985} -14H${r * .985}`, { line: ln - 2 });
    fit(P, d.since + '〜', -r * .72, -60, r * 1.44, 34, 'num', { ax: .5, lo: .9, ref: '0' }); fit(P, d.years, -r * .8, 2, r * 1.6, 64, 'txt', { ax: .5, ref: '国', lo: 1, hi: 1.15 }); g.restore();
  };
  /** 推しポイントの欄。幅は字数で割る */
  const points = (pts: string[], y: number, h: number) => {
    let x: number;
    if (tn.boxes) { B.rect(50, y, 136, h); fit(B, '推し', 60, y + h * .09, 116, h * .44, 'txt', { cut: true, ref: '国', lo: .6, ax: .5 }); fit(B, 'ポイント', 60, y + h * .57, 116, h * .34, 'txt', { cut: true, ref: '国', lo: .9, ax: .5 }); x = 204; }
    else { fit(B, '推し', 50, y + h * .14, 104, h * .34, 'txt', { ref: '国', lo: .6 }); fit(B, 'ポイント', 50, y + h * .56, 104, h * .27, 'txt', { ref: '国', lo: .9 }); x = 190; }
    const n = pts.map((p) => wl(p) + .9), t = n.reduce((a, b) => a + b, 0), all = 1030 - x;
    pts.forEach((p, i) => { const w = all * n[i] / t; if (i || !tn.boxes) B.rect(x - 2, y + (tn.boxes ? 0 : h * .1), tn.boxes ? 4 : 3, h * (tn.boxes ? 1 : .8)); fit(B, p, x + (i || !tn.boxes ? 22 : 4), y + h * .07, w - 44, h * .86, 'txt', { hi: 1.5, lo: 1, ref: '国' }); x += w; });
  };
  /** 半券。載せる物は3つまで。1つずつ切り離せる券にして、名前は券いっぱいの字で組む。残りの件数は細い券に */
  const stubs = (items: CardItem[], more: number, y: number, h: number) => {
    const nw = more ? 104 : 0, w = (980 - nw) / items.length, g = B.g, pr = h * .235, lw = tn.boxes ? 5 : 3;
    items.forEach((q, i) => {
      const x = 50 + w * i, st = tn.boxes ? i % 3 : 2, o: O = st === 1 ? { cut: true } : {}; if (st === 0) A.rect(x, y, w, h); if (st === 1) B.rect(x, y, w, h);
      const nm = q.name, q4 = 4 * Math.max(1, w / 327), k = Math.min(3, nm.split(' ').reduce((a, t) => a + (len(t) <= q4 * 1.25 ? 1 : Math.ceil(len(t) / q4)), 0)), L = split(nm, k), n = L.map((s) => Math.pow(Math.max(len(s), 2.2), -.55)), t = n.reduce((a, b) => a + b, 0), th = h - pr - 34; let yy = y + 18;
      L.forEach((s, j) => { const hh = th * n[j] / t; fit(B, s, x + 20, yy + 3, w - 40, hh - 6, 'txt', { ref: '国', hi: 1.7, lo: .62, ax: 0, ...o }); yy += hh; });
      const price = q.price?.replace(/円$/, '');
      if (price) { text(B, '円', x + w - 20, y + h - 22, pr * .56, 'txt', { an: 'right', ...o }); text(B, price, x + w - 24 - pr * .56, y + h - 20, pr * .86, 'num', { an: 'right', ...o }); }
      else if (q.date) text(B, q.date, x + w - 20, y + h - 20, pr * .86, 'num', { an: 'right', ...o });
    });
    if (more) { const x = 50 + w * items.length; fit(B, '+' + more, x + 14, y + h * .24, nw - 24, h * .26, 'num', { ref: '0', ax: .5, hi: 1.4, lo: .9 }); fit(B, '件', x + 22, y + h * .54, nw - 40, h * .24, 'txt', { ref: '国', ax: .5, hi: 1.2, lo: 1 }); }
    B.op(); g.lineWidth = lw; g.strokeRect(50 + lw / 2, y, 980 - lw, h);
    for (let i = 1; i < items.length + (more ? 1 : 0); i++) {
      const x = 50 + w * i; for (let yy = y + 26; yy < y + h - 18; yy += 17) { if (tn.boxes) { A.circle(x, yy, 5, { cut: true }); B.circle(x, yy, 5, { cut: true }); } else B.circle(x, yy, 2.6); }
      for (const u of [0, 1]) { const yy = y + h * u; A.circle(x, yy, 15, { cut: true }); B.circle(x, yy, 15, { cut: true }); B.path(`M${x - 13} ${yy}A13 13 0 0 ${u} ${x + 13} ${yy}`, { line: lw }); }
    }
  };

  function oshi(d: OshiArt) {
    const goods = d.goods?.items.length ? d.goods : null, name = d.oshi || d.work, work = d.oshi ? d.work : '', pts = d.points.slice(0, 3), g = !!goods;
    const top = 354, max = g ? 392 : 822; let end = g ? (pts.length ? 722 : 832) : pts.length ? 1040 : 1200;
    const foot = () => {
      if (!goods) { if (pts.length) { rule(B, 1072, true); points(pts, 1098, 126); } rule(B, 1236); search(B, 50, 1274); return; }
      if (pts.length) { rule(B, 738, true); points(pts, 760, 88); }
      stubs(goods.items.slice(0, 3), goods.more, 870, 262);
      let x = 126; if (tn.boxes) field(B, '今月', 50, 1156, 58, 88, 38); else x = 50 + text(B, '今月', 50, 1242, 54, 'txt') + 18;
      const e = fit(B, goods.total.replace(/円$/, ''), x, 1158, 640, 84, 'num', { ref: '0', hi: 1.25, lo: .95 }); text(B, '円', e[1] + 12, 1242, 54, 'txt'); search(B, 50, 1274, 54);
    };
    if (!photo) head();
    const put = (y: number, h: number, o: O) => { if (KANJI.test(name)) { A.op(); A.g.drawImage(nameMask(name, 22, y, 1036, h, o), 0, 0); } else giant(A, name, 22, y, 1036, h, o); };
    if (photo) {
      // 写真あり: 上から 写真 → 推しの名前 → 作品名。名前は上の縁だけ写真に重ね、字の中の網は薄くする（名前がひと目で読めるように）。
      // 写真は紙の上の端から敷く（自分の名前の下からだと、頭が途中で切れて見えた。2026-12-28 柴野）
      const kj = KANJI.test(name), two = wl(work) > 12, th = !work ? 0 : two ? (g ? 130 : 168) : Math.min(g ? 100 : 132, 980 / wl(work) * 1.75), gh = g ? (kj ? 190 : 170) : two ? (kj ? 285 : 250) : kj ? 318 : 270, gy = end - th - (g ? 8 : 16) - gh, y0 = 0, y1 = gy + gh * (kj ? .42 : .55);
      const f = tone(photo, W, y1 - y0, !!c.dark, (gy - y0) / 2 / (y1 - y0)), fa = (gy - y0) / (y1 - y0), q: O = { one: true, lo: .48, ax: len(name) < 2 ? 0 : .5 };
      const net = (v: number) => (P: Plate) => dots(P, 0, y0, W, y1 - y0, 11.5, (x, y) => v * f(x, y) * (y < fa ? 1 : Math.max(0, 1 - (y - fa) / (1 - fa))), 15);
      net(.66)(B);
      // 写真の上に載る物（札の輪とひも・自分の名前・丸い判）は、まわりを紙の色で抜いてから刷る
      B.circle(540, 98, tn.boxes ? 90 : 74, { cut: true }); B.path('M533 98C520 60 548 30 530 -20M548 96C560 62 536 34 556 -20', { line: 24, cut: true }); head();
      if (d.name) for (const q of [{ cut: true, line: 34 }, {}]) { const e = fit(B, d.name, 54, 158, 640, 112, 'txt', { ref: '国', hi: 1.35, lo: 1, ...q }); if (!tn.boxes) vert(B, 'の推し', e[1] + 34, 158, 38, 'txt', q); }
      if (d.since) B.circle(916 + (1 - tn.stamp) * 40, 190, 108 * .9 * tn.stamp + 12, { cut: true }); stamp(916, 190, d, .9);
      giant(B, name, 22, gy, 1036, gh, { ...q, cut: true, line: 14 }); giant(B, name, 22, gy, 1036, gh, { ...q, cut: true });
      const M = nameMask(name, 22, gy, 1036, gh, q); inside(B, (p) => p.g.drawImage(M, 0, 0), net(kj ? .2 : .3)); A.op(); A.g.drawImage(M, 0, 0);
      if (tn.boxes) { const fh = g ? 70 : 104; B.rect(42, gy - fh - 22, 74, fh + 16, { cut: true }); field(B, '推し', 50, gy - fh - 14, 58, fh, g ? 30 : 42); }
      if (work) title(B, work, end - th, th, two); foot(); return;
    }
    // 「しそ の推し」と続けて読めるように、名前の右に小さく縦に組む（推しの名前の字には重ねない）
    if (d.name) { const e = fit(B, d.name, 54, 206, 640, 122, 'txt', { ref: '国', hi: 1.35, lo: 1 }); vert(B, 'の推し', e[1] + 38, 206, 43, 'txt'); }
    stamp(906, 236, d);
    const o: O = { one: g };
    if (!work) { end = g ? end : end - 10; const h = Math.min(end - top, giantH(name, 1e4, g)); put(top + (end - top - h) / 2, h, o); foot(); return; }
    const k = len(work), wk = wl(work), one = 980 / wk * 1.75; let gy: number, gh: number, th: number, two: boolean;
    if (KANJI.test(name) || len(name) > 3) { // 込んだ名前（漢字か、4字から）: 作品名は下に置いて、縁が触れるだけにする。漢字4字も1行のまま縦に伸ばす
      const tc = g ? 6 : 16, nm = len(name) > (g ? 9 : 5) ? 1e4 : giantH(name, 1e4, true) * (KANJI.test(name) ? 1.13 : 1);
      two = wk > 12; th = two ? (g ? 150 : 236) : Math.min(g ? 108 : 190, one); gh = Math.min(end - th - top + tc, nm); th = Math.max(th, Math.min(end - top - gh + tc, two ? 300 : Math.min(250, one))); gy = end - th - gh + tc;
    } else { // カタカナの短い名前: すき間が大きいので、作品名を必ず重ねる（重なりの3色目が見せ場）
      gh = giantH(name, max, g); const o1 = Math.min(g ? 140 : k < 4 ? 290 : 216, one), room = end - (top + gh * .8); two = wk > 9 || (k > 4 && room > o1 * 1.3);
      th = Math.max(two ? (g ? 190 : 290) : o1, Math.min(room, two ? 430 : o1)); gy = top + Math.max(0, Math.min(70, end - th * .72 - (top + gh)));
    }
    put(gy, gh, o); title(B, work, end - th, th, two); foot();
  }

  /** 作品をならべる。大きな字は自分の名前 */
  function works(d: WorksArt) {
    const ts = d.works.filter(Boolean).slice(0, 5), nn = len(d.name), y1 = 1254, all = y1 - (d.name ? 620 : 380);
    // 長い題は2段に割る（1段だと字がつぶれる）
    const rs = ts.flatMap((t, i) => { const L = wl(t) > (ts.length > 3 ? 13 : ts.length > 1 ? 11 : 5) ? split(t, 2) : [t]; return L.map((s, j) => ({ s, i, last: j === L.length - 1 })); });
    const wt = rs.map((r) => Math.pow(Math.max(wl(r.s), 4), -.75)), sum = wt.reduce((a, b) => a + b, 0), hs = rs.map((r, i) => Math.min(all * wt[i] / sum, 980 / Math.max(1.4, wl(r.s)) * 2 + 30)), y0 = y1 - hs.reduce((a, b) => a + b, 0); // 作品が少なくて余る分は、名前を大きく
    head(); if (d.name) { giant(A, d.name, 22, 206, nn > 2 ? 766 : 800, y0 - 206 + (nn > 5 ? 34 : 70), { ax: 0 }); vert(B, 'の推し', 930, y0 - 222, 66, 'txt'); }
    stamp(906, 236, d); let y = y0;
    rs.forEach((r, i) => {
      const h = hs[i], hy = y + 6, hh = h - 12;
      if (tn.boxes && r.i % 2) { B.rect(50, hy, 980, hh); fit(B, r.s, 66, hy + hh * .13, 948, hh * .74, 'txt', { ref: '国', hi: 2, lo: .6, ax: .5, cut: true }); }
      else fit(B, r.s, 50, hy + (tn.boxes ? 0 : 8), 980, hh - (tn.boxes ? 0 : 18), 'txt', { ref: '国', hi: 2, lo: latin(r.s) ? .5 : tn.boxes ? .8 : .68 });
      y += h; if (!tn.boxes && r.last && i < rs.length - 1) B.rect(50, y - 3, 980, 3);
    });
    search(B, 50, 1274);
  }

  /** 日めくり。当日に近づくほど、インクを重ねる */
  function day(d: DayArt) {
    const LV: Record<number, string> = { 30: 'net', 10: 'tint', 7: 'grad', 3: 'half', 1: 'full' }, lv = today ? 'today' : photo ? 'std' : LV[d.days] ?? 'std', long = wl(d.work) > 12, n = String(d.days);
    if (!today) { // 綴じ・破り残り
      const bh = tn.boxes ? 112 : 92; B.rect(0, 0, W, bh); B.path(`M0 ${bh - 2}` + Array.from({ length: 28 }, (_, i) => `L${i * 40 + 6} ${bh + 6 + ((i * 37) % 5) * 3}L${i * 40 + 28} ${bh + 1 + ((i * 53) % 4) * 3}`).join('') + 'V80H0Z');
    }
    const cb: O = today ? {} : { cut: true }, by = tn.boxes || today ? 0 : -10; B.path(`M300 ${52 + by}H400M680 ${52 + by}H780`, { line: 10, ...cb }); text(B, 'No.' + d.no, 1030, 68 + by, 40, 'num', { an: 'right', ...cb });
    if (today) text(B, d.verb.endsWith('日') ? d.verb : d.verb + '日', 50, 72, 48, 'txt');
    if (long) split(d.work, 2).forEach((s, i) => fit(B, s, 50, 148 + i * 94, 980, 84, 'txt', { ref: '国', hi: 1.7, lo: latin(s) ? .5 : .7 })); else fit(B, d.work, 50, 150, 980, 112, 'txt', { ref: '国', hi: 1.7, lo: latin(d.work) ? .6 : .8 });
    const top = 282 + (long ? 66 : 0); rule(B, top);
    const y0 = top + 22, yb = d.word ? 912 : 1046, line = yb + (d.word ? 160 : 30), dark = /grad|half|full/.test(lv) || (!!photo && !today), x0 = dark ? 150 : 26, nh = yb - y0 - 4;
    const num = (P: Plate, o: O = {}, k = 0) => { if (today) giant(P, '今日', 22, y0 + 6, 1036, nh - 2, { hi: 2.6, ...o }); else fit(P, n, x0 + k, y0 + k, 1054 - x0, nh, 'num', { hi: 2.2, lo: .62, ax: .5, ...o }); };
    const vb = d.verb + 'まで', z = Math.min(62, (yb - y0 - 30) / (len(vb) + 3)), till = vb + ' あと';
    if (photo) {
      const inv = B.inv, yp = top + (tn.boxes ? 17 : 9), ye = line + 4; B.inv = false; B.rect(0, yp, W, ye - yp, { cut: true }); const f = tone(photo, W, ye - yp, !!c.dark); // 上の罫にぴったり付ける
      dots(B, 0, yp, W, ye - yp, 11.5, (x, y) => .66 * f(x, y), 15); num(B, { cut: true, line: 12 });
      if (!today) { const hh = z * (len(vb) + 2.45); B.rect(42, y0 + 14, 104, hh + 44, { cut: true }); if (tn.boxes) { B.rect(50, y0 + 22, 88, hh + 28); vert(B, till, 94, y0 + 36, z, 'txt', { cut: true }); } else vert(B, till, 94, y0 + 36, z, 'txt'); }
      if (d.word) { B.rect(0, yb + 6, W, line - yb - 12); fit(B, d.word, 50, yb + 24, 980, 104, 'txt', { ref: '国', hi: 1.8, lo: .8, ax: .5, cut: true }); }
      B.inv = inv;
    } else { if (!today) vert(B, till, 86, y0 + 22, z, 'txt'); if (d.word) fit(B, d.word, 50, yb + 26, 980, 112, 'txt', { ref: '国', hi: 1.8, lo: .8, ax: .5 }); }
    rule(B, line, true);
    const dy = line + 32, dh = 1240 - dy, [md, wd = ''] = d.date.split(' ');
    if (tn.boxes) { B.rect(50, dy, dh + 4, dh); fit(B, wd, 50 + dh * .12, dy + dh * .11, dh * .8, dh * .78, wd === '日' ? 'big' : 'txt', { cut: true, ax: .5 }); fit(B, md, dh + 74, dy + 6, 250, dh - 12, 'num', { ref: '0', hi: 1.2, lo: .7 }); }
    else { const e = fit(B, md, 50, dy + 6, 290, dh - 12, 'num', { ref: '0', hi: 1.2, lo: .7 }); fit(B, wd, e[1] + 16, dy + dh * .44, dh * .5, dh * .5, 'txt', { ref: '国' }); }
    let priceAt = 1030, L = d.item.includes(' ') ? d.item.split(' ') : len(d.item) > 11 || (d.price && len(d.item) > 4) ? split(d.item, 2) : [d.item];
    const price = d.price?.replace(/円$/, ''); if (L.length > 2) { const q = split(d.item, 2); L = q; }
    const k = L.length, hh = dh / k, room = price ? 984 - wide(price, 68, 'num') - 32 - 478 : 552;
    // 品名が値段にぶつかる長さなら、値段は右下（検索の欄の横）へ下ろす
    const low = !!price && L.some((s, i) => i > 0 && hh * (k - i) <= hh + 70 && wide(s, hh * 1.05, 'txt') * .86 > room), pw = price && !low ? 552 - room : 0;
    L.forEach((s, i) => fit(B, s, 478, dy + hh * i + (i ? 5 : 0), 552 - (i === k - 1 && k > 1 ? pw : 0), hh - (k > 1 ? 5 : 0), 'txt', { ref: '国', hi: k > 1 ? 1.3 : 1.75, lo: wl(s) > 12 ? .7 : 1 }));
    if (price) { const py = low ? 1330 : dy + dh - 6; if (low) priceAt = 960 - wide(price, 68, 'num'); text(B, price, 984, py, 68, 'num', { an: 'right' }); text(B, '円', 1030, py - 2, 42, 'txt', { an: 'right' }); }
    search(B, 50, 1274, 58, priceAt);
    // 大きな数字
    if (/today|std|tint|grad/.test(lv)) num(A); if (today && !photo) num(B);
    if (lv === 'net') inside(A, (p) => num(p), (p) => dots(p, 0, y0 - 10, W, nh + 20, 22, () => .6));
    if (lv === 'tint') inside(B, (p) => num(p, {}, 16), (p) => dots(p, 0, y0 - 10, W, nh + 40, 20, () => .2));
    if (lv === 'grad') inside(B, (p) => num(p), (p) => dots(p, 0, y0 - 10, W, nh + 20, 20, (_, y) => Math.max(0, 1.02 - y * 1.35)));
    if (lv === 'half') { dots(A, 0, y0, W, line - y0 + 4, 24, (x, y) => .03 + .62 * Math.min(1, Math.max(0, (x - .1) * .85 + y * .35))); num(B); }
    if (lv === 'full') { A.rect(0, 0, W, H); num(B); }
    if (!today) { // 単位の「日」
      const y = yb - 182;
      if (tn.boxes) { if (dark || lv === 'tint') B.rect(904, y - 14, 140, 200, { cut: true }); if (lv !== 'full') A.rect(918, y, 112, 172); fit(B, '日', 918, y, 112, 172, 'big', { hi: 3, ref: '日' }); }
      else { if (dark || lv === 'tint') B.rect(912, y + 24, 132, 162, { cut: true }); fit(B, '日', 926, y + 38, 104, 134, 'txt', { ref: '日', hi: 2 }); }
    }
  }

  if (art.kind === 'oshi') oshi(art); else if (art.kind === 'works') works(art); else day(art);
  const out = mk(W, H), g = ctx(out), s = seed; g.fillStyle = c.p; g.fillRect(0, 0, W, H); g.globalCompositeOperation = c.dark ? 'screen' : 'multiply';
  if (c.c && art.kind !== 'day') g.drawImage(finish(C, s % 5 + 21, .8 * tn.rough, .8 * tn.grain, tn.cloud), 2, 2);
  g.drawImage(finish(A, s % 9 + 1, tn.rough, (c.dark ? .6 : 1) * tn.grain, tn.cloud), [5, -4, 3, -6, 4][s % 5], [-3, 4, 5, -2, 3][s % 5]);
  g.drawImage(finish(B, s % 7 + 11, .8 * tn.rough, (c.dark ? .5 : .8) * tn.grain, tn.cloud), 0, 0);
  return out;
}
/** 使う字（書体を取っておくため） */
export const NIFUDA_CHARS = { big: '今日国0', num: 'FanHiveNo.0123456789,+〜', txt: '推し活カレンダーで検索のポイント円件あと今月日国+0〜' };
