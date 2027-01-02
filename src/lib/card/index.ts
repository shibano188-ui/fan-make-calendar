import { inkIndex } from './palettes';
import type { Art, CardPhoto, CardStyle } from './types';

// 推しカード・日めくりの絵を、画面から頼む入口（2026-12-28）。
// 絵を作る部品（cardEngine）は重いので、初めて要る時に読む。一度作った絵は端末に置いておき、
// マイページを開くたびに部品と書体を読み直さないようにする（中身・色・写真のどれかが変われば作り直す）

/** 絵の作りを変えたら上げる（端末に置いた前の絵を使わない） */
const LOOK = 2;
const KEEP = 24;

let opened: Promise<IDBDatabase> | null = null;
const db = () => {
  opened ??= new Promise<IDBDatabase>((ok, ng) => {
    const r = indexedDB.open('fanhive-cards', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('images', { keyPath: 'key' }); r.result.createObjectStore('photos', { keyPath: 'id' }); };
    r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
  });
  opened.catch(() => { opened = null; });
  return opened;
};
async function tx<T>(store: 'images' | 'photos', mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await db()).transaction(store, mode), req = f(t.objectStore(store));
  return new Promise<T>((ok, ng) => { t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => ng(t.error ?? req.error); });
}

// ─── 写真（端末の中だけ。サーバーへは送らない） ───
/** 選んだ写真を、絵に使う大きさまで縮めて置く。返すのは写真の id */
export async function savePhoto(src: string | Blob): Promise<string> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const z = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * z); c.height = Math.round(im.naturalHeight * z); c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', .88), id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    photos.set(id, c);
    await tx('photos', 'readwrite', (s) => s.put({ id, data, at: Date.now() })).catch(() => { /* 置けなければ、この起動の間だけ */ });
    return id;
  } finally { if (typeof src !== 'string') URL.revokeObjectURL(url); }
}
export const removePhoto = (id: string): void => { photos.delete(id); void tx('photos', 'readwrite', (s) => s.delete(id)).catch(() => {}); };
const photos = new Map<string, CardPhoto['image']>();
async function loadPhoto(id: string): Promise<CardPhoto['image'] | null> {
  const hit = photos.get(id); if (hit) return hit;
  const row = await tx<{ data: string } | undefined>('photos', 'readonly', (s) => s.get(id)).catch(() => undefined); if (!row) return null;
  const im = new Image(); im.src = row.data; await im.decode(); photos.set(id, im); return im;
}

// ─── 絵 ───
export type CardLook = { style: CardStyle; ink: string; photo?: string | null; at?: number };
const keyOf = (art: Art, l: CardLook) => JSON.stringify([LOOK, art, l.style, l.ink, l.photo ?? '', l.photo ? l.at ?? .5 : 0]);
const mem = new Map<string, Promise<Blob>>();

async function make(art: Art, l: CardLook, key: string, keep: boolean): Promise<Blob> {
  if (keep) {
    const old = await tx<{ buf: ArrayBuffer } | undefined>('images', 'readonly', (s) => s.get(key)).catch(() => undefined);
    if (old?.buf?.byteLength) return new Blob([old.buf], { type: 'image/png' });
  }
  const [{ drawCard, netMiss }, image] = await Promise.all([import('./cardEngine'), l.photo ? loadPhoto(l.photo) : null]);
  const miss = netMiss.n;
  const c = await drawCard(art, l.style, inkIndex(l.style, l.ink), image && { image, at: l.at });
  const blob = await new Promise<Blob>((ok, ng) => c.toBlob((b) => (b ? ok(b) : ng(new Error('card'))), 'image/png'));
  if (netMiss.n > miss) mem.delete(key); // 書体を取れずに描いた仮の絵。次は描き直す
  else if (keep) void (async () => {
    // Blob のままだと、Safari では置けないことがある
    const buf = await blob.arrayBuffer();
    await tx('images', 'readwrite', (s) => s.put({ key, buf, at: Date.now() }));
    const all = await tx<{ key: string; at: number }[]>('images', 'readonly', (s) => s.getAll());
    for (const o of all.sort((a, b) => b.at - a.at).slice(KEEP)) await tx('images', 'readwrite', (s) => s.delete(o.key));
  })().catch(() => { /* 次に開いた時に作り直すだけ */ });
  return blob;
}
/** 1枚の PNG（1080×1350）。keep … 端末に置いておく（保存した推しカード）。直している途中や、ほかの人の分は置かない */
export function cardImage(art: Art, look: CardLook, keep = false): Promise<Blob> {
  const key = keyOf(art, look), hit = mem.get(key); if (hit) return hit;
  const p = make(art, look, key, keep); mem.set(key, p); p.catch(() => mem.delete(key));
  if (mem.size > 16) mem.delete(mem.keys().next().value!);
  return p;
}
