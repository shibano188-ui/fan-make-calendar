import type { Paths } from 'clipper-lib';
import { fontBytes, hasGlyph, missing, outline, ready, tidy, type Face } from './fonts';
import { S, union } from './geom';
import { makeLetters, PAUSE } from './letters';
import { drawNifuda, forgetChars, LOUD, NIFUDA_CHARS, NIFUDA_TONE, type Tone } from './nifuda';
import { NIFUDA_INKS, TOKUDAI_INKS } from './palettes';
import { makeTokudai, type Sheet } from './tokudai';
import { CARD_H, CARD_W, type Art, type CardPhoto, type CardStyle } from './types';

// 推しカード・日めくりの絵を作る入口。書体を読む道具（fontkit）と図形の道具（clipper-lib）が重いので、
// 画面からは lib/card/index.ts を通して、使う時にだけ読む。描くのは全部端末の中（写真も外に出さない）

const clean = (a: Art): Art => {
  if (a.kind === 'day') return { ...a, work: tidy(a.work), item: tidy(a.item), word: a.word && tidy(a.word) };
  if (a.kind === 'works') return { ...a, name: tidy(a.name), works: a.works.map(tidy) };
  return { ...a, name: tidy(a.name), oshi: tidy(a.oshi), work: tidy(a.work), points: a.points.map(tidy).filter(Boolean), goods: a.goods && { ...a.goods, items: a.goods.items.map((i) => ({ ...i, name: tidy(i.name) })) } };
};
const textOf = (a: Art): string => (a.kind === 'day' ? a.work + a.item + a.verb + a.date + (a.word ?? '') + (a.price ?? '') : a.kind === 'works' ? a.name + a.works.join('') + a.years : a.name + a.oshi + a.work + a.points.join('') + a.years + (a.goods?.items.map((i) => i.name).join('') ?? ''));
/** 荷札で、いちばん太い書体を使う字 */
const bigOf = (a: Art): string => (a.kind === 'day' ? '今日' : a.kind === 'works' ? a.name : a.oshi || a.work);

let lastMiss = '';
async function nifudaReady(a: Art): Promise<void> {
  const t = textOf(a) + NIFUDA_CHARS.txt, b = bigOf(a) + NIFUDA_CHARS.big;
  await Promise.all([ready('kaisei', t), ready('dela', b), ready('gravitas', '')]);
  const m = missing(['kaisei'], t) + '/' + missing(['dela'], b); if (m !== lastMiss) { lastMiss = m; forgetChars(); }
}

/** 書体の輪郭を、図形の道具が扱う点の並びにする（曲がりは、ずれが 0.8 より小さくなる細かさで割る） */
function flatten(ch: string, wg: number): Paths {
  const o = outline(['mplus1'], ch, wg), out: Paths = []; let cur: { X: number; Y: number }[] = [], px = 0, py = 0;
  const add = (x: number, y: number) => { cur.push({ X: Math.round(x * o.k * S), Y: Math.round(-y * o.k * S) }); px = x; py = y; };
  const flush = () => { if (cur.length > 2) out.push(cur); cur = []; };
  for (const { command: c, args: a } of o.cmds) {
    if (c === 'moveTo') { flush(); add(a[0], a[1]); } else if (c === 'lineTo') add(a[0], a[1]);
    else if (c === 'quadraticCurveTo') {
      const [x1, y1, x2, y2] = a, sx = px, sy = py, n = Math.max(1, Math.min(14, Math.ceil(Math.sqrt(Math.hypot(sx - 2 * x1 + x2, sy - 2 * y1 + y2) / 3.2))));
      for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; add(u * u * sx + 2 * t * u * x1 + t * t * x2, u * u * sy + 2 * t * u * y1 + t * t * y2); }
    } else if (c === 'bezierCurveTo') {
      const [x1, y1, x2, y2, x3, y3] = a, sx = px, sy = py;
      for (let i = 1; i <= 10; i++) { const t = i / 10, u = 1 - t; add(u ** 3 * sx + 3 * t * u * u * x1 + 3 * t * t * u * x2 + t ** 3 * x3, u ** 3 * sy + 3 * t * u * u * y1 + 3 * t * t * u * y2 + t ** 3 * y3); }
    } else flush();
  }
  flush();
  return union(out); // 可変の書体は部品どうしが重なっているので、1つの形にまとめる
}
let maker: { miss: string; make: ReturnType<typeof makeTokudai> } | null = null;
const sheets = new Map<string, Sheet>(); // 色や写真だけを変えた時に、組み直さない
async function tokudaiSheet(a: Art, photo: boolean): Promise<Sheet> {
  const t = textOf(a) + 'の推し活カレンダーFanHiveで検索今月件円まであとNo.日発売0123456789,+〜…'; await ready('mplus1', t);
  const miss = missing(['mplus1'], t); if (!maker || maker.miss !== miss) { maker = { miss, make: makeTokudai(makeLetters(flatten, (c) => hasGlyph('mplus1', c))) }; sheets.clear(); }
  const key = JSON.stringify([a, photo]), hit = sheets.get(key); if (hit) return hit;
  const make = maker.make; let s: Sheet | null = null;
  while (!s) {
    try { s = a.kind === 'day' ? make.day(a, photo) : a.kind === 'works' ? make.works(a) : make.oshi(a, photo); }
    catch (e) { if (e !== PAUSE) throw e; await new Promise((r) => setTimeout(r)); }
  }
  if (sheets.size > 40) sheets.delete(sheets.keys().next().value!); sheets.set(key, s); return s;
}
function toPath(g: Paths): Path2D {
  const p = new Path2D(), k = CARD_W / 540 / S;
  for (const r of g) { r.forEach((q, i) => (i ? p.lineTo(q.X * k, q.Y * k) : p.moveTo(q.X * k, q.Y * k))); p.closePath(); }
  return p;
}
function paint(s: Sheet, ink: { p: string; k: string; s: string }, photo: CardPhoto | null): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = CARD_W; c.height = CARD_H; const g = c.getContext('2d')!;
  const col = s.flip ? { paper: ink.k, main: ink.p, ink: ink.p } : { paper: ink.p, main: ink.k, ink: ink.s }; g.fillStyle = col.paper; g.fillRect(0, 0, CARD_W, CARD_H);
  for (const o of s.ops) {
    const p = toPath(o.g);
    if ('role' in o) { g.fillStyle = col[o.role]; g.fill(p); continue; }
    if (!photo) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const k = CARD_W / 540 / S; for (const r of o.g) for (const q of r) { x0 = Math.min(x0, q.X * k); x1 = Math.max(x1, q.X * k); y0 = Math.min(y0, q.Y * k); y1 = Math.max(y1, q.Y * k); }
    const im = photo.image, z = Math.max((x1 - x0) / im.width, (y1 - y0) / im.height), w = im.width * z, h = im.height * z;
    g.save(); g.clip(p); g.imageSmoothingQuality = 'high'; g.drawImage(im, x0 + (x1 - x0 - w) / 2, y0 + (y1 - y0 - h) * (photo.at ?? .5), w, h); g.restore();
  }
  return c;
}

/** 1枚を描く（1080×1350）。ink は色の組の番号 */
export async function drawCard(art: Art, style: CardStyle, ink: number, photo: CardPhoto | null = null, tone: Tone = NIFUDA_TONE): Promise<HTMLCanvasElement> {
  const a = clean(art);
  if (style === 'tokudai') return paint(await tokudaiSheet(a, !!photo && a.kind !== 'works'), TOKUDAI_INKS[ink] ?? TOKUDAI_INKS[0], photo);
  await nifudaReady(a); return drawNifuda(a, NIFUDA_INKS[ink] ?? NIFUDA_INKS[0], a.kind === 'works' ? null : photo, tone, a.kind === 'day' ? a.no : 0);
}
export { fontBytes, LOUD, type Face };
