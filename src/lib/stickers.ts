import { registerPlugin, Capacitor } from '@capacitor/core';
import { appVersion, newer } from './storeUpdate';
import { roundRectPath } from './timetableImage';
import type { WidgetItem } from './widget';

// 自分の写真から作るステッカーと、それを貼ったボード（2026-12-17 柴野「MacBook にステッカーを貼りまくった感じで、予定も分かりやすく」）。
//   ・写真もステッカーも端末の中だけ（IndexedDB）。サーバーへは送らない
//   ・見本のステッカーは用意しない。貼るのは本人が作った物だけ
//   ・大きさと向きはアプリが決める（自由に置けると散らかって見える）。予定は白い札に書き、ステッカーは札の下にもぐる
// ウィジェットの札はネイティブ側が描く。ここは天板とステッカーを1枚の絵に焼いて渡すところまで

export type Sticker = { id: string; url: string; w: number; h: number };
export type BoardMode = 'plan' | 'stk';
export type BoardSize = 'S' | 'M' | 'L' | 'K';
export type BoardConf = { lid: string; mode: BoardMode; seed: number; off: string[] };

/** 天板の色。[地の色, 名前, 明るい側, 暗い側] */
export const LIDS: [string, string, string, string][] = [
  ['#c7cad0', 'シルバー', '#d9dbe0', '#bfc3ca'], ['#23242a', '墨', '#2e3037', '#1d1e23'], ['#f3f1ea', '白', '#f3f1ea', '#f3f1ea'],
  ['#27365a', '紺', '#304270', '#202d4c'], ['#6f7f6a', '緑', '#7d8d78', '#63725e'], ['#e3c3c6', 'さくら', '#e3c3c6', '#e3c3c6'],
];
export const isDarkLid = (lid: string) => ['#23242a', '#27365a', '#6f7f6a'].includes(lid);

/** 札の場所 [x, y, 幅, 高さ]（pt）。ウィジェットの札（ネイティブ側）と同じ。K は壁紙 */
export type Rect = [number, number, number, number];
export const BOARDS: Record<BoardSize, { w: number; h: number; max: number; plan: Rect | null; stk: Rect | null; px: number }> = {
  S: { w: 160, h: 160, max: 6, plan: [8, 78, 144, 74], stk: [8, 114, 74, 38], px: 3 },
  M: { w: 338, h: 158, max: 12, plan: [8, 8, 210, 142], stk: [8, 96, 120, 54], px: 3 },
  L: { w: 338, h: 354, max: 20, plan: [8, 155, 322, 191], stk: [8, 292, 132, 54], px: 3 },
  K: { w: 390, h: 844, max: 26, plan: [20, 588, 350, 200], stk: null, px: 3 },
};
/** 壁紙で、時計のために空けておく高さ */
const CLOCK = 230;

// ─── 保存 ───
const CONF_KEY = 'fan_sticker_board';
export const loadBoardConf = (): BoardConf => {
  const base: BoardConf = { lid: LIDS[0][0], mode: 'plan', seed: 1, off: [] };
  try {
    const v = { ...base, ...JSON.parse(localStorage.getItem(CONF_KEY) ?? '{}') as Partial<BoardConf> };
    return { lid: LIDS.some((l) => l[0] === v.lid) ? v.lid : base.lid, mode: v.mode === 'stk' ? 'stk' : 'plan', seed: Number(v.seed) || 1, off: Array.isArray(v.off) ? v.off : [] };
  } catch { return base; }
};
export const saveBoardConf = (c: BoardConf): void => { try { localStorage.setItem(CONF_KEY, JSON.stringify(c)); } catch { /* この起動の間だけ */ } };

let opened: Promise<IDBDatabase> | null = null;
const db = () => {
  opened ??= new Promise<IDBDatabase>((ok, ng) => {
    const r = indexedDB.open('fanhive-stickers', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('stickers', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
  });
  opened.catch(() => { opened = null; });
  return opened;
};
const tx = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const t = (await db()).transaction('stickers', mode);
  const req = f(t.objectStore('stickers'));
  // 書き込みは、取引が終わるまで待つ（終わる前に容量が足りず取り消されることがある）
  return new Promise<T>((ok, ng) => { t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => ng(t.error ?? req.error); });
};
export const loadStickers = async (): Promise<Sticker[]> =>
  (await tx<(Sticker & { at: number })[]>('readonly', (s) => s.getAll())).sort((a, b) => a.at - b.at);
export const removeSticker = (id: string): Promise<unknown> => tx('readwrite', (s) => s.delete(id));
/** ふちまで付いた絵（dieCut）を保存する */
export async function addSticker(cut: HTMLCanvasElement): Promise<Sticker> {
  const s: Sticker = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, url: cut.toDataURL('image/png'), w: cut.width, h: cut.height };
  await tx('readwrite', (o) => o.put({ ...s, at: Date.now() }));
  return s;
}

// ─── 切り抜き ───
const FanCutout = registerPlugin<{
  available(): Promise<{ ok: boolean }>;
  cut(o: { base64: string; x?: number; y?: number }): Promise<{ base64: string; width: number; height: number }>;
}>('FanCutout');
/** Android 1.3.0 の切り抜きは、押すと部品の中で落ちる（1.3.1 で直した）。それより前のアプリでは指で囲むだけにする */
const CUT_FIXED_ANDROID = '1.3.1';
export const canAutoCut = async (): Promise<boolean> => {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('FanCutout')) return false;
  if (Capacitor.getPlatform() === 'android') {
    const v = await appVersion();
    if (!v || newer(CUT_FIXED_ANDROID, v)) return false;
  }
  return FanCutout.available().then((r) => r.ok, () => false);
};

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const decode = async (src: string) => { const i = new Image(); i.src = src; await i.decode(); return i; };
/** 写真を、長い辺 max までに縮めて読む */
export async function readPhoto(src: string, max = 1400): Promise<HTMLCanvasElement> {
  const i = await decode(src), k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight));
  const c = canvas(i.naturalWidth * k, i.naturalHeight * k);
  c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height);
  return c;
}
/** 押した所にある物を切り抜く。at が無ければ、写っている主な物 */
export async function autoCut(photo: HTMLCanvasElement, at?: [number, number]): Promise<HTMLCanvasElement> {
  const jpg = photo.toDataURL('image/jpeg', 0.92);
  const r = await FanCutout.cut({ base64: jpg.slice(jpg.indexOf(',') + 1), ...(at ? { x: at[0], y: at[1] } : {}) });
  return readPhoto(r.base64.startsWith('data:') ? r.base64 : `data:image/png;base64,${r.base64}`, CUT_MAX);
}
const CUT_MAX = 560;
/** なぞった線の中を切り抜く（自動が使えないとき・違う物が選ばれたとき）。点は写真の中の画素。小さすぎたら null */
export function lassoCut(photo: HTMLCanvasElement, path: [number, number][]): HTMLCanvasElement | null {
  const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
  const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys));
  const w = Math.min(photo.width, Math.max(...xs)) - x0, h = Math.min(photo.height, Math.max(...ys)) - y0;
  if (path.length < 8 || w < 40 || h < 40) return null;
  const k = Math.min(1, CUT_MAX / Math.max(w, h)), c = canvas(w * k, h * k), g = c.getContext('2d')!;
  g.scale(k, k); g.translate(-x0, -y0);
  // 指の揺れをならす（点の中間を通る曲線にする）
  g.beginPath();
  path.forEach((p, i) => { const q = path[(i + 1) % path.length], m: [number, number] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; if (i) g.quadraticCurveTo(p[0], p[1], m[0], m[1]); else g.moveTo(m[0], m[1]); });
  g.closePath(); g.clip(); g.drawImage(photo, 0, 0);
  return c;
}
/** 透けた絵に、型抜きの白いふちを付ける */
export function dieCut(src: HTMLCanvasElement): HTMLCanvasElement {
  const b = Math.max(6, Math.round(Math.max(src.width, src.height) * 0.028)), c = canvas(src.width + b * 2 + 2, src.height + b * 2 + 2), m = canvas(c.width, c.height);
  const g = c.getContext('2d')!, q = m.getContext('2d')!;
  for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; q.drawImage(src, b + 1 + Math.cos(a) * b, b + 1 + Math.sin(a) * b); }
  q.globalCompositeOperation = 'source-in'; q.fillStyle = '#fff'; q.fillRect(0, 0, m.width, m.height);
  g.drawImage(m, 0, 0); g.drawImage(src, b + 1, b + 1);
  return c;
}

// ─── 並べる ───
export type Placed = { id: string; x: number; y: number; w: number; h: number; a: number };
/** ステッカーの形（透けていない所）。縦横を N 等分した点で持つ */
const N = 12;
const shapes = new Map<string, [number, number][]>();
async function shapeOf(s: Sticker): Promise<[number, number][]> {
  const had = shapes.get(s.id);
  if (had) return had;
  const c = canvas(N, N), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(await decode(s.url), 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data, pts: [number, number][] = [];
  for (let k = 0; k < N * N; k++) if (d[k * 4 + 3] > 110) pts.push([(k % N + 0.5) / N - 0.5, (Math.floor(k / N) + 0.5) / N - 0.5]);
  shapes.set(s.id, pts);
  return pts;
}
const random = (seed: number) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const CELL = 4;
const FREE = 0, TAKEN = 1, KEEP = 2;
/** すき間がいちばん埋まる置き方を、大きい物から1枚ずつ探す。同じ seed なら同じ並び */
export async function layout(stickers: Sticker[], size: BoardSize, mode: BoardMode, seed: number): Promise<Placed[]> {
  const B = BOARDS[size], plate = B[mode], gw = Math.ceil(B.w / CELL), gh = Math.ceil(B.h / CELL), grid = new Uint8Array(gw * gh);
  const rnd = random(seed * 97 + size.charCodeAt(0) + (mode === 'plan' ? 5 : 0));
  let free = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const X = x * CELL, Y = y * CELL;
    const keep = (plate && X > plate[0] + 5 && X < plate[0] + plate[2] - 5 && Y > plate[1] + 5 && Y < plate[1] + plate[3] - 5) || (size === 'K' && Y < CLOCK);
    if (keep) grid[y * gw + x] = KEEP; else free++;
  }
  const use = stickers.slice(-B.max);
  if (!use.length) return [];
  if (use.length <= FEW) return few(use, B, grid, gw, gh, rnd);
  const base = Math.sqrt((free * CELL * CELL * 1.3) / use.length), most = Math.min(B.w, B.h) * 0.62;
  const steps = [1.25, 1.1, 1, 1, 0.92, 0.85, 0.8];
  const order = use.map((s, i) => ({ s, k: steps[i % steps.length] * (0.95 + rnd() * 0.1) })).sort((a, b) => b.k - a.k);
  const out: Placed[] = [];
  for (const { s, k } of order) {
    const pts = await shapeOf(s), r = s.w / s.h;
    if (!pts.length) continue;
    let best: (Placed & { score: number }) | null = null;
    for (let shrink = 1; shrink > 0.5; shrink *= 0.8) {
      const side = Math.min(base * k * shrink, most), w = side * Math.sqrt(r), h = side / Math.sqrt(r);
      for (let q = 0; q < 260; q++) {
        const x = rnd() * B.w, y = rnd() * B.h, a = ((rnd() - 0.5) * (r > 1.6 ? 16 : 28) * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
        let f = 0, over = 0, hidden = 0, cut = 0;
        for (const [u, v] of pts) {
          const X = Math.floor((x + u * w * co - v * h * si) / CELL), Y = Math.floor((y + u * w * si + v * h * co) / CELL);
          if (X < 0 || Y < 0 || X >= gw || Y >= gh) cut++;
          else { const c = grid[Y * gw + X]; if (c === FREE) f++; else if (c === TAKEN) over++; else hidden++; }
        }
        // 重なり・札の下に隠れる・はみ出すのは、少しなら構わないが損とする
        const score = ((f - over * 1.5 - hidden * 2.4 - cut * 0.9) / pts.length) * Math.sqrt(shrink);
        if (!best || score > best.score) best = { id: s.id, x, y, w, h, a, score };
      }
      if (best && best.score > 0.5) break;
    }
    if (!best || best.score < 0.06) continue;
    const { x, y, w, h, a } = best, co = Math.cos(a), si = Math.sin(a), e = 0.5 / N;
    for (const [u, v] of pts) for (const du of [-e, 0, e]) for (const dv of [-e, 0, e]) {
      const X = Math.floor((x + (u + du) * w * co - (v + dv) * h * si) / CELL), Y = Math.floor((y + (u + du) * w * si + (v + dv) * h * co) / CELL);
      if (X >= 0 && Y >= 0 && X < gw && Y < gh && grid[Y * gw + X] === FREE) grid[Y * gw + X] = TAKEN;
    }
    out.push({ id: s.id, x, y, w, h, a });
  }
  return out;
}

/** これより少ないときは、空いている所の真ん中に大きく置く（乱数で詰めると、置き場所が偏って変な余白が出た。2026-12-20 柴野） */
const FEW = 3;
/**
 * 札をよけた空き（FREE のマス）から長方形を探し、何列に分けるか（1列〜n列）も選んで、1枚ずつ升の真ん中に置く。
 * 長方形と列の数は「ステッカーがいちばん大きく入る」ものを選ぶ（いちばん広い所とは限らない）。
 * 前は横一列か縦一列だけで、壁紙のような縦長の空きでは3枚が小さく一列に並んでいた（2026-12-20 柴野「サイズが変わらない」）。
 * Android のウィジェット（StickerBoard.java の few）も同じ
 */
function few(use: Sticker[], B: (typeof BOARDS)[BoardSize], grid: Uint8Array, gw: number, gh: number, rnd: () => number): Placed[] {
  const n = use.length, pad = 6, most = Math.min(B.w, B.h) * 0.78;
  /** 長方形 w×h（pt）を cols 列に分けて置いたときの、ステッカーの大きさの合計と、1枚ずつの枠 */
  const fit = (w: number, h: number) => {
    let best: { sum: number; cols: number; cw: number; ch: number; sizes: (readonly [number, number])[] } | null = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols), cw = w / cols, ch = h / rows;
      let sum = 0;
      const sizes = use.map((st) => {
        const r = st.w / st.h, iw = Math.max(1, cw - pad * 2), ih = Math.max(1, ch - pad * 2);
        let sw = Math.min(iw, ih * r), sh = sw / r;
        const k = Math.min(1, most / Math.max(sw, sh));
        sw *= k; sh *= k; sum += sw * sh;
        return [sw, sh] as const;
      });
      if (!best || sum > best.sum * 1.001) best = { sum, cols, cw, ch, sizes };
    }
    return best!;
  };
  // マスごとの「上へ続く空きの高さ」から、空きだけでできた長方形を数え上げる
  const up = new Uint16Array(gw);
  let best: { x: number; y: number; w: number; h: number; f: ReturnType<typeof fit> } | null = null;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) up[x] = grid[y * gw + x] === FREE ? up[x] + 1 : 0;
    for (let x = 0; x < gw; x++) {
      let h = up[x];
      for (let r = x; r < gw && h > 0; r++) {
        h = Math.min(h, up[r]);
        if (!h) break;
        const X = x * CELL, Y = (y - h + 1) * CELL, W = Math.min(B.w, (r + 1) * CELL) - X, H = Math.min(B.h, (y + 1) * CELL) - Y;
        const f = fit(W, H);
        // 大きさが同じくらいなら広い長方形（高さで大きさが決まる所では、左端の細い長方形も同じ大きさになり、左に寄っていた）
        if (!best || f.sum > best.f.sum * 1.01 || (f.sum > best.f.sum * 0.99 && W * H > best.w * best.h)) best = { x: X, y: Y, w: W, h: H, f };
      }
    }
  }
  if (!best) return [];
  const { x, y, w, f } = best, rows = Math.ceil(n / f.cols);
  return use.map((st, i) => {
    const [sw, sh] = f.sizes[i], a = ((rnd() - 0.5) * 8 * Math.PI) / 180;
    // 最後の段が埋まらないときは、その段を真ん中に寄せる
    const row = Math.floor(i / f.cols), inRow = row === rows - 1 ? n - row * f.cols : f.cols, col = i % f.cols;
    const left = x + (w - inRow * f.cw) / 2;
    // 少し傾けるぶん、はみ出さないように縮める
    const k = 1 / (Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)) * Math.max(sw / sh, sh / sw));
    return { id: st.id, x: left + f.cw * (col + 0.5), y: y + f.ch * (row + 0.5), w: sw * k, h: sh * k, a };
  });
}

// ─── 焼く ───
/** 天板とステッカーを1枚の絵にする（札は入れない） */
export async function renderBoard(stickers: Sticker[], placed: Placed[], size: BoardSize, lid: string): Promise<HTMLCanvasElement> {
  // GPU に描かせると、Android の一部で影を付けたときにほかの絵が消えた（2026-12-17 エミュレーター）。CPU で描く
  const B = BOARDS[size], c = canvas(B.w * B.px, B.h * B.px), g = c.getContext('2d', { willReadFrequently: true })!, L = LIDS.find((l) => l[0] === lid) ?? LIDS[0];
  const bg = g.createLinearGradient(0, 0, c.width, c.height);
  bg.addColorStop(0, L[2]); bg.addColorStop(1, L[3]);
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  const imgs = new Map(await Promise.all(stickers.map(async (s) => [s.id, await decode(s.url)] as const)));
  for (const p of placed) {
    const img = imgs.get(p.id);
    if (!img) continue;
    g.save();
    g.scale(B.px, B.px); g.translate(p.x, p.y); g.rotate(p.a);
    // 貼ってある紙の厚みぶんの影
    g.shadowColor = 'rgba(0,0,0,.34)'; g.shadowBlur = 1.6 * B.px; g.shadowOffsetY = 0.9 * B.px;
    g.drawImage(img, -p.w / 2, -p.h / 2, p.w, p.h);
    g.restore();
  }
  return c;
}
export const boardJpeg = (c: HTMLCanvasElement) => c.toDataURL('image/jpeg', 0.88);
/** ウィジェットに渡すステッカー（長い辺 480px までの PNG）。ウィジェットの大きさなら、これより細かくは要らない */
export async function stickerPng(s: Sticker, max = 480): Promise<string> {
  const k = Math.min(1, max / Math.max(s.w, s.h));
  if (k === 1) return s.url;
  const c = canvas(s.w * k, s.h * k);
  c.getContext('2d')!.drawImage(await decode(s.url), 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

const RED = '#d92d20', INK = '#1c1c1e', SUB = '#6e6e73', RULE = '#e6e6e8';
const JP = '"LINE Seed JP", -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif', NUM = `Outfit, ${JP}`;
const WORD: Record<WidgetItem['kind'], string> = { deadline: '締切', start: '受付開始', release: '発売', event: '開催', birthday: '誕生日' };
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 予定の白い札を描く。壁紙はこれを焼き込む。ウィジェットの札はネイティブ側が同じ形で描くので、ここでは見本にだけ使う */
export function drawPlate(c: HTMLCanvasElement, size: BoardSize, mode: BoardMode, items: WidgetItem[], today: string): void {
  const B = BOARDS[size], plate = B[mode], g = c.getContext('2d')!;
  if (!plate || (!items.length && size === 'S' && mode === 'stk')) return;
  const want = size === 'M' ? 3 : 4, rows = items.slice(0, want);
  const x = plate[0], w = plate[2], h = items.length ? plate[3] : Math.min(plate[3], 44), y = plate[1] + (size === 'M' && mode === 'plan' ? 0 : plate[3] - h);
  const text = (t: string, px: number, py: number, font: string, color: string, max?: number, right = false) => {
    g.font = font; g.fillStyle = color; g.textAlign = right ? 'right' : 'left'; g.textBaseline = 'middle';
    let s = t;
    if (max) while (s.length > 1 && g.measureText(s === t ? s : `${s}…`).width > max) s = s.slice(0, -1);
    g.fillText(s === t ? s : `${s}…`, px, py);
    return g.measureText(s).width;
  };
  const head = (i: WidgetItem) => (i.kind === 'deadline' && i.date === today && i.time) || (i.date === today ? '今日' : md(i.date));
  const tone = (i: WidgetItem) => (i.kind === 'deadline' ? RED : INK);
  g.save();
  g.scale(B.px, B.px);
  // 影は、薄い角丸を少しずつ広げて重ねる（shadowBlur は使わない。理由は renderBoard）
  g.fillStyle = 'rgba(0,0,0,.035)';
  for (let i = 6; i > 0; i--) { roundRectPath(g, x - i * 0.7, y - i * 0.7 + 1.4, w + i * 1.4, h + i * 1.4, 14 + i * 0.7); g.fill(); }
  g.fillStyle = '#fff'; roundRectPath(g, x, y, w, h, 14); g.fill();
  const first = rows[0];
  if (!first) text('予定はありません', x + 12, y + h / 2, `700 12px ${JP}`, SUB, w - 24);
  else if (mode === 'stk') {
    if (size === 'S') text(head(first), x + 11, y + h / 2 + 0.5, `800 20px ${NUM}`, tone(first), w - 20);
    else {
      const n = text(head(first), x + 11, y + 18, `800 20px ${NUM}`, tone(first));
      text(WORD[first.kind], x + 16 + n, y + 19, `700 11px ${JP}`, first.kind === 'deadline' ? RED : SUB);
      text(first.title, x + 11, y + 39, `700 12px ${JP}`, INK, w - 22);
    }
  } else if (size === 'S') {
    text(first.kind === 'deadline' && first.date === today ? '今日が締切' : WORD[first.kind], x + 12, y + 15, `700 11px ${JP}`, first.kind === 'deadline' ? RED : SUB);
    text(head(first), x + 12, y + 37, `800 25px ${NUM}`, tone(first));
    text(first.title, x + 12, y + 60, `700 11.5px ${JP}`, INK, w - 24);
  } else {
    const top = size === 'M' ? 30 : 34, rh = (h - top - 4) / want, col = 50;
    text(size === 'K' ? `${Number(today.slice(5, 7))}月` : 'これから', x + 12, y + top / 2 + 2, `800 13px ${JP}`, INK);
    if (size !== 'M') text(size === 'K' ? `${md(today)} 時点` : `今日 ${md(today)}`, x + w - 12, y + top / 2 + 2, `500 11px ${JP}`, SUB, undefined, true);
    rows.forEach((i, k) => {
      const ry = y + top + rh * k, mid = ry + rh / 2 + 0.5;
      g.fillStyle = RULE; g.fillRect(x + 12, ry, w - 24, 0.7);
      text(head(i), x + 12, mid, `800 17px ${NUM}`, tone(i), col);
      const word = size === 'M' ? 0 : text(i.kind === 'deadline' && i.date === today ? '今日が締切' : WORD[i.kind], x + w - 12, mid, `700 11px ${JP}`, i.kind === 'deadline' ? RED : SUB, undefined, true) + 8;
      text(i.title, x + 12 + col + 6, mid, `700 12.5px ${JP}`, INK, w - 24 - col - 6 - word);
    });
  }
  g.restore();
}
