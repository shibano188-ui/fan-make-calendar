// 記事（プレスリリース・コラボ情報サイト）から、作品のイベント（POP UP STORE・コラボカフェ・展示・キャンペーン・くじ）を予定にする。
// 店の巡回（_crawl.ts）はグッズしか拾えず、ちいかわの POP UP・コラボは 8月を最後に1件も入っていなかった（2026-12-01）。
// 公式の情報サイト（chiikawa-info.jp）は Cloudflare の確認画面でボットを通さない。X のアカウントの一覧も読めない。そこで:
//   PR TIMES       … コラボ先の会社のプレスリリース。robots.txt で許可（2026-12-01）
//   collabo-cafe.com … コラボ情報サイト。会場ごとの会期・営業時間・整理券・特設サイトまでまとまっている。robots.txt で許可（柴野・2026-12-02）
// 1kuji.com（一番くじ）は robots.txt で AI のクローラーを断っているので読まない。
//
// 流れ: 作品の一覧のページ（新しい順・1ページ）→ まだ見ていない記事のうち、題名に作品名が入るもの
//   → 本文を AI（parse-event の EXTRACT_PROMPT_RELEASE）で読む → 情報を送る と同じ登録（_submissions.ts の saveExtracted）。
//   同じ催しの予定があれば作らずにソースに足す（別の出どころで同じ催しが来ても二重にしない）。終わった予定は入れない。
// 1回に読む記事は全部で3件まで。一覧のページは出どころ×作品ごとに1時間に1回。見た記事は bot_state（出どころの key）に持つ。
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractWithRetry, EXTRACT_PROMPT_RELEASE } from './parse-event.js';
import { saveExtracted } from './_submissions.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

const UA = 'Mozilla/5.0 (compatible; FanHiveBot/1.0; +https://fanhive.jp)';
const PER_RUN = 3;
// 初めて見るとき・しばらく止まっていたときに、古い記事までさかのぼらない（終わった催しばかりになる）
const MAX_AGE_MS = 45 * 86400_000;

export interface Article { id: string; url: string; title: string; publishedAt: string }

interface ArticleSource {
  /** bot_state の key */
  key: string;
  /** 本文の前に付ける名前（AI に何の文かを伝える） */
  label: string;
  /** 一覧を読む間隔 */
  everyMs: number;
  /** 作品（works.name）→ その作品の一覧のページを決める語（slug）と、題名に入っていれば読む語（match）。ここに無い作品は読まない */
  works: Record<string, { slug: string; match: string }>;
  list: (slug: string) => Promise<Article[] | null>;
  read: (url: string) => Promise<{ text: string; image: string | null } | null>;
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&#8211;/g, '–').replace(/&#8230;/g, '…');
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');

async function getText(url: string): Promise<string | null> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!r?.ok) return null;
  return r.text().catch(() => null);
}

/** HTML を文字にする。外へのリンクは「文字 (URL)」にして残す（「溝口会場 特設サイト」のような受付・特設のページを AI が拾えるように） */
function htmlToText(html: string, selfHost: string): string {
  return decode(html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/g, '')
    .replace(/<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (m, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, '').trim();
      return href.includes(selfHost) || !label ? label : `${label} (${href})`;
    })
    .replace(/<br\s*\/?>|<\/(p|h\d|li|tr|td|th|div|dd|dt)>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t　]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

const ogImage = (html: string) => { const m = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1]; return m ? decode(m) : null; };

// ── PR TIMES ──
const PRTIMES: ArticleSource = {
  key: 'prtimes', label: 'プレスリリース', everyMs: 3600_000,
  // ハイキューを足した（柴野・2026-12-02）。題名は「ハイキュー!!」の「!!」が抜けた書き方もあるので「ハイキュー」で見る
  works: { 'ちいかわ': { slug: 'ちいかわ', match: 'ちいかわ' }, 'ハイキュー!!': { slug: 'ハイキュー', match: 'ハイキュー' } },
  list: async (keyword) => {
    const html = await getText(`https://prtimes.jp/topics/keywords/${encodeURIComponent(keyword)}`);
    if (!html) return null;
    const out: Article[] = [];
    for (const a of html.split('<article').slice(1)) {
      const m = a.match(/href="(\/main\/html\/rd\/p\/(\d+\.\d+)\.html)"[^>]*class="[^"]*link-title-item[^"]*"[^>]*>([\s\S]*?)<\/a>/);
      const t = a.match(/<time[^>]*datetime="([^"]+)"/);
      // 同じリリースが2回ずつ並ぶ（スマホ用とPC用の枠）
      if (!m || !t || out.some((r) => r.id === m[2])) continue;
      out.push({ id: m[2], url: `https://prtimes.jp${m[1]}`, title: decode(m[3].replace(/<[^>]+>/g, '')).trim(), publishedAt: t[1] });
    }
    return out;
  },
  read: async (url) => {
    const html = await getText(url);
    if (!html) return null;
    const start = html.indexOf('press-release-body');
    const text = htmlToText(start >= 0 ? html.slice(start).replace(/^[^>]*>/, '') : html, 'prtimes.jp');
    return { text: text.slice(0, 7000), image: ogImage(html) };
  },
};

// ── コラボカフェ（collabo-cafe.com）──
// 一覧: /events/category/<作品>/ の <article>（題名・期間・更新日）。本文は「この記事のポイント」から、
// 下に並ぶ別の記事の紹介（アニストの広告から先）の手前まで
const COLLABO_CAFE: ArticleSource = {
  key: 'collabocafe', label: 'コラボ情報サイトの記事', everyMs: 3600_000,
  works: { 'ちいかわ': { slug: 'chiikawa', match: 'ちいかわ' }, 'ハイキュー!!': { slug: 'haikyu', match: 'ハイキュー' } },
  list: async (slug) => {
    const html = await getText(`https://collabo-cafe.com/events/category/${slug}/`);
    if (!html) return null;
    const out: Article[] = [];
    for (const a of html.split('<article').slice(1)) {
      const m = a.match(/href="(https:\/\/collabo-cafe\.com\/events\/collabo\/([^/"]+)\/)"[^>]*title="([^"]*)"/);
      const d = a.match(/class="date gf updated">\s*(\d{4})\/(\d{2})\/(\d{2})/);
      if (!m || !d || out.some((r) => r.id === m[2])) continue;
      out.push({ id: m[2], url: m[1], title: decode(m[3]).trim(), publishedAt: `${d[1]}-${d[2]}-${d[3]}T00:00:00+09:00` });
    }
    return out;
  },
  read: async (url) => {
    const html = await getText(url);
    if (!html) return null;
    const text = htmlToText(html, 'collabo-cafe.com');
    const start = text.indexOf('この記事のポイント');
    if (start < 0) return null;
    // 「ちいかわの記事一覧」は本文の前（広告の境目）にも出るので、終わりの目印にしない
    const ends = ['人気作品のキャラクターグッズ', 'アニストでキャラクターグッズ', 'この記事を書いた人'].map((k) => text.indexOf(k, start)).filter((i) => i > 0);
    const body = text.slice(start, ends.length ? Math.min(...ends) : start + 7000).replace(/以下広告のあとに記事が続きます\n?/g, '');
    return { text: body.slice(0, 7000), image: ogImage(html) };
  },
};

const SOURCES = [PRTIMES, COLLABO_CAFE];

interface State { seen: Record<string, string>; listed: Record<string, string> }

/** 記事の出どころを1回ぶん進める */
export async function crawlArticles(db: Db, budgetMs: number): Promise<Record<string, unknown>> {
  const started = Date.now();
  const { data: bot } = await db.from('staff').select('user_id').eq('role', 'bot').limit(1).maybeSingle();
  if (!bot?.user_id) return { skipped: '運営アカウント（staff.role=bot）が無い' };
  const out = { read: 0, created: 0, merged: 0, listed: [] as string[] };
  const states = new Map<ArticleSource, State>();
  const queue: { src: ArticleSource; workId: string; a: Article }[] = [];

  for (const src of SOURCES) {
    const { data: st } = await db.from('bot_state').select('value').eq('key', src.key).maybeSingle();
    const state: State = { seen: {}, listed: {}, ...((st?.value ?? {}) as Partial<State>) };
    states.set(src, state);
    for (const [work, { slug, match }] of Object.entries(src.works)) {
      const { data: w } = await db.from('works').select('id').eq('name', work).maybeSingle();
      if (!w?.id) continue;
      // 一覧は間隔をあけて読む。読みきれずに残した記事（pending）があれば、次の回も読む
      const pending = Object.values(state.seen).some((v) => v === 'pending');
      if (!pending && Date.parse(state.listed[work] ?? '') > Date.now() - src.everyMs) continue;
      const list = await src.list(slug).catch(() => null);
      if (!list) continue;
      state.listed[work] = new Date().toISOString();
      out.listed.push(`${src.key}:${work}`);
      for (const a of list) {
        if (state.seen[a.id] && state.seen[a.id] !== 'pending') continue;
        // 題名に作品名が入らないもの（ランキング・他社の話のついで）・古いものは読まない
        if (!norm(a.title).includes(norm(match)) || Date.parse(a.publishedAt) < Date.now() - MAX_AGE_MS) { state.seen[a.id] = new Date().toISOString(); continue; }
        queue.push({ src, workId: w.id as string, a });
      }
    }
  }

  for (const [i, { src, workId, a }] of queue.entries()) {
    const state = states.get(src)!;
    // 読みきれない分は次の回に回す
    if (i >= PER_RUN || Date.now() - started > budgetMs) { state.seen[a.id] = 'pending'; continue; }
    const got = await src.read(a.url).catch(() => null);
    state.seen[a.id] = new Date().toISOString();
    if (!got) continue;
    out.read++;
    const day = new Date(Date.parse(a.publishedAt) + 9 * 3600_000).toISOString().slice(0, 10);
    const context = `${src.label}\nリリース配信日: ${day}\n題名: ${a.title}\n\n${got.text}`;
    // forceOrderMade（文中の「予約」で予約ありにする）は使わない。記事には「予約・取り置き不可」のような文が多く、誤って予約ありになる
    const parsed = (await extractWithRetry(EXTRACT_PROMPT_RELEASE, context, 2000).catch(() => [])) as Record<string, unknown>[];
    // 開催の回（session）は残さない。POP UP の記事では「初日だけ12時から」「12/31 は休館」のような営業時間の違いを、
    // 指示しても AI が回にしてしまう（2026-12-02 試した）。受付の回（一次・二次の抽選など）だけ残す
    for (const p of parsed) {
      const pre = (Array.isArray(p.schedules) ? p.schedules : []).filter((x) => (x as { kind?: string }).kind === 'preorder');
      p.schedules = pre.length >= 2 ? pre : null;
    }
    const res = await saveExtracted(db, parsed, { url: a.url, workId, userId: bot.user_id as string, image: got.image, skipPast: true });
    out.created += res.created.length;
    out.merged += res.merged.length;
  }

  // 見た記事の記録は90日で消す（一覧は新しい順の1ページだけなので、それより古いものは二度と出ない）
  const old = Date.now() - 90 * 86400_000;
  for (const [src, state] of states) {
    for (const [k, v] of Object.entries(state.seen)) if (v !== 'pending' && Date.parse(v) < old) delete state.seen[k];
    await db.from('bot_state').upsert({ key: src.key, value: state, updated_at: new Date().toISOString() });
  }
  return out;
}

/** 試し用（DB に書かない）: 出どころの一覧と本文を読む */
export const articleSources = { PRTIMES, COLLABO_CAFE };
