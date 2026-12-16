// ボットがポストと照らし合わせて公開した予定の控え（2026-12-17）。
// おまかせ登録（_autoadd.ts）は、ここに居る予定と、ボット自身の投稿だけを入れる。
// events は本人なら pool = 0 のまま直接入れられる（events_insert_self）・自分の予定の pool も書き換えられるので、
// 「公開されている」だけでは、だれかが確かめたことにならない。確かめた印を、画面からは書けない所（bot_state は
// service_role だけが読み書きする）に残す。
// api/ の関数の数に数えないよう `_` で始めている。
import type { SupabaseClient } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

const KEY = 'checked_published';
/** 控えを残す長さ。おまかせ登録がさかのぼるのは24時間までなので、余裕を見て3日 */
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

type Value = { ids?: Record<string, string> };

async function read(db: Db): Promise<Record<string, string>> {
  const { data, error } = await db.from('bot_state').select('value').eq('key', KEY).maybeSingle();
  if (error) throw new Error(`bot_state(${KEY}): ${error.message}`);
  const ids = ((data?.value ?? {}) as Value).ids;
  return ids && typeof ids === 'object' ? ids : {};
}

/** 照らし合わせて公開した予定を控える（_submissions.ts の checkPending から）。
 *  書けなくても公開は止めない（その予定がおまかせで入らないだけ） */
export async function markCheckedPublished(db: Db, eventId: string): Promise<void> {
  try {
    const now = Date.now();
    const ids = await read(db);
    const kept = Object.fromEntries(Object.entries(ids).filter(([, at]) => now - Date.parse(at) < KEEP_MS));
    kept[eventId] = new Date(now).toISOString();
    const { error } = await db.from('bot_state').upsert({ key: KEY, value: { ids: kept }, updated_at: new Date(now).toISOString() });
    if (error) console.error('[checked] 控えを書けなかった:', eventId, error.message);
  } catch (e) {
    console.error('[checked] 控えを書けなかった:', eventId, String(e));
  }
}

/** 照らし合わせて公開した予定の id。**読めなかったら投げる**（読めないまま進むと、確かめた予定まで「入れない」で通り過ぎる） */
export async function loadCheckedPublished(db: Db): Promise<Set<string>> {
  return new Set(Object.keys(await read(db)));
}
