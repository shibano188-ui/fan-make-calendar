// 書体に無い字（𠮷・ハングルなど）と、通信が無くて取れなかった字の代わり。端末の書体で1字描いて、その縁をなぞって輪郭にする。
// こうしておくと、どの字も「輪郭」として同じ道を通り、引き伸ばしや切り抜きがそのまま効く

export type Ring = [number, number][];
export type Traced = { rings: Ring[]; advance: number };
const SANS = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP",sans-serif';
const SERIF = '"Hiragino Mincho ProN","Noto Serif JP","Noto Serif CJK JP",serif';
const PX = 360, PAD = 60, N = PX + PAD * 2;
let cx: CanvasRenderingContext2D | null = null;

/** 1字の輪郭（1字=1000 の座標・下が＋・ベースラインが0） */
export function traceGlyph(ch: string, weight: number, serif = false): Traced {
  if (!cx) { const c = document.createElement('canvas'); c.width = c.height = N; cx = c.getContext('2d', { willReadFrequently: true })!; }
  const g = cx, base = PAD + PX * .88, k = 1000 / PX;
  g.clearRect(0, 0, N, N); g.fillStyle = '#000'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = `${weight} ${PX}px ${serif ? SERIF : SANS}`;
  g.fillText(ch, PAD, base);
  const advance = (g.measureText(ch).width || PX) * k, d = g.getImageData(0, 0, N, N).data, A = (x: number, y: number) => d[(y * N + x) * 4 + 3];
  // マスの辺を横切る点をつないで、字の縁をたどる（中が必ず同じ側に来る向き）
  const next = new Map<number, number>(), pos = new Map<number, [number, number]>(), T = 127.5;
  const H = (x: number, y: number) => { const id = (y * N + x) * 2, a = A(x, y), b = A(x + 1, y); if (!pos.has(id)) pos.set(id, [x + (T - a) / (b - a), y]); return id; };
  const V = (x: number, y: number) => { const id = (y * N + x) * 2 + 1, a = A(x, y), b = A(x, y + 1); if (!pos.has(id)) pos.set(id, [x, y + (T - a) / (b - a)]); return id; };
  for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) {
    const c = (A(x, y) > T ? 8 : 0) | (A(x + 1, y) > T ? 4 : 0) | (A(x + 1, y + 1) > T ? 2 : 0) | (A(x, y + 1) > T ? 1 : 0); if (!c || c === 15) continue;
    const t = () => H(x, y), b = () => H(x, y + 1), l = () => V(x, y), r = () => V(x + 1, y), go = (p: number, q: number) => next.set(p, q);
    if (c === 8) go(l(), t()); else if (c === 4) go(t(), r()); else if (c === 2) go(r(), b()); else if (c === 1) go(b(), l());
    else if (c === 12) go(l(), r()); else if (c === 6) go(t(), b()); else if (c === 3) go(r(), l()); else if (c === 9) go(b(), t());
    else if (c === 7) go(t(), l()); else if (c === 11) go(r(), t()); else if (c === 13) go(b(), r()); else if (c === 14) go(l(), b());
    else if (c === 10) { go(l(), t()); go(r(), b()); } else { go(t(), r()); go(b(), l()); }
  }
  const rings: Ring[] = [];
  while (next.size) {
    const s = next.keys().next().value as number, r: Ring = []; let p: number | undefined = s;
    while (p !== undefined && next.has(p)) { const q: number = next.get(p)!; next.delete(p); const [x, y] = pos.get(q)!; r.push([(x - PAD) * k, (y - base) * k]); p = q; }
    if (r.length > 6) rings.push(slim(r, 1.1));
  }
  return { rings, advance };
}
/** 点を間引く（まっすぐな所の点を落とす） */
function slim(r: Ring, tol: number): Ring {
  const keep = new Uint8Array(r.length), half = r.length >> 1; keep[0] = keep[half] = keep[r.length - 1] = 1;
  const st: [number, number][] = [[0, half], [half, r.length - 1]];
  while (st.length) {
    const [a, b] = st.pop()!, [ax, ay] = r[a], dx = r[b][0] - ax, dy = r[b][1] - ay, l = Math.hypot(dx, dy) || 1; let m = tol, mi = -1;
    for (let i = a + 1; i < b; i++) { const e = Math.abs((r[i][0] - ax) * dy - (r[i][1] - ay) * dx) / l; if (e > m) { m = e; mi = i; } }
    if (mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return r.filter((_, i) => keep[i]);
}
