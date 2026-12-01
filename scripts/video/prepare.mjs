// インスタの動画を撮る前に、動画用のアカウント（video@fanhive.jp）の中身をその作品にそろえる。
//
//   node scripts/video/prepare.mjs <作品名>        例: node scripts/video/prepare.mjs ちいかわ
//
// - テーマを最初の明るいテーマに戻す
// - その作品だけをフォローする（ほかのフォローは外す）
// - いいねを全部外し、その作品のこれからの予定から、画像のあるものを選んでいいねする
//   （締切の近いもの・イベント・日付が「上旬」などの未定のものを混ぜる。ボードに「あと何日」「状態」「未定」が並ぶように）
// ログインは ~/.fanhive/video.json（scripts/shot-store.mjs の --state で保存したもの）を使う。
// 書くのはこのアカウントのフォローといいねだけ。予定のいいね数には数件ずつ足される。
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const work = process.argv[2];
if (!work) { console.error('usage: node scripts/video/prepare.mjs <作品名>'); process.exit(1); }
// ボードとカレンダーが予定で埋まって見えるよう、多めに入れる（柴野・2026-12-02「もっと予定をたくさん入れておく」）
const LIKES = Number(process.argv[3] ?? 24);

const URL = 'https://jsgidtwxhueqgtvshdku.supabase.co';
const KEY = readFileSync(new globalThis.URL('../../src/lib/supabase.ts', import.meta.url), 'utf8').match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
const state = JSON.parse(readFileSync(`${homedir()}/.fanhive/video.json`, 'utf8'));
const raw = state.origins.find((o) => o.origin === 'https://fanhive.jp')?.localStorage.find((x) => x.name.endsWith('-auth-token'))?.value;
if (!raw) { console.error('~/.fanhive/video.json にログインが無い'); process.exit(1); }
const sess = JSON.parse(raw);
const db = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: auth, error: authErr } = await db.auth.setSession({ access_token: sess.access_token, refresh_token: sess.refresh_token });
if (authErr || !auth.user) { console.error('ログインが切れている。shot-store.mjs --headed --state でもう一度保存する', authErr?.message); process.exit(1); }
const uid = auth.user.id;
if (auth.user.email !== 'video@fanhive.jp') { console.error(`動画用のアカウントではない（${auth.user.email}）。止めます`); process.exit(1); }

const { data: w } = await db.from('works').select('id, name').eq('name', work).maybeSingle();
if (!w) { console.error(`作品が無い: ${work}`); process.exit(1); }

// テーマ: 最初の明るいテーマに戻す（前の回にテーマの場面で作った色が残っていると、全部の場面がその色で撮れてしまう）
await db.from('user_settings').upsert({ user_id: uid, theme: 'system', accent_color: '#FBBF00', updated_at: new Date().toISOString() }, { onConflict: 'user_id' });

// フォロー: その作品だけ
await db.from('participations').delete().eq('user_id', uid).neq('work_id', w.id);
await db.from('participations').upsert({ work_id: w.id, user_id: uid, last_visited_at: new Date().toISOString() }, { onConflict: 'work_id,user_id' });

// いいね: 全部外してから選び直す
await db.from('likes').delete().eq('user_id', uid);
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const in60 = new Date(Date.now() + 9 * 3600_000 + 75 * 86400_000).toISOString().slice(0, 10);
const { data: evs } = await db.from('events').select('id, title, type, event_date, end_date, date_label, image_url, preorder_end_date, like_count')
  .eq('work_id', w.id).eq('pool', 0).gte('event_date', today).lte('event_date', in60).not('image_url', 'is', null).order('like_count', { ascending: false }).limit(300);
const hasImg = (e) => !!e.image_url && e.image_url !== '[]';
const pool = (evs ?? []).filter(hasImg);
const pick = [];
const take = (list, n) => { for (const e of list) { if (pick.length >= LIKES || n <= 0) break; if (!pick.includes(e)) { pick.push(e); n--; } } };
take(pool.filter((e) => e.type === 'event'), 8);                                           // イベント
take(pool.filter((e) => e.date_label), 1);                                                 // 「上旬」などの未定
take(pool.filter((e) => e.preorder_end_date && e.preorder_end_date >= today).sort((a, b) => a.preorder_end_date.localeCompare(b.preorder_end_date)), 2); // 締切の近いもの
take([...pool].sort((a, b) => a.event_date.localeCompare(b.event_date)), LIKES);          // 残りは近い順
for (const e of pick) await db.from('likes').insert({ event_id: e.id, user_id: uid });
console.log(`${work}: フォロー1作品・いいね${pick.length}件`);
for (const e of pick) console.log(`  ${e.event_date}${e.date_label ? `（${e.date_label}）` : ''} ${e.type} ${e.title.slice(0, 40)}`);
