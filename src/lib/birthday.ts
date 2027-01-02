import { ensureCanSave, supabase } from './supabase';
import { authHeaders } from './apiAuth';
import { parseCategories } from './constants';
import type { CalendarEvent } from '../types';

// キャラの誕生日（2026-12-03 柴野 Decisions/2026-12-03-fanhive-birthday-posts）。
// 誕生日の予定には、利用者が画像を1人1枚付けられる。画像は Cloudflare R2（api/_birthday.ts）、行は birthday_images。
// 画像ごとに特別なスタンプ（birthday_image_stamps）を押せる。

/** キャラの誕生日の予定か（カテゴリが「誕生日」で、バースデーカフェなどのイベントではないもの） */
export function isBirthdayEvent(e: Pick<CalendarEvent, 'category'>): boolean {
  const cats = parseCategories(e.category);
  return cats.includes('誕生日') && !cats.some((c) => ['イベント', 'グルメ', 'キャンペーン', 'アニメ・映画'].includes(c));
}

/** 題名からキャラの名前（「影山飛雄の誕生日」「影山飛雄 誕生日」→「影山飛雄」） */
export function birthdayName(title: string): string {
  return title.replace(/\s*の?誕生日$/, '').trim() || title;
}

/** これからの誕生日（今日を含む）を近い順に。日付が決まっていないものは外す */
export function upcomingBirthdays(events: CalendarEvent[], today: string): CalendarEvent[] {
  return events
    .filter((e) => !!e.date && !e.dateLabel && e.date >= today && !!e.category?.includes('誕生日') && isBirthdayEvent(e))
    .sort((a, b) => a.date!.localeCompare(b.date!));
}

/** フォローしていない作品の人を、1日に出す人数の上限（全作品ぶん出すと、多い日は何十人にもなる） */
export const BIRTHDAY_OTHERS_MAX = 5;

/** いま出す誕生日の人（people は近い順）。フォロー中の今日の人 → フォロー中の次の人 → 全作品の今日の人 → 全作品の次の人。
 *  ホームのパネルとロード画面で同じ人が出るように、ここだけで決める（2026-12-28 柴野。前はフォロー中にいないと出なかった） */
export function pickBirthday<T extends { date?: string | null }>(people: T[], isMine: (p: T) => boolean, today: string): { people: T[]; mine: boolean } {
  const own = people.filter(isMine);
  const from = own.length ? own : people;
  const now = from.filter((p) => p.date === today);
  return { people: now.length ? (own.length ? now : now.slice(0, BIRTHDAY_OTHERS_MAX)) : from.slice(0, 1), mine: own.length > 0 };
}

/** 「開催まであと9日」「本日開催」を誕生日の言い方にする */
export function birthdayWording(text: string | null): string | null {
  return text ? text.replace('本日開催', '今日が誕生日').replace('開催まで', '誕生日まで') : text;
}

/** 特別なスタンプ。並びはこの順。絵は予定のスタンプ（public/reactions）と同じ作りの文字の画像。おめでとう＋画像を褒める言葉（ファンアートにもグッズの写真にも押せるもの。2026-12-03 柴野） */
export const BIRTHDAY_STAMPS = [
  { type: 'omedeto', label: 'おめでとう', image: '/reactions/congrats.png' },
  { type: 'suteki', label: 'すてき', image: '/reactions/bd_suteki.png' },
  { type: 'saikou', label: '最高', image: '/reactions/bd_saikou.png' },
  { type: 'tensai', label: '天才', image: '/reactions/bd_tensai.png' },
] as const;
export type BirthdayStamp = typeof BIRTHDAY_STAMPS[number]['type'];

export type BirthdayImage = {
  id: string;
  userId: string;
  url: string;
  createdAt: string;
  counts: Partial<Record<BirthdayStamp, number>>;
  mine: BirthdayStamp | null;
};

/** その予定に付いた画像（新しい順）。通報した画像・ブロックした人の画像は呼ぶ側で外す */
export async function listBirthdayImages(eventId: string, userId?: string): Promise<BirthdayImage[]> {
  const { data, error } = await supabase.from('birthday_images')
    .select('id, user_id, url, created_at, birthday_image_stamps(stamp, user_id)')
    .eq('event_id', eventId).order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  let reported = new Set<string>();
  if (userId) {
    const { data: r } = await supabase.from('birthday_image_reports').select('image_id').eq('reporter_id', userId);
    reported = new Set((r ?? []).map((x) => x.image_id as string));
  }
  return (data ?? []).filter((r) => !reported.has(r.id as string)).map((r) => {
    const counts: Partial<Record<BirthdayStamp, number>> = {};
    let mine: BirthdayStamp | null = null;
    for (const s of (r.birthday_image_stamps ?? []) as { stamp: BirthdayStamp; user_id: string }[]) {
      counts[s.stamp] = (counts[s.stamp] ?? 0) + 1;
      if (userId && s.user_id === userId) mine = s.stamp;
    }
    return { id: r.id as string, userId: r.user_id as string, url: r.url as string, createdAt: r.created_at as string, counts, mine };
  });
}

/** スタンプを押す（同じものをもう一度押すと外す） */
export async function setBirthdayStamp(imageId: string, userId: string, stamp: BirthdayStamp | null): Promise<void> {
  await ensureCanSave();
  if (stamp === null) {
    const { error } = await supabase.from('birthday_image_stamps').delete().eq('image_id', imageId).eq('user_id', userId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase.from('birthday_image_stamps')
    .upsert({ image_id: imageId, user_id: userId, stamp, created_at: new Date().toISOString() }, { onConflict: 'image_id,user_id' });
  if (error) throw error;
}

/** 公式の画像（予定の画像）に押されたスタンプ。URL ごとに数と自分の1つ */
export type StampTally = { counts: Partial<Record<BirthdayStamp, number>>; mine: BirthdayStamp | null };
export async function listOfficialStamps(eventId: string, userId?: string): Promise<Map<string, StampTally>> {
  const { data, error } = await supabase.from('birthday_official_stamps').select('url, user_id, stamp').eq('event_id', eventId);
  const out = new Map<string, StampTally>();
  if (error) return out; // 表がまだ無い環境でも画像は出す
  for (const r of (data ?? []) as { url: string; user_id: string; stamp: BirthdayStamp }[]) {
    const t = out.get(r.url) ?? { counts: {}, mine: null };
    t.counts[r.stamp] = (t.counts[r.stamp] ?? 0) + 1;
    if (userId && r.user_id === userId) t.mine = r.stamp;
    out.set(r.url, t);
  }
  return out;
}

export async function setOfficialStamp(eventId: string, url: string, userId: string, stamp: BirthdayStamp | null): Promise<void> {
  await ensureCanSave();
  const q = supabase.from('birthday_official_stamps');
  const { error } = stamp === null
    ? await q.delete().eq('event_id', eventId).eq('url', url).eq('user_id', userId)
    : await q.upsert({ event_id: eventId, url, user_id: userId, stamp, created_at: new Date().toISOString() }, { onConflict: 'event_id,url,user_id' });
  if (error) throw error;
}

export async function deleteBirthdayImage(imageId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('birthday_images').delete().eq('id', imageId);
  if (error) throw error;
}

export async function reportBirthdayImage(imageId: string, userId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('birthday_image_reports').upsert({ image_id: imageId, reporter_id: userId }, { onConflict: 'image_id,reporter_id' });
  if (error) throw error;
}

// ── 画像を上げる ──────────────────────────────────────────────
const MAX_SIDE = 1440;

/** 端末で縮めてから上げる（長い辺 1440px・WebP。WebP を作れない端末は JPEG） */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(async () => {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  });
  const w0 = 'width' in bitmap ? bitmap.width : 0, h0 = 'height' in bitmap ? bitmap.height : 0;
  const k = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w0 * k); canvas.height = Math.round(h0 * k);
  canvas.getContext('2d')!.drawImage(bitmap as CanvasImageSource, 0, 0, canvas.width, canvas.height);
  const as = (type: string, q: number) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, q));
  const webp = await as('image/webp', 0.82);
  if (webp && webp.type === 'image/webp' && webp.size <= 1_500_000) return webp;
  for (const q of [0.85, 0.72, 0.6]) {
    const jpg = await as('image/jpeg', q);
    if (jpg && jpg.size <= 1_500_000) return jpg;
  }
  throw new Error('too_large');
}

const apiBase = () => (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

/** 画像を上げて、その予定の自分の1枚にする（前の1枚があれば差し替わる） */
export async function uploadBirthdayImage(eventId: string, file: File): Promise<void> {
  await ensureCanSave();
  const blob = await shrink(file);
  const headers = { 'Content-Type': 'application/json', ...(await authHeaders()) };
  const call = async (action: string, body: object) => {
    const r = await fetch(`${apiBase()}/api/display-names?action=${action}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `http_${r.status}`);
    return j;
  };
  const { uploadUrl, key } = await call('birthday-upload', { eventId, contentType: blob.type, size: blob.size });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob });
  if (!put.ok) throw new Error(`upload_${put.status}`);
  await call('birthday-commit', { eventId, key });
}
