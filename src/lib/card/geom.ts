import C, { type IntPoint, type Paths } from 'clipper-lib';

// 字を図形として扱うための道具（刷り方「特大」）。足す・引く・太らせる・削るは clipper-lib、あとは素の計算。
// 座標は 540×675 の紙。clipper は整数しか扱えないので、中では S 倍して持つ。穴は向きが逆の輪として入っている
export type { Paths };
export const S = 100;
export type Box = [number, number, number, number]; // 左・上・右・下
export const EMPTY: Paths = [];

const { ctIntersection, ctUnion, ctDifference } = C.ClipType;
const { ptSubject, ptClip } = C.PolyType;
const NZ = C.PolyFillType.pftNonZero;

function op(type: number, a: Paths, b: Paths): Paths {
  const c = new C.Clipper(), out: Paths = [];
  c.AddPaths(a, ptSubject, true);
  if (b.length) c.AddPaths(b, ptClip, true);
  c.Execute(type, out, NZ, NZ);
  return out;
}
export const union = (...g: Paths[]): Paths => op(ctUnion, g.flat(), EMPTY);
export const inter = (a: Paths, b: Paths): Paths => (a.length && b.length ? op(ctIntersection, a, b) : EMPTY);
export const diff = (a: Paths, b: Paths): Paths => (a.length ? op(ctDifference, a, b) : EMPTY);

const pt = (x: number, y: number): IntPoint => ({ X: Math.round(x * S), Y: Math.round(y * S) });
export const poly = (pts: [number, number][]): Paths => union([pts.map(([x, y]) => pt(x, y))]);
export const rect = (x0: number, y0: number, x1: number, y1: number): Paths => (x1 <= x0 || y1 <= y0 ? EMPTY : [[pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)]]);

/** 太らせる（負なら細らせる） */
export function grow(g: Paths, d: number, join: 'miter' | 'round' = 'miter', limit = 2): Paths {
  if (!g.length || !d) return g;
  const o = new C.ClipperOffset(limit, S * .06), out: Paths = [];
  o.AddPaths(g, join === 'round' ? C.JoinType.jtRound : C.JoinType.jtMiter, C.EndType.etClosedPolygon);
  o.Execute(out, d * S);
  return C.Clipper.CleanPolygons(out, S * .025).filter((p) => p.length > 2);
}
/** 線に太さを付ける。端は切り落とし。ring=輪 */
export function stroke(line: [number, number][], r: number, join: 'miter' | 'round' = 'round', ring = false, limit = 3): Paths {
  const o = new C.ClipperOffset(limit, S * .04), out: Paths = [];
  o.AddPaths([line.map(([x, y]) => pt(x, y))], join === 'round' ? C.JoinType.jtRound : C.JoinType.jtMiter, ring ? C.EndType.etClosedLine : C.EndType.etOpenButt);
  o.Execute(out, r * S);
  return out;
}
/** 細いすき間をふさぐ */
export const closing = (g: Paths, s: number): Paths => grow(grow(g, s / 2), -s / 2);

export function area(g: Paths): number { let a = 0; for (const p of g) a += C.Clipper.Area(p); return a / (S * S); }
function length(g: Paths): number {
  let l = 0;
  for (const p of g) for (let i = 0, n = p.length; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; l += Math.hypot(a.X - b.X, a.Y - b.Y); }
  return l / S;
}
/** 線の太さのめやす */
export const thick = (g: Paths): number => (g.length ? 2 * area(g) / length(g) : 0);
export function bounds(g: Paths): Box {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of g) for (const q of p) { if (q.X < a) a = q.X; if (q.X > c) c = q.X; if (q.Y < b) b = q.Y; if (q.Y > d) d = q.Y; }
  return a === Infinity ? [0, 0, 0, 0] : [a / S, b / S, c / S, d / S];
}
export const width = (g: Paths): number => { const b = bounds(g); return b[2] - b[0]; };
export function affine(g: Paths, sx: number, sy: number, tx: number, ty: number): Paths {
  const X = tx * S, Y = ty * S;
  return g.map((p) => p.map((q) => ({ X: Math.round(q.X * sx + X), Y: Math.round(q.Y * sy + Y) })));
}
export const move = (g: Paths, x: number, y: number): Paths => affine(g, 1, 1, x, y);
export const rot90 = (g: Paths): Paths => g.map((p) => p.map((q) => ({ X: -q.Y, Y: q.X })));
export const rot180 = (g: Paths, cx: number, cy: number): Paths => affine(g, -1, -1, 2 * cx, 2 * cy);
/** 四角ぴったりに引き伸ばす */
export function fit(g: Paths, x: number, y: number, w: number, h: number): Paths {
  const [a, b, c, d] = bounds(g), sx = w / Math.max(c - a, 1e-6), sy = h / Math.max(d - b, 1e-6);
  return affine(g, sx, sy, x - a * sx, y - b * sy);
}
/** [かたまりの数, amin より大きい穴の数] */
export function topo(g: Paths, amin = 0): [number, number] {
  let n = 0, h = 0;
  for (const p of g) { const a = C.Clipper.Area(p) / (S * S); if (a > .02) n++; else if (-a > Math.max(amin, .02)) h++; }
  return [n, h];
}
/** 全部を囲む、へこみの無い形 */
export function hull(g: Paths): Paths {
  const p = g.flat().sort((a, b) => a.X - b.X || a.Y - b.Y);
  const x = (o: IntPoint, a: IntPoint, b: IntPoint) => (a.X - o.X) * (b.Y - o.Y) - (a.Y - o.Y) * (b.X - o.X);
  const half = (q: IntPoint[]) => { const r: IntPoint[] = []; for (const c of q) { while (r.length > 1 && x(r[r.length - 2], r[r.length - 1], c) <= 0) r.pop(); r.push(c); } r.pop(); return r; };
  return union([[...half(p), ...half([...p].reverse())]]);
}
/** ばらばらのかたまりに分ける（穴は持ち主のかたまりに付ける） */
export function parts(g: Paths): Paths[] {
  const outer = g.filter((p) => C.Clipper.Area(p) > 0).map((p) => [p]), holes = g.filter((p) => C.Clipper.Area(p) < 0);
  for (const h of holes) {
    const own = outer.filter((o) => { const a = bounds([o[0]]), b = bounds([h]); return a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3]; })
      .sort((a, b) => C.Clipper.Area(a[0]) - C.Clipper.Area(b[0]))[0];
    own?.push(h);
  }
  return outer;
}

// ── 字を置く場所探し。紙を q ごとのマスにして、図形の中かどうかを持つ
export type Mask = { w: number; h: number; q: number; d: Uint8Array };
export function mask(g: Paths, W: number, H: number, q: number): Mask {
  const w = Math.floor(W / q), h = Math.floor(H / q), d = new Uint8Array(w * h);
  const rows: number[][] = Array.from({ length: h }, () => []);
  for (const p of g) for (let i = 0, n = p.length; i < n; i++) {
    let a = p[i], b = p[(i + 1) % n]; if (a.Y === b.Y) continue; if (a.Y > b.Y) [a, b] = [b, a];
    const k = S * q, y0 = Math.max(0, Math.ceil(a.Y / k - .5)), y1 = Math.min(h - 1, Math.ceil(b.Y / k - .5) - 1);
    for (let y = y0; y <= y1; y++) rows[y].push((a.X + (b.X - a.X) * ((y + .5) * k - a.Y) / (b.Y - a.Y)) / k);
  }
  rows.forEach((r, y) => { r.sort((a, b) => a - b); for (let i = 0; i + 1 < r.length; i += 2) d.fill(1, y * w + Math.max(0, Math.ceil(r[i] - .5)), y * w + Math.min(w, Math.max(0, Math.ceil(r[i + 1] - .5)))); });
  return { w, h, q, d };
}
/** bw×bh の四角が丸ごと入る左上の場所。1つも無ければ null */
export function spots(m: Mask, bw: number, bh: number): Mask | null {
  const w = Math.ceil(bw / m.q), h = Math.ceil(bh / m.q), W1 = m.w + 1; if (h > m.h || w > m.w) return null;
  const sum = new Int32Array(W1 * (m.h + 1));
  for (let y = 0; y < m.h; y++) { let r = 0; for (let x = 0; x < m.w; x++) { r += m.d[y * m.w + x]; sum[(y + 1) * W1 + x + 1] = sum[y * W1 + x + 1] + r; } }
  const ow = m.w - w + 1, oh = m.h - h + 1, d = new Uint8Array(ow * oh); let any = false;
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) if (sum[(y + h) * W1 + x + w] - sum[y * W1 + x + w] - sum[(y + h) * W1 + x] + sum[y * W1 + x] === w * h) { d[y * ow + x] = 1; any = true; }
  return any ? { w: ow, h: oh, q: m.q, d } : null;
}
/** 縁からの遠さ（マスの数。外も縁とみなす） */
export function distance(m: Mask): Float32Array {
  const W = m.w + 2, H = m.h + 2, D = new Float32Array(W * H), r2 = Math.SQRT2;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.d[y * m.w + x]) D[(y + 1) * W + x + 1] = 1e6;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (D[i]) D[i] = Math.min(D[i], D[i - 1] + 1, D[i - W] + 1, D[i - W - 1] + r2, D[i - W + 1] + r2); }
  for (let y = H - 2; y > 0; y--) for (let x = W - 2; x > 0; x--) { const i = y * W + x; if (D[i]) D[i] = Math.min(D[i], D[i + 1] + 1, D[i + W] + 1, D[i + W + 1] + r2, D[i + W - 1] + r2); }
  const o = new Float32Array(m.w * m.h);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) o[y * m.w + x] = D[(y + 1) * W + x + 1];
  return o;
}
