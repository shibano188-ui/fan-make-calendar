import { create, type Font, type PathCommand } from 'fontkit';
import mplusUrl from './fonts/card-mplus1.woff2?url';
import delaUrl from './fonts/card-dela.woff2?url';
import kaiseiUrl from './fonts/card-kaisei.woff2?url';
import gravitasUrl from './fonts/card-gravitas.woff2?url';
import { traceGlyph } from './trace';

// 絵に使う書体。英数字・かな・決まり文句の漢字は自分の場所に置いた小さい書体（scripts/card-fonts.py）、
// 足りない字（ほかの漢字）だけ Google Fonts から「その字だけの書体」を取る。取った物は端末にためる。
// Google に送るのは、重複を消して並べ替えた、足りない字だけ（名前や題のままの並びは送らない）

export type Face = 'mplus1' | 'dela' | 'kaisei' | 'gravitas';
const FACES: Record<Face, { url: string; family: string | null; serif?: boolean; weight: number }> = {
  mplus1: { url: mplusUrl, family: 'M+PLUS+1:wght@100..900', weight: 800 },
  dela: { url: delaUrl, family: 'Dela+Gothic+One', weight: 900 },
  kaisei: { url: kaiseiUrl, family: 'Kaisei+Tokumin:wght@800', serif: true, weight: 800 },
  gravitas: { url: gravitasUrl, family: null, weight: 900 },
};
type Loaded = { fonts: Font[]; absent: Set<string>; bytes: number };
const faces = new Map<Face, Promise<Loaded>>();
/** 読んだ大きさ（確かめ用） */
export const fontBytes = { base: 0, extra: 0 };
/** 通信が無くて書体を取れなかった回数。増えていたら、その絵は端末の書体で代えた仮の物なので、ためない */
export const netMiss = { n: 0 };

const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/u;
const SKIP = /[\s\u1100-\u11ff\uac00-\ud7af]/; // 空白と、どの書体にも無いハングル

// ── 端末にためる（IndexedDB）。使えなければ、毎回取り直すだけ
function db(): Promise<IDBDatabase | null> {
  return new Promise((ok) => {
    try {
      const r = indexedDB.open('fanhive-card-fonts', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('parts', { keyPath: 'id' });
      r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null);
    } catch { ok(null); }
  });
}
type Part = { id: string; face: Face; buf: ArrayBuffer };
async function savedParts(face: Face): Promise<Part[]> {
  const d = await db(); if (!d) return [];
  return new Promise<Part[]>((ok) => {
    const s = d.transaction('parts', 'readwrite').objectStore('parts'), q = s.getAll();
    q.onsuccess = () => {
      const all = (q.result as Part[]).filter((p) => p.face === face);
      if (all.length > 80) { all.forEach((p) => s.delete(p.id)); ok([]); } else ok(all); // たまりすぎたら捨てて取り直す
    };
    q.onerror = () => ok([]);
  }).catch(() => []).finally(() => d.close());
}
async function keepPart(p: Part): Promise<void> {
  const d = await db(); if (!d) return;
  try { d.transaction('parts', 'readwrite').objectStore('parts').put(p); } catch { /* ためられなくても、次に取り直すだけ */ }
  d.close();
}

async function get(url: string, ms: number): Promise<ArrayBuffer> {
  const a = new AbortController(), t = setTimeout(() => a.abort(), ms);
  try { const r = await fetch(url, { signal: a.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.arrayBuffer(); } finally { clearTimeout(t); }
}
const open = (buf: ArrayBuffer): Font | null => { try { return create(new Uint8Array(buf)); } catch { return null; } };
const covers = (f: Font[], ch: string) => f.some((q) => q.hasGlyphForCodePoint(ch.codePointAt(0)!));

function base(face: Face): Promise<Loaded> {
  let p = faces.get(face);
  if (!p) {
    p = (async () => {
      const [buf, parts] = await Promise.all([get(FACES[face].url, 15000).catch(() => null), savedParts(face)]);
      if (buf) fontBytes.base += buf.byteLength;
      const fonts = [buf && open(buf), ...parts.map((q) => open(q.buf))].filter((f): f is Font => !!f);
      if (!buf) { faces.delete(face); netMiss.n++; } // 通信が無くて読めなかった。次に開いた時にもう一度
      return { fonts, absent: new Set<string>(), bytes: buf?.byteLength ?? 0 };
    })();
    faces.set(face, p);
  }
  return p;
}
const live = new Map<Face, Font[]>();
/** text を描けるように、足りない字を取っておく。取れなくても先へ進む（端末の書体で代える） */
export async function ready(face: Face, text: string): Promise<void> {
  const l = await base(face), family = FACES[face].family; live.set(face, l.fonts);
  const need = [...new Set(text)].filter((c) => !SKIP.test(c) && !EMOJI.test(c) && !l.absent.has(c) && !covers(l.fonts, c)).sort();
  if (!need.length || !family) return;
  try {
    const css = new TextDecoder().decode(await get(`https://fonts.googleapis.com/css2?family=${family}&text=${encodeURIComponent(need.join(''))}`, 6000));
    const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(css)?.[1]; if (!url) return;
    const buf = await get(url, 8000), f = open(buf); if (!f) return;
    fontBytes.extra += buf.byteLength; l.fonts.push(f);
    need.forEach((c) => { if (!covers([f], c)) l.absent.add(c); });
    if (need.some((c) => covers([f], c))) void keepPart({ id: `${face}:${need.join('')}`, face, buf });
  } catch { netMiss.n++; /* 通信が無い。端末の書体で代える */ }
}
const fontFor = (face: Face, ch: string): Font | null => { const cp = ch.codePointAt(0)!; return live.get(face)?.find((f) => f.hasGlyphForCodePoint(cp)) ?? null; };
export const hasGlyph = (face: Face, ch: string): boolean => !!fontFor(face, ch);

export type Outline = { cmds: PathCommand[]; k: number; advance: number };
const wghts = new WeakMap<Font, Map<number, Font>>();
/** 1字の輪郭。chain の順に探し、どこにも無ければ端末の書体をなぞる。k を掛けると 1字=1000 の座標（上が＋） */
export function outline(chain: Face[], ch: string, wg?: number): Outline {
  for (const face of chain) {
    let f = fontFor(face, ch); if (!f) continue;
    if (wg !== undefined) { let m = wghts.get(f); if (!m) wghts.set(f, m = new Map()); let v = m.get(wg); if (!v) m.set(wg, v = f.getVariation({ wght: wg })); f = v; }
    const g = f.glyphForCodePoint(ch.codePointAt(0)!), k = 1000 / f.unitsPerEm;
    return { cmds: g.path.commands, k, advance: g.advanceWidth * k };
  }
  const main = FACES[chain[0]], t = traceGlyph(ch, wg ?? main.weight, main.serif), cmds: PathCommand[] = [];
  for (const r of t.rings) { r.forEach(([x, y], i) => cmds.push({ command: i ? 'lineTo' : 'moveTo', args: [x, -y] })); cmds.push({ command: 'closePath', args: [] }); }
  return { cmds, k: 1, advance: t.advance };
}
/** どの書体にも無い字の並び（組み直しの目印に使う） */
export const missing = (chain: Face[], text: string): string => [...new Set(text)].filter((c) => !/\s/.test(c) && !chain.some((f) => hasGlyph(f, c))).sort().join('');

/** 絵文字と、目に見えない字を落とす。絵文字だけの名前は、そのまま（影絵になる） */
export function tidy(t: string): string {
  const s = [...t.normalize('NFC')].map((c) => { const n = c.codePointAt(0)!; return n < 32 || (n >= 0x200b && n <= 0x200f) || (n >= 0x2028 && n <= 0x202f) || n === 0x2060 || n === 0xfeff ? ' ' : c; }).join('').replace(/[　\s]+/g, ' ').trim();
  const marks = '♥♡★☆♪♫‼⁉▲▼◆●■';
  const cut = [...s].filter((c) => marks.includes(c) || !EMOJI.test(c)).join('').replace(/ +/g, ' ').trim();
  return cut || [...s].filter((c) => !/[\uFE0F\u200D]/.test(c)).slice(0, 2).join('');
}
