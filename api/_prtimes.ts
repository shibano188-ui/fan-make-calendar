// PR TIMES のプレスリリースから、作品のイベント（POP UP STORE・コラボカフェ・展示・キャンペーン）を予定にする（2026-12-01）。
// 店の巡回（_crawl.ts）はグッズしか拾えず、ちいかわの POP UP・コラボは 8月を最後に1件も入っていなかった。
// 公式の情報サイト（chiikawa-info.jp）は Cloudflare の確認画面でボットを通さない。X のアカウントの一覧も読めない。
// PR TIMES は robots.txt で許可していて、コラボ先の会社が会期・会場・時間をそろえて出すので、ここから読む。
//
// 流れ: 作品のキーワードのページ（新しい順・1ページ）→ まだ見ていないリリースのうち、題名に作品名が入るもの
//   → 本文を AI（parse-event の EXTRACT_PROMPT_RELEASE）で読む → 情報を送る と同じ登録（_submissions.ts の saveExtracted）。
//   同じ日・同じ名前の予定があれば作らずにソースに足す。終わった予定は入れない。
// 1回に読むリリースは2件まで。同じ作品のキーワードのページは3時間に1回。見たリリースは bot_state（key='prtimes'）に持つ。
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractWithRetry, forceOrderMade, EXTRACT_PROMPT_RELEASE } from './parse-event.js';
import { saveExtracted } from './_submissions.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

/** PR TIMES を見る作品（works.name と同じ表記）。キーワードのページは作品名そのまま */
const PRTIMES_WORKS = ['ちいかわ'];

const ORIGIN = 'https://prtimes.jp';
const UA = 'Mozilla/5.0 (compatible; FanHiveBot/1.0; +https://fanhive.jp)';
const LIST_EVERY_MS = 3 * 3600_000;
const PER_RUN = 2;
// 初めて見るとき・しばらく止まっていたときに、古いリリースまでさかのぼらない（終わった催しばかりになる）
const MAX_AGE_MS = 45 * 86400_000;

interface Release { id: string; url: string; title: string; publishedAt: string }
interface State { seen: Record<string, string>; listed: Record<string, string> }

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ');
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');

async function getText(url: string): Promise<string | null> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!r?.ok) return null;
  return r.text().catch(() => null);
}

/** キーワードのページのリリース（新しい順） */
export async function listReleases(work: string): Promise<Release[] | null> {
  const html = await getText(`${ORIGIN}/topics/keywords/${encodeURIComponent(work)}`);
  if (!html) return null;
  const out: Release[] = [];
  for (const a of html.split('<article').slice(1)) {
    const m = a.match(/href="(\/main\/html\/rd\/p\/(\d+\.\d+)\.html)"[^>]*class="[^"]*link-title-item[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    const t = a.match(/<time[^>]*datetime="([^"]+)"/);
    // 同じリリースが2回ずつ並ぶ（スマホ用とPC用の枠）
    if (!m || !t || out.some((r) => r.id === m[2])) continue;
    out.push({ id: m[2], url: `${ORIGIN}${m[1]}`, title: decode(m[3].replace(/<[^>]+>/g, '')).trim(), publishedAt: t[1] });
  }
  return out;
}

/** リリースの本文（タグを外した文字）と、ページの画像 */
export async function readRelease(url: string): Promise<{ text: string; image: string | null } | null> {
  const html = await getText(url);
  if (!html) return null;
  const start = html.indexOf('press-release-body');
  const body = (start >= 0 ? html.slice(start) : html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<br\s*\/?>|<\/(p|h\d|li|tr|div)>/g, '\n')
    .replace(/<[^>]+>/g, '');
  const text = decode(body).replace(/^[^>]*>/, '').replace(/[ \t　]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  return { text: text.slice(0, 6000), image: image ? decode(image) : null };
}

/** PR TIMES を1回ぶん進める */
export async function crawlPrTimes(db: Db, budgetMs: number): Promise<Record<string, unknown>> {
  const started = Date.now();
  const { data: bot } = await db.from('staff').select('user_id').eq('role', 'bot').limit(1).maybeSingle();
  if (!bot?.user_id) return { skipped: '運営アカウント（staff.role=bot）が無い' };
  const { data: st } = await db.from('bot_state').select('value').eq('key', 'prtimes').maybeSingle();
  const state: State = { seen: {}, listed: {}, ...((st?.value ?? {}) as Partial<State>) };
  const out = { read: 0, created: 0, merged: 0, listed: [] as string[] };

  const queue: { work: string; workId: string; r: Release }[] = [];
  for (const work of PRTIMES_WORKS) {
    const { data: w } = await db.from('works').select('id').eq('name', work).maybeSingle();
    if (!w?.id) continue;
    // キーワードのページは3時間に1回。読んだ一覧は持たないので、まだ見ていないものが残っていれば次の回も読む
    const pending = Object.values(state.seen).some((v) => v === 'pending');
    if (!pending && Date.parse(state.listed[work] ?? '') > Date.now() - LIST_EVERY_MS) continue;
    const list = await listReleases(work);
    if (!list) continue;
    state.listed[work] = new Date().toISOString();
    out.listed.push(work);
    for (const r of list) {
      if (state.seen[r.id] && state.seen[r.id] !== 'pending') continue;
      // 題名に作品名が入らないもの（ランキング・他社の話のついで）は読まない
      if (!norm(r.title).includes(norm(work)) || Date.parse(r.publishedAt) < Date.now() - MAX_AGE_MS) { state.seen[r.id] = new Date().toISOString(); continue; }
      queue.push({ work, workId: w.id as string, r });
    }
  }

  for (const [i, { workId, r }] of queue.entries()) {
    // 読みきれない分は次の回に回す
    if (i >= PER_RUN || Date.now() - started > budgetMs) { state.seen[r.id] = 'pending'; continue; }
    const rel = await readRelease(r.url);
    state.seen[r.id] = new Date().toISOString();
    if (!rel) continue;
    out.read++;
    const day = new Date(Date.parse(r.publishedAt) + 9 * 3600_000).toISOString().slice(0, 10);
    const context = `リリース配信日: ${day}\n題名: ${r.title}\n\n${rel.text}`;
    const parsed = (await extractWithRetry(EXTRACT_PROMPT_RELEASE, context, 1200).catch(() => [])) as Record<string, unknown>[];
    forceOrderMade(parsed, context);
    // 開催の回（session）は残さない。POP UP のリリースでは「初日だけ12時から」「12/31 は休館」のような営業時間の違いを、
    // 指示しても AI が回にしてしまう（2026-12-02 試した）。受付の回（一次・二次の抽選など）だけ残す
    for (const p of parsed) {
      const pre = (Array.isArray(p.schedules) ? p.schedules : []).filter((x) => (x as { kind?: string }).kind === 'preorder');
      p.schedules = pre.length >= 2 ? pre : null;
    }
    const res = await saveExtracted(db, parsed, { url: r.url, workId, userId: bot.user_id as string, image: rel.image, skipPast: true });
    out.created += res.created.length;
    out.merged += res.merged.length;
  }

  // 見たリリースの記録は90日で消す（キーワードのページは新しい順の1ページだけなので、それより古いものは二度と出ない）
  const old = Date.now() - 90 * 86400_000;
  for (const [k, v] of Object.entries(state.seen)) if (v !== 'pending' && Date.parse(v) < old) delete state.seen[k];
  await db.from('bot_state').upsert({ key: 'prtimes', value: state, updated_at: new Date().toISOString() });
  return out;
}
