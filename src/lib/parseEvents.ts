// /api/parse-event を叩いて解析結果(複数可)を返す。SmartInputPanel のロジックを共通化。
import { categoriesFromRaw } from './constants';
import { authHeaders } from './apiAuth';
import type { Offer } from '../types';
import { partialEvents, type ParseProgress } from './partialEvents';
export type { PartialEvent, ParseProgress } from './partialEvents';

export type ParsedEvent = {
  title: string | null;
  work: string | null;
  price: number | null;
  date: string | null;
  dateLabel: string | null;
  time: string | null;
  endDate: string | null;
  endTime: string | null;
  category: string | null;
  prefecture: string | null;
  locationDetail: string | null;
  link: string | null;
  memo: string | null;
  imageUrl: string | null;
  sourceUrl: string | null;
  isOrderMade?: boolean;
  preorderStart?: string | null;
  preorderEnd?: string | null;
  preorderStartTime?: string | null; // 「11時予約開始」の 11:00
  preorderEndTime?: string | null;
  /** 複数部・二次受付など、同じ予定の中の回 */
  schedules?: { kind: 'session' | 'preorder'; label: string; start: string; end?: string | null; time?: string | null; endTime?: string | null }[] | null;
  sellsGoods?: boolean;        // イベントで物販がある（会場/関連でグッズ販売）→「グッズあり」カテゴリ付与
  offers?: Offer[];            // Shopifyのコレクションから作ったシリーズの、中の商品ぜんぶ（名前付きの購入リンク）
  kind?: string | null;        // シリーズのアイテムの種類（「お守り」）。まとめたときにリンクの名前を「お守り（ハチワレ）」にする
  items?: { url: string; title: string; image: string }[]; // 商品ごとの名前と画像。リンクを外して1件に戻すとき用（保存しない）
};

function clean(v: unknown): string | null {
  if (v === null || v === undefined || v === 'null' || v === '') return null;
  return String(v);
}

function rawToParsed(raw: Record<string, unknown>): ParsedEvent {
  // 不変条件: 曖昧日付（dateLabel あり）に期間・時刻は持たせない。
  // AIは「発売は7月中・お届けは10月」のようなポストで dateLabel と endDate を両方返すことがあり、
  // そのまま保存すると「7/31〜10/31 の期間予定」として描画が壊れる（実例あり）。
  const dateLabel = clean(raw.dateLabel);
  return {
    title: clean(raw.title),
    work: clean(raw.work),
    price: raw.price != null && !isNaN(Number(raw.price)) ? Number(raw.price) : null,
    date: clean(raw.date),
    dateLabel,
    time: dateLabel ? null : clean(raw.time),
    endDate: dateLabel ? null : clean(raw.endDate),
    endTime: dateLabel ? null : clean(raw.endTime),
    category: categoriesFromRaw(raw),
    prefecture: clean(raw.prefecture),
    locationDetail: clean(raw.locationDetail),
    link: clean(raw.link),
    memo: clean(raw.memo),
    imageUrl: clean(raw.imageUrl),
    sourceUrl: null,
    isOrderMade: raw.isOrderMade === true || raw.isOrderMade === 'true',
    preorderStart: clean(raw.preorderStart),
    preorderEnd: clean(raw.preorderEnd),
    preorderStartTime: clean(raw.preorderStartTime),
    preorderEndTime: clean(raw.preorderEndTime),
    schedules: Array.isArray(raw.schedules) ? raw.schedules as ParsedEvent['schedules'] : null,
    sellsGoods: raw.sellsGoods === true || raw.sellsGoods === 'true',
    ...(Array.isArray(raw.offers) ? { offers: (raw.offers as Offer[]).filter((o) => o && typeof o.url === 'string') } : {}),
    ...(typeof raw.kind === 'string' ? { kind: raw.kind } : {}),
    ...(Array.isArray(raw.items) ? { items: raw.items as ParsedEvent['items'] } : {}),
  };
}

type ParseBody = { url?: string; imageBase64?: string; mimeType?: string; sharedText?: string; page?: number };

/** 一覧ページ（公式通販・アニメイト・ムービック）を解析したときの補足。
 *  excluded … 登録済みで外した商品の数／nextPage … 続きのページ（無ければ null）／read … そのページで読んだ商品の数 */
export type ListMeta = { excluded: number; nextPage: number | null; read: number };

export async function parseEventsApi(body: ParseBody): Promise<ParsedEvent[]> {
  return (await parseEventsApiWithMeta(body)).events;
}

/** onProgress を渡すと、Xのポストは読めた順に少しずつ受け取る（api/parse-event.ts の stream）。
 *  それ以外（一覧ページ・画像・エラー）は今までどおり、終わってからまとめて返る */
export async function parseEventsApiWithMeta(body: ParseBody, onProgress?: (p: ParseProgress) => void): Promise<{ events: ParsedEvent[]; list: ListMeta | null }> {
  const apiBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
  const res = await fetch(`${apiBase}/api/parse-event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(onProgress ? { ...body, stream: true } : body),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error('rate_limited');
    // Xのポスト以外のURLだけを投げたとき（サーバーはページを取りに行かない）
    if (res.status === 400) {
      const detail = await res.json().catch(() => null);
      if (detail?.error === 'unsupported_url') throw new Error('unsupported_url');
    }
    throw new Error(`error_${res.status}`);
  }
  const read = res.headers.get('X-List-Read');
  const list: ListMeta | null = read == null ? null : {
    read: Number(read) || 0,
    excluded: Number(res.headers.get('X-List-Excluded')) || 0,
    nextPage: Number(res.headers.get('X-List-Next-Page')) || null,
  };
  let raw: unknown;
  if (onProgress && (res.headers.get('Content-Type') ?? '').includes('ndjson')) {
    // 1行に1つの JSON。途中の分はカードに出し、最後の done が今までの返り値と同じ配列
    let image: string | null = null, written = '', done: unknown = null, failed = false;
    const onLine = (line: string) => {
      if (!line.trim()) return;
      let m: { t?: string; text?: string; image?: string | null; events?: unknown };
      try { m = JSON.parse(line); } catch { return; }
      if (m.t === 'post') { image = m.image ?? null; onProgress({ image, events: [], stage: 'ai' }); }
      else if (m.t === 'delta') { written += m.text ?? ''; onProgress({ image, events: partialEvents(written), stage: 'ai' }); }
      else if (m.t === 'done') done = m.events;
      else if (m.t === 'error') failed = true;
    };
    const reader = res.body?.getReader();
    if (reader) {
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done: end } = await reader.read();
        if (value) { buf += dec.decode(value, { stream: true }); const lines = buf.split('\n'); buf = lines.pop() ?? ''; lines.forEach(onLine); }
        if (end) break;
      }
      onLine(buf);
    } else {
      (await res.text()).split('\n').forEach(onLine);
    }
    if (failed || done == null) throw new Error('error_422');
    raw = done;
  } else {
    raw = await res.json();
  }
  const arr: Record<string, unknown>[] = Array.isArray(raw) ? raw as Record<string, unknown>[] : [raw as Record<string, unknown>];
  const events = arr.filter((e) => clean(e.title)).map(rawToParsed);

  // URL入力時: 非ツイートはそのURLを購入/公式リンクに、ツイートは元リンク維持＋sourceに記録。
  // `body.url` には**テキストがそのまま入ることがある**（貼り付け欄は種別を区別しない）ので、
  // 実際にURLの形をしているときだけ販路のフォールバックに使う（テキストが販路として保存されるのを防ぐ）。
  if (body.url) {
    const isTweet = /twitter\.com|x\.com/.test(body.url);
    const foundUrl = body.url.match(/https?:\/\/\S+/)?.[0] ?? null;
    return { list, events: events.map((e) => ({
      ...e,
      // 商品のリンクが揃っているもの（Shopifyのシリーズ）は、貼った一覧ページを購入リンクにしない
      link: isTweet || e.offers?.length ? e.link : (e.link ?? foundUrl),
      sourceUrl: isTweet ? (foundUrl ?? body.url!) : e.sourceUrl,
    })) };
  }
  return { events, list };
}

export function fileToBase64(file: File): Promise<{ data: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result); resolve({ data: s.split(',')[1] ?? '', mime: file.type || 'image/jpeg' }); };
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

/** Xから追加で、AIが読んだ日付・タイトルを人が書き換えたときに、書き換えた値がポストと合うかをAIに照らし合わせてもらう
 *  （2026-09-29）。contradicted（ポストに別の値がはっきり書いてある）のときだけ投稿を止める。
 *  通信に失敗したときは止めない（照合の都合で投稿できなくなるのは避ける） */
export async function verifyAgainstPost(url: string, claim: {
  title?: string; date?: string | null; endDate?: string | null; preorderStart?: string | null; preorderEnd?: string | null;
}): Promise<{ verdict: 'supported' | 'contradicted' | 'unknown'; reason: string }> {
  try {
    const apiBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
    const res = await fetch(`${apiBase}/api/parse-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({ url, verify: claim }),
    });
    if (!res.ok) return { verdict: 'unknown', reason: '' };
    const j = await res.json() as { verdict?: string; reason?: string };
    const verdict = j.verdict === 'supported' || j.verdict === 'contradicted' ? j.verdict : 'unknown';
    return { verdict, reason: String(j.reason ?? '') };
  } catch {
    return { verdict: 'unknown', reason: '' };
  }
}
