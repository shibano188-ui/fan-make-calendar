import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { getIdentity } from './_identity.js';
import { r2Config, presignPut } from './_r2.js';

// 誕生日の予定に付ける画像（1人1枚）。関数の数の上限（12個）があるので、api/display-names.ts に ?action= で相乗りしている。
//   POST ?action=birthday-upload  { eventId, contentType, size }  → { uploadUrl, key }  R2 へ直接 PUT する URL
//   POST ?action=birthday-commit  { eventId, key }                → { image }           上がったのを確かめて行を入れる
// 画像の行は利用者からは入れられない（RLS で insert を許していない）。どんな URL でも入れられないように、ここで入れる。

const MAX_BYTES = 1_500_000;
const TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };

function admin() {
  const url = process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
}

/** 誕生日の予定か（カテゴリに「誕生日」があり、イベント・カフェなどではないもの） */
async function isBirthdayEvent(db: NonNullable<ReturnType<typeof admin>>, eventId: string): Promise<boolean> {
  const { data } = await db.from('events').select('category').eq('id', eventId).maybeSingle();
  const c = (data as { category?: string | null } | null)?.category ?? '';
  return /誕生日/.test(c) && !/イベント|グルメ|キャンペーン|アニメ/.test(c);
}

export async function handleBirthday(req: VercelRequest, res: VercelResponse, action: string) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();
  const r2 = r2Config();
  const db = admin();
  if (!r2 || !db) return res.status(503).json({ error: 'not_ready' });
  const me = await getIdentity(req);
  if (!me) return res.status(401).json({ error: 'login' });
  const body = (req.body ?? {}) as { eventId?: string; contentType?: string; size?: number; key?: string };
  const eventId = String(body.eventId ?? '');
  if (!/^[0-9a-f-]{36}$/.test(eventId) || !(await isBirthdayEvent(db, eventId))) return res.status(400).json({ error: 'event' });

  if (action === 'birthday-upload') {
    const ext = TYPES[body.contentType ?? ''];
    const size = Number(body.size);
    if (!ext || !Number.isInteger(size) || size <= 0 || size > MAX_BYTES) return res.status(400).json({ error: 'file' });
    const key = `birthday/${eventId}/${me.userId}-${Date.now().toString(36)}.${ext}`;
    return res.status(200).json({ uploadUrl: presignPut(r2, key, body.contentType!, size), key });
  }

  if (action === 'birthday-commit') {
    const key = String(body.key ?? '');
    if (!key.startsWith(`birthday/${eventId}/${me.userId}-`)) return res.status(400).json({ error: 'key' });
    const url = `${r2.publicBase}/${key}`;
    const head = await fetch(url, { method: 'HEAD' }).catch(() => null);
    if (!head?.ok || !/^image\//.test(head.headers.get('content-type') ?? '')) return res.status(400).json({ error: 'not_uploaded' });
    // 1人1枚。前の画像があれば差し替える（R2 の前のファイルは残る。小さいので消さない）
    const { data, error } = await db.from('birthday_images')
      .upsert({ event_id: eventId, user_id: me.userId, url, created_at: new Date().toISOString(), hidden: false }, { onConflict: 'event_id,user_id' })
      .select('id, event_id, user_id, url, created_at').single();
    if (error) return res.status(500).json({ error: 'db' });
    // 差し替えたら前の画像に付いたスタンプ・通報は消す（別の画像なので）
    await db.from('birthday_image_stamps').delete().eq('image_id', (data as { id: string }).id).lt('created_at', (data as { created_at: string }).created_at);
    await db.from('birthday_image_reports').delete().eq('image_id', (data as { id: string }).id).lt('created_at', (data as { created_at: string }).created_at);
    return res.status(200).json({ image: data });
  }
  return res.status(400).json({ error: 'action' });
}
