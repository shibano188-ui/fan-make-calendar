// ♡ した予定を覚えておき、カレンダーを開いたときに、その日の点を「ぽとん」と落とす（2026-12-17 柴野「使いたくなる仕掛け」）。
// ♡ → 絵が飛ぶ（lib/likeFly.ts）→ カレンダーで見つかる、を一続きにする。
// 覚えるのはアプリを閉じるまで（sessionStorage）。古い分・多すぎる分は捨てる。
// 全員の ♡ が通る所から呼ぶので、ここで何が起きても呼んだ側は止めない（全部 try/catch）

const KEY = 'fan_cal_arrivals';
/** これより前に ♡ した分は落とさない（だいぶ経ってから急に動くと、何の動きか分からない） */
const TTL = 30 * 60 * 1000;
const MAX = 20;

type Item = { id: string; at: number };

function read(): Item[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Item[];
    const now = Date.now();
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && now - x.at < TTL) : [];
  } catch { return []; }
}

function write(list: Item[]): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch { /* 落ちないだけ */ }
}

/** ♡ を付けた */
export function noteArrival(eventId: string): void {
  try { write([...read().filter((x) => x.id !== eventId), { id: eventId, at: Date.now() }]); } catch { /* noop */ }
}

/** ♡ を外した（落とさない） */
export function dropArrival(eventId: string): void {
  try { const list = read(); if (list.some((x) => x.id === eventId)) write(list.filter((x) => x.id !== eventId)); } catch { /* noop */ }
}

/** まだカレンダーで見せていない ♡ */
export function pendingArrivals(): string[] {
  return read().map((x) => x.id);
}

/** 見せ終えた分を消す */
export function clearArrivals(ids: string[]): void {
  try { const s = new Set(ids); write(read().filter((x) => !s.has(x.id))); } catch { /* noop */ }
}
