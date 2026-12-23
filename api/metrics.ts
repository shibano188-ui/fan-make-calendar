import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { loginPage, dashboardPage, enrichPage } from './_dashboard-html.js';
import { planEnrich, applyEnrich } from './_enrich.js';
import { runBot } from './_bot.js';
import { sendPushes, fcmConfigured, type PushMessage } from './_fcm.js';
import { priceWatchStatus } from './_pricewatch.js';
import { collectAppStore, collectAppStoreAnalytics, collectPlay, collectRanks, type StoreResult } from './_stores.js';

// 指標まわりの入口。Hobbyプランは1デプロイ12関数までで、既に11個あるため
// 「集める・返す・見せる」の3つを1本にまとめてある。呼ばれ方で分岐する:
//
//   Authorization: Bearer <CRON_SECRET>   … 毎日のCron。metrics_daily に貯める
//   POST（pw=…）                          … パスワード確認。合えばCookieを置く
//   GET（Cookieあり）                      … データを埋め込んだダッシュボード
//   GET（Cookieなし）                      … パスワードの入力画面
//   GET ?key=<パスワード>                  … チームに配るリンク。Cookieを置いて本体へ飛ばす
//   ?enrich=1 / plan / apply（Cookieあり）  … 投稿済みグッズの手直し（下見→選ぶ→書き込み。_enrich.ts）
//   ?task=bot（Bearer <CRON_SECRET>）      … 運営のボット。pg_cron が10分おきに呼ぶ。
//                                           巡回を1か所（_crawl.ts）→ 残りの時間で投稿済みグッズの手直し（autoEnrich）
//
// 画面側からは一切通信しない。Service Worker や sessionStorage の状態で
// 「押しても何も起きない」が起きないようにするため。
//
// 集計の中身は SQL 側（collect_daily_metrics）。指標を足してもここは触らなくてよい。
//
// 過去を手で埋めるとき:
//   curl -H "Authorization: Bearer $CRON_SECRET" \
//        "https://fanhive.jp/api/metrics?from=2026-05-22"

// 指標は metrics_daily にあるものを全部返す（固定の一覧を持たない）。
// RevenueCat 側は名前がぶつからないよう rc_ を頭に付ける。

/** 日本時間の「今日」。Cronは03:00 JSTに走るので、前日は締まっている。 */
function todayJst(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function db() {
  const url = process.env.VITE_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

/** Cron本体。前日を確定させ、当日は途中経過＋いまの課金状態を入れる。 */
export async function collect(req: VercelRequest, res: VercelResponse) {
  const client = db();
  if (!client) return res.status(500).json({ error: 'Server config error' });

  const today = todayJst();
  const yesterday = addDays(today, -1);

  const from = typeof req.query.from === 'string' ? req.query.from : null;
  if (from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return res.status(400).json({ error: 'from must be YYYY-MM-DD' });
    const { data, error } = await client.rpc('backfill_daily_metrics', { from_day: from, to_day: yesterday });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true, backfilled: { from, to: yesterday, rows: data } });
  }

  const done = await client.rpc('collect_daily_metrics', { target_day: yesterday, include_snapshot: false });
  if (done.error) return res.status(500).json({ error: done.error.message });

  const now = await client.rpc('collect_daily_metrics', { target_day: today, include_snapshot: true });
  if (now.error) return res.status(500).json({ error: now.error.message });

  // 新しく来た人の内訳（アプリ・Web・テスト）。関数がまだ無い環境では飛ばす（sql/2026-10-08-screen-views.sql）
  for (const d of [yesterday, today]) await client.rpc('collect_acquisition_metrics', { target_day: d });

  // ストア側。失敗してもアプリ側の集計は成功扱いにする（片方の障害で全部止めない）
  let rc: { ok: boolean; detail: unknown } = { ok: false, detail: 'skipped' };
  try { rc = await collectRevenueCat(today); } catch (e) { rc = { ok: false, detail: String(e) }; }

  const stores = await collectStores(today, 7);

  // ヌシとランキング。ここに相乗りしているのは **Cron が2本までで空きが無い**から
  // （refresh-offers と、この metrics で埋まっている）。関数も12/12で足せない。
  let nushi: { ok: boolean; detail: unknown } = { ok: false, detail: 'skipped' };
  try { nushi = await collectNushi(client, today); } catch (e) { nushi = { ok: false, detail: String(e) }; }

  // 返事は Cron にしか届かないので、ストアの取り込みが止まったときに理由を追えるようログにも出す
  console.log('[metrics]', JSON.stringify({ revenuecat: rc, stores }));
  return res.status(200).json({ ok: true, days: [yesterday, today], revenuecat: rc, stores, nushi });
}

/** App Store と Google Play。どちらかが落ちても、もう片方とアプリ側の集計は止めない。 */
async function collectStores(today: string, days: number) {
  const run = async (f: () => Promise<StoreResult>) => {
    let r: StoreResult;
    try { r = await f(); } catch (e) { return { ok: false, detail: String(e) }; }
    if (!r.rows.length) return { ok: r.ok, detail: r.detail };
    const client = db();
    if (!client) return { ok: false, detail: 'Server config error' };
    const { error } = await client.from('metrics_daily').upsert(r.rows, { onConflict: 'day,source,metric' });
    return error ? { ok: false, detail: error.message } : { ok: r.ok, detail: r.detail };
  };
  const [appStore, play, appStoreAnalytics, ranks] = await Promise.all([
    run(() => collectAppStore(today, days)),
    // Play の CSV は1週間以上遅れて行が足されることがある。7日だと遅れた日を二度と拾えないので長めに読み直す
    run(() => collectPlay(today, Math.max(days, 35))),
    // 分析レポートは Apple が作った分を毎回まとめて取り直す（日数の指定は関係ない）
    run(() => collectAppStoreAnalytics()),
    // 検索とカテゴリの順位（今日の分だけ。過去は取れない）
    run(() => collectRanks(today)),
  ]);
  return { appStore, play, appStoreAnalytics, ranks };
}

/** ランキングの集計と、月初だけ走る前月の確定。
 *
 *  毎日: 今月を数え直す（ランキングは途中経過を見せるので当月が最新でないと意味がない）
 *  1日 : 前月を締めてヌシを確定する。締めた月は二度と変わらない
 *
 *  ここが失敗しても日次指標は成功扱いにする。順位が1日古くなるだけで、
 *  元データ（events / likes）から翌日また作り直せるため。
 */
async function collectNushi(
  client: ReturnType<typeof db> & object,
  today: string,
): Promise<{ ok: boolean; detail: unknown }> {
  const thisMonth = `${today.slice(0, 7)}-01`;

  const cur = await client.rpc('refresh_work_month_scores', { target_month: thisMonth });
  if (cur.error) return { ok: false, detail: cur.error.message };

  // 日付は JST（todayJst）なので、月初判定もそのまま JST で正しい
  if (!today.endsWith('-01')) return { ok: true, detail: { refreshed: thisMonth, rows: cur.data } };

  const d = new Date(`${thisMonth}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const prevMonth = d.toISOString().slice(0, 10);

  const fin = await client.rpc('finalize_nushi', { target_month: prevMonth });
  if (fin.error) return { ok: false, detail: fin.error.message };

  // 通知が失敗しても確定は成功扱い。席は既に確定しており、やり直すと二重に送ってしまう
  let notified: unknown = 'skipped';
  try { notified = await notifyNewNushi(client, prevMonth); } catch (e) { notified = String(e); }

  return { ok: true, detail: { refreshed: thisMonth, rows: cur.data, finalized: prevMonth, nushi: fin.data, notified } };
}

/** 新しく席に着いた人にだけ知らせる。
 *
 *  「なったときだけ通知。失ったときは知らせない」（仕様）。
 *  **前の月にも席に着いていた人には送らない** ＝ 続投は通知しない。
 *  毎月1日に1回しか呼ばれないので、ここが二重に走らない限り重複は出ない。
 */
async function notifyNewNushi(
  client: ReturnType<typeof db> & object,
  month: string,
): Promise<unknown> {
  const prev = new Date(`${month}T00:00:00Z`);
  prev.setUTCMonth(prev.getUTCMonth() - 1);
  const prevMonth = prev.toISOString().slice(0, 10);

  const [nowRes, beforeRes] = await Promise.all([
    client.from('work_nushi').select('work_id, user_id, rank').eq('month', month),
    client.from('work_nushi').select('work_id, user_id').eq('month', prevMonth),
  ]);
  if (nowRes.error) return nowRes.error.message;

  const held = new Set((beforeRes.data ?? []).map((r) => `${r.work_id}:${r.user_id}`));
  const fresh = (nowRes.data ?? []).filter((r) => !held.has(`${r.work_id}:${r.user_id}`));
  if (fresh.length === 0) return { newNushi: 0 };

  const { data: works } = await client
    .from('works').select('id, name').in('id', [...new Set(fresh.map((r) => r.work_id as string))]);
  const workName = new Map((works ?? []).map((w) => [w.id as string, w.name as string]));

  const rows = fresh.map((r) => ({
    user_id: r.user_id as string,
    kind: 'nushi',
    title: `${workName.get(r.work_id as string) ?? '作品'}のヌシになりました`,
    body: `先月の${r.rank}位です。作品の情報を直せるようになりました`,
    path: '/mypage',
    event_id: null,
  }));
  await client.from('notifications').insert(rows);

  if (!fcmConfigured()) return { newNushi: fresh.length, pushed: 0 };

  const { data: tokens } = await client
    .from('push_tokens').select('user_id, token').in('user_id', rows.map((r) => r.user_id));
  const byUser = new Map<string, string[]>();
  for (const t of tokens ?? []) {
    const list = byUser.get(t.user_id as string) ?? [];
    list.push(t.token as string);
    byUser.set(t.user_id as string, list);
  }

  const messages: PushMessage[] = [];
  for (const r of rows) {
    for (const token of byUser.get(r.user_id) ?? []) {
      messages.push({ token, title: r.title, body: r.body, data: { path: r.path } });
    }
  }
  if (messages.length === 0) return { newNushi: fresh.length, pushed: 0 };

  const { sent, failed } = await sendPushes(messages);
  return { newNushi: fresh.length, sent, failed };
}

/** 縦持ちの metrics_daily を「1日1行」に畳む。 */
async function series() {
  const client = db();
  if (!client) throw new Error('Server config error');

  // PostgREST は1回の応答が最大1000行（db-max-rows）。指標の本数×日数はすぐ
  // それを超えるので、range でページ送りして全部取る。
  const byDay = new Map<string, Record<string, number>>();
  const names = new Set<string>();
  const PAGE_SIZE = 1000;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('metrics_daily')
      .select('day, source, metric, value')
      .order('day', { ascending: true })
      .order('metric', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      const key = r.source === 'app' ? r.metric : `${r.source === 'revenuecat' ? 'rc' : r.source}_${r.metric}`;
      const row = byDay.get(r.day) ?? {};
      row[key] = Number(r.value);
      names.add(key);
      byDay.set(r.day, row);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }

  // LP（fanhive.jp/lp.html）の計測。src = 'test' は動作確認の分なので外す（sql/2026-09-30-lp-daily.sql）。
  // 同じ表に、共有ページ（/e/<id>・get.html）と体験ページ（/guide.html）の分も入っている。
  // 日ごとの合計はページごとに分けて <ページ>_page_views / <ページ>_download_clicks としてグラフに載せる
  // （2026-12-04 まで閲覧は全部 lp_page_views に足していて、LP の閲覧に共有ページの分が混ざっていた）。
  // 体験ページの場面（guide_steps）はグラフに載せない。経路・ボタン・場面の内訳は行のまま渡して画面側で期間に合わせて足す
  const lp: { day: string; src: string; placement: string; store: string; metric: string; value: number }[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('lp_daily')
      .select('day, src, placement, store, metric, value')
      .neq('src', 'test')
      .order('day', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) break; // 表がまだ無い環境では LP の欄が空になるだけ
    for (const r of data ?? []) {
      const v = Number(r.value);
      lp.push({ ...r, value: v });
      const page = lpPage(r.placement);
      if (!page || (r.metric !== 'page_views' && r.metric !== 'download_clicks')) continue;
      const key = `${page}_${r.metric}`;
      const row = byDay.get(r.day) ?? {};
      row[key] = (row[key] ?? 0) + v;
      names.add(key);
      byDay.set(r.day, row);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }

  // 体験ページで入力された推しの名前（sql/2026-12-04-guide-oshi-names.sql）。1年より古い行は DB が毎日消している。
  // 日（日本時間）× 名前で数えて渡し、画面側で期間に合わせて足す。名前は匿名の人が書いた文字なので、画面では必ず esc() を通す。
  // src = 'test' は動作確認の分なので外す。表がまだ無い環境では空
  const oshiCount = new Map<string, { day: string; name: string; value: number }>();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('guide_oshi_names')
      .select('name, created_at')
      .neq('src', 'test')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) break;
    for (const r of data ?? []) {
      const day = new Date(Date.parse(r.created_at) + 9 * 3600_000).toISOString().slice(0, 10);
      const k = `${day}|${r.name}`;
      const row = oshiCount.get(k) ?? { day, name: r.name as string, value: 0 };
      row.value++;
      oshiCount.set(k, row);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  const oshi = [...oshiCount.values()];

  // 新しく来た人が最初に開いたときの来た元（screen_views の最初の '/open'）。人ごとに1回だけ数える。
  // 行のまま渡して画面側で期間に合わせて足す。表がまだ無い環境では空
  const firstSeen = new Map<string, { day: string; platform: string; referrer: string | null }>();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('screen_views')
      .select('user_id, created_at, platform, referrer')
      .eq('path', '/open')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) break;
    for (const r of data ?? []) {
      if (firstSeen.has(r.user_id)) continue;
      const day = new Date(Date.parse(r.created_at) + 9 * 3600_000).toISOString().slice(0, 10);
      firstSeen.set(r.user_id, { day, platform: r.platform, referrer: r.referrer });
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  const refCount = new Map<string, { day: string; platform: string; referrer: string; value: number }>();
  for (const f of firstSeen.values()) {
    const referrer = f.referrer ?? '';
    const k = `${f.day}|${f.platform}|${referrer}`;
    const row = refCount.get(k) ?? { day: f.day, platform: f.platform, referrer, value: 0 };
    row.value++;
    refCount.set(k, row);
  }
  const ref = [...refCount.values()];

  // マイページの「バグ・改善の報告」（feedbacks）。新しい順に100件。名前は user_settings から引く。
  // 期間に関係なく出す（数が少なく、古いものも読み返したいため）。表がまだ無い環境では空
  // アンケートの回答（page='survey:…'）は数が多く、問い合わせを押し出すので入れない（下の surveys で集計する）
  const feedbacks: { at: string; kinds: string[]; body: string; platform: string | null; build: string | null; page: string | null; name: string | null }[] = [];
  const fbQuery = () => client
    .from('feedbacks')
    .select('user_id, kinds, body, platform, build, page, created_at, user_agent')
    .order('created_at', { ascending: false });
  let fb = await fbQuery().or('page.is.null,page.not.like.survey*').limit(100);
  // 絞り込みが通らなかったときも一覧を空にしない（多めに取って、ここで外す）
  if (fb.error) {
    fb = await fbQuery().limit(500);
    if (fb.data) fb.data = fb.data.filter((r) => !String(r.page ?? '').startsWith('survey')).slice(0, 100);
  }
  if (!fb.error && fb.data?.length) {
    // Google Play のテスト端末が打つ「anonymous」は出さない（src/lib/screenLog.ts の TEST_DEVICE_UA と同じ）
    fb.data = fb.data.filter((r) => !/OnePlus8Pro Build\/QKR1\.191246\.002/.test(String(r.user_agent ?? '')));
    const ids = [...new Set(fb.data.map((r) => r.user_id as string))];
    const { data: names } = await client.from('user_settings').select('user_id, display_name').in('user_id', ids);
    const nameOf = new Map((names ?? []).map((n) => [n.user_id as string, n.display_name as string | null]));
    for (const r of fb.data) {
      feedbacks.push({
        at: r.created_at, kinds: r.kinds ?? [], body: r.body ?? '',
        platform: r.platform, build: r.build, page: r.page, name: nameOf.get(r.user_id) ?? null,
      });
    }
  }

  const surveys = await surveyTallies(client);

  // 案内の最後の「FanHiveをどこで知りましたか？」の答え（user_acquisition の answer）。
  // 行のまま（日付・答え）渡して画面側で期間に合わせて足す。運営（owner）の分は外す。表がまだ無い環境では空
  const howFound: { day: string; value: string }[] = [];
  {
    const { data: owners } = await client.from('app_roles').select('user_id').eq('role', 'owner');
    const ownerIds = new Set((owners ?? []).map((o) => String(o.user_id)));
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from('user_acquisition')
        .select('user_id, value, created_at')
        .eq('kind', 'answer')
        .order('created_at', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) break;
      for (const r of data ?? []) {
        if (ownerIds.has(String(r.user_id))) continue;
        howFound.push({ day: new Date(Date.parse(r.created_at) + 9 * 3600_000).toISOString().slice(0, 10), value: r.value });
      }
      if (!data || data.length < PAGE_SIZE) break;
    }
  }

  const days = [...byDay.keys()].sort();
  const out: Record<string, (number | null)[]> = {};
  for (const m of names) out[m] = days.map((d) => byDay.get(d)?.[m] ?? null);

  // 値下げ・再入荷の見張りの様子（bot_state。_pricewatch.ts）。読めなければ出さない
  const priceWatch = await priceWatchStatus(client).catch(() => null);

  return { days, series: out, lp, oshi, ref, howFound, feedbacks, surveys, priceWatch, updatedAt: new Date().toISOString() };
}

type SurveyQuestionTally = { title: string; answered: number; counts: [string, number][]; nums: number[] };
type SurveyTally = { id: string; n: number; questions: SurveyQuestionTally[]; comments: { at: string; platform: string | null; text: string }[] };

/** アプリの中のアンケート（feedbacks の page='survey:<ID>'）をアンケートごとに集計する。
 *  本文の「#data {…}」の行（src/lib/survey.ts の buildSurveyBody）を読む。見出し→選んだ文言で入っているので、
 *  質問の一覧をここに持たなくてよい（次のアンケートでも触らずに済む）。同じ人が2回答えていたら新しい方だけ数える。
 *  運営（app_roles の owner）の回答は外す。
 *  #data の行が無い古いアンケート（2026-11）は、本文をそのまま「ひとこと」に並べる */
async function surveyTallies(client: NonNullable<ReturnType<typeof db>>): Promise<SurveyTally[]> {
  type Row = { user_id: string; page: string; body: string; platform: string | null; user_agent: string | null; created_at: string };
  const rows: Row[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await client.from('feedbacks')
      .select('user_id, page, body, platform, user_agent, created_at')
      .like('page', 'survey:%')
      .order('created_at', { ascending: false })
      .range(from, from + 999);
    if (error || !data?.length) break;
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
  }
  // 運営（app_roles の owner）の回答は数えない。試しに答えたものが混ざるため
  const { data: owners } = await client.from('app_roles').select('user_id').eq('role', 'owner');
  const ownerIds = new Set((owners ?? []).map((o) => String(o.user_id)));
  type Acc = { n: number; q: Map<string, { answered: number; counts: Map<string, number>; nums: number[] }>; comments: SurveyTally['comments'] };
  const byId = new Map<string, Acc>();
  const seen = new Set<string>();
  for (const r of rows) {
    // Google Play のテスト端末（feedbacks の一覧と同じ）
    if (/OnePlus8Pro Build\/QKR1\.191246\.002/.test(String(r.user_agent ?? ''))) continue;
    if (ownerIds.has(r.user_id)) continue;
    const id = r.page.slice('survey:'.length);
    if (seen.has(`${id}|${r.user_id}`)) continue;
    seen.add(`${id}|${r.user_id}`);
    const acc: Acc = byId.get(id) ?? { n: 0, q: new Map(), comments: [] };
    byId.set(id, acc);
    acc.n++;
    const lines = String(r.body ?? '').split('\n');
    const dataLine = lines.find((l) => l.startsWith('#data '));
    if (!dataLine) {
      acc.comments.push({ at: r.created_at, platform: r.platform, text: lines.slice(1).join('\n') });
      continue;
    }
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(dataLine.slice('#data '.length)) as Record<string, unknown>; } catch { continue; }
    for (const [title, v] of Object.entries(data)) {
      const q = acc.q.get(title) ?? { answered: 0, counts: new Map<string, number>(), nums: [] };
      acc.q.set(title, q);
      q.answered++;
      if (typeof v === 'number') { q.nums.push(v); continue; }
      for (const label of Array.isArray(v) ? v : [v]) {
        if (typeof label === 'string') q.counts.set(label, (q.counts.get(label) ?? 0) + 1);
      }
    }
    const freeAt = lines.findIndex((l) => l.startsWith('ひとこと: '));
    if (freeAt >= 0) {
      const text = [lines[freeAt].slice('ひとこと: '.length), ...lines.slice(freeAt + 1)].join('\n').trim();
      if (text) acc.comments.push({ at: r.created_at, platform: r.platform, text });
    }
  }
  return [...byId.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([id, acc]) => ({
      id, n: acc.n,
      questions: [...acc.q.entries()].map(([title, q]) => ({
        title, answered: q.answered, nums: q.nums,
        counts: [...q.counts.entries()].sort((a, b) => b[1] - a[1]),
      })),
      comments: acc.comments.slice(0, 300),
    }));
}

/**
 * lp_daily の placement が、どのページの数字か。
 *   LP 本体 … 閲覧は placement が空、ボタンは hero / mid / footer
 *   共有ページ … 閲覧は share（/e/<id>）、ボタンは get（get.html からそのままストアへ）
 *   体験ページ … 閲覧は guide、ボタンは guide（下の帯）/ guide_end（おわりの画面）
 * どれでもないもの（invalid など）はグラフに載せない（表には行のまま出る）
 */
function lpPage(placement: string): 'lp' | 'share' | 'guide' | null {
  if (['', 'hero', 'mid', 'footer'].includes(placement)) return 'lp';
  if (placement === 'share' || placement === 'get') return 'share';
  if (placement === 'guide' || placement === 'guide_end') return 'guide';
  return null;
}

/** RevenueCat から今の数字を取って metrics_daily に入れる。
 *
 *  返ってくる指標の名前を決め打ちしない。overview が返したものを
 *  そのまま metric 名として貯める（増えても減ってもコードを触らずに済む）。
 *  失敗しても呼び出し側は続行する＝アプリ側の集計は止めない。 */
async function collectRevenueCat(day: string): Promise<{ ok: boolean; detail: unknown }> {
  const key = process.env.REVENUECAT_API_KEY;
  const project = process.env.REVENUECAT_PROJECT_ID;
  if (!key || !project) return { ok: false, detail: 'REVENUECAT_API_KEY / REVENUECAT_PROJECT_ID が未設定' };

  const url = `https://api.revenuecat.com/v2/projects/${encodeURIComponent(project)}/metrics/overview`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  const text = await r.text();
  if (!r.ok) return { ok: false, detail: { status: r.status, body: text.slice(0, 600) } };

  let json: { metrics?: { id?: string; name?: string; value?: unknown; unit?: string }[] };
  try { json = JSON.parse(text); } catch { return { ok: false, detail: { parse: text.slice(0, 300) } }; }

  const list = Array.isArray(json.metrics) ? json.metrics : [];
  const rows = list
    .filter((m) => m && typeof m.id === 'string' && typeof m.value === 'number' && Number.isFinite(m.value))
    .map((m) => ({ day, source: 'revenuecat', metric: m.id as string, value: m.value as number }));
  if (!rows.length) return { ok: false, detail: { metrics: list.slice(0, 8) } };

  const client = db();
  if (!client) return { ok: false, detail: 'Server config error' };
  const { error } = await client.from('metrics_daily').upsert(rows, { onConflict: 'day,source,metric' });
  if (error) return { ok: false, detail: error.message };

  return { ok: true, detail: { saved: rows.length, ids: list.map((m) => ({ id: m.id, name: m.name, unit: m.unit })) } };
}

/** <script> の中に安全に置ける JSON。`</script>` で抜けられないようにする。 */
function embed(v: unknown): string {
  return JSON.stringify(v).replace(/</g, '\\u003c');
}

function cookieToken(req: VercelRequest): string {
  const raw = req.headers.cookie ?? '';
  const hit = raw.split(';').map((c) => c.trim()).find((c) => c.startsWith('fh_m='));
  return hit ? decodeURIComponent(hit.slice(5)) : '';
}

/** 30日もつ。HttpOnly なので画面側のJavaScriptからは触れない */
function sessionCookie(pass: string): string {
  return `fh_m=${encodeURIComponent(pass)}; Path=/api/metrics; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
}

function html(res: VercelResponse, body: string, status = 200) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return res.status(status).send(body);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // ① Cron（Vercel が Authorization: Bearer <CRON_SECRET> を付けて呼ぶ）
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && (req.headers.authorization ?? '') === `Bearer ${cronSecret}`) {
    if (req.query.task === 'bot') {
      const client = db();
      if (!client) return res.status(500).json({ error: 'Server config error' });
      // 中身は _bot.ts。2026-11-21 から GitHub Actions で回している。ここは古い pg_cron・手で回すとき用（20分に1回に絞る）
      const r = await runBot(client, { everyOther: true });
      return res.status(200).json(r);
    }
    return collect(req, res);
  }

  const pass = process.env.METRICS_TOKEN;
  if (!pass) return html(res, loginPage('サーバー側のパスワードが未設定です'), 500);

  // 投稿済みグッズの手直し。本番のデータを書き換えるので、ダッシュボードと同じパスワードの内側に置く
  if (typeof req.query.enrich === 'string' && cookieToken(req) === pass) {
    const client = db();
    if (!client) return res.status(500).json({ error: 'Server config error' });
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.enrich === 'plan') {
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 12));
      return res.status(200).json(await planEnrich(client, offset, limit));
    }
    if (req.query.enrich === 'apply' && req.method === 'POST') {
      const changes = ((req.body ?? {}) as { changes?: unknown }).changes;
      if (!Array.isArray(changes) || changes.length > 50) return res.status(400).json({ error: 'changes required (<=50)' });
      return res.status(200).json(await applyEnrich(client, changes));
    }
    return html(res, enrichPage());
  }

  // ② パスワードの送信
  if (req.method === 'POST') {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const given = typeof body.pw === 'string' ? body.pw : '';
    if (given !== pass) return html(res, loginPage('パスワードが違います'), 401);
    res.setHeader('Set-Cookie', sessionCookie(pass));
    return render(res);
  }

  // ②' チームに配るリンク（?key=パスワード）。Cookieを置いてから key を消したURLへ飛ばす
  //     （アドレスバーや履歴にパスワードを残さないため）
  if (typeof req.query.key === 'string') {
    if (req.query.key !== pass) return html(res, loginPage('リンクが古いか、間違っています'), 401);
    // Notion に埋め込む用（?key=…&embed=1）。埋め込みの中ではブラウザが Cookie を送らない（よそのサイトの中なので）ため、
    // Cookie を置いて飛ばすと毎回パスワードの画面になる。その場で表示する（期間の切り替えなどは画面の中だけで動く）
    if (req.query.embed === '1') return render(res);
    res.setHeader('Set-Cookie', sessionCookie(pass));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', '/api/metrics');
    return res.status(302).end();
  }

  // ③ 表示（?rc=1 を付けると RevenueCat の取り込みをその場で走らせて結果を返す。
  //     返ってくる指標の名前を確かめるための確認用。パスワードで守られている）
  if (cookieToken(req) === pass) {
    if (req.query.rc) {
      const day = todayJst();
      let out: { ok: boolean; detail: unknown };
      try { out = await collectRevenueCat(day); } catch (e) { out = { ok: false, detail: String(e) }; }
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ day, ...out });
    }
    // ?stores=1&days=60 で、ストア側をその場で取り直す（過去を埋める・設定の確認用）
    if (req.query.stores) {
      const days = Math.min(400, Math.max(1, Number(req.query.days) || 7));
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(await collectStores(todayJst(), days));
    }
    return render(res);
  }
  return html(res, loginPage(''));
}

async function render(res: VercelResponse) {
  try {
    const data = await series();
    return html(res, dashboardPage(embed(data)));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return html(res, loginPage('データの読み込みに失敗しました: ' + msg), 500);
  }
}
