import crypto from 'node:crypto';
import { gunzipSync } from 'node:zlib';

// ストア側の数字（ダウンロード・インストール）を取ってくる。api/metrics.ts の Cron から呼ぶ。
// どちらも「その日の行」を返すだけで、保存は呼び出し側がやる。
//
// ── App Store Connect（売上とトレンドのレポート） ────────────────
//   ASC_KEY_ID / ASC_ISSUER_ID / ASC_PRIVATE_KEY（.p8 の中身。改行は \n でよい）
//   ASC_VENDOR_NUMBER … ASC →「支払いと財務レポート」の左上に出る番号
//   日付は太平洋時間で締められ、翌日の昼ごろ（日本時間）に出る。出ていない日は 404 なので飛ばす。
//
// ── Google Play（Cloud Storage に毎日置かれる CSV） ────────────────
//   PLAY_REPORTS_BUCKET … Play Console →「レポートをダウンロード」→ 統計情報 の
//                         「Cloud Storage の URI をコピー」の gs://pubsite_prod_… 部分
//   鍵は FCM と同じサービスアカウント（FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY）。
//   Play Console の「ユーザーと権限」でそのメールを招待し、
//   「アプリ情報の閲覧と一括レポートのダウンロード」を付ける。反映に1日かかることがある。
//   CSV は月ごとのファイルに毎日行が足される形。UTF-16 で届く。

export type StoreRow = { day: string; source: string; metric: string; value: number };
export type StoreResult = { ok: boolean; detail: unknown; rows: StoreRow[] };

const APP_ID = '6801161205';
/** 記録の始まり（metrics_daily のアプリ側と揃える）。これより前は取りに行かない */
const START = '2026-05-22';
const PACKAGE = 'jp.llp.fanhive';

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ── App Store ────────────────────────────────────────────

function ascToken(): string | null {
  const kid = process.env.ASC_KEY_ID;
  const iss = process.env.ASC_ISSUER_ID;
  const key = process.env.ASC_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!kid || !iss || !key) return null;
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'ES256', kid, typ: 'JWT' })}.${b64({ iss, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1' })}`;
  // JWT の ES256 は r||s の64バイト。node の既定(DER)ではないので指定する
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${unsigned}.${sig}`;
}

/** 1日分の売上レポートを数える。まだ出ていない日は null。
 *  Product Type Identifier の頭の数字: 1=新規ダウンロード 3=再ダウンロード 7=アップデート。
 *  アプリ内課金の行（IA…）は Apple Identifier がアプリ本体と違うので、ここでは数えない。 */
async function ascDay(token: string, vendor: string, day: string): Promise<Record<string, number> | null> {
  const q = new URLSearchParams({
    'filter[frequency]': 'DAILY', 'filter[reportType]': 'SALES', 'filter[reportSubType]': 'SUMMARY',
    'filter[vendorNumber]': vendor, 'filter[reportDate]': day, 'filter[version]': '1_1',
  });
  const r = await fetch(`https://api.appstoreconnect.apple.com/v1/salesReports?${q}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/a-gzip' },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`ASC ${day} ${r.status}: ${(await r.text()).slice(0, 300)}`);

  const tsv = gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8');
  const [head, ...lines] = tsv.trim().split('\n');
  const col = head.split('\t');
  const at = (name: string) => col.indexOf(name);
  const iType = at('Product Type Identifier'), iUnits = at('Units'), iApp = at('Apple Identifier');

  const out = { downloads: 0, redownloads: 0, updates: 0 };
  for (const line of lines) {
    const c = line.split('\t');
    if (c[iApp] !== APP_ID) continue;
    const units = Number(c[iUnits]) || 0;
    const kind = c[iType]?.[0];
    if (kind === '1') out.downloads += units;
    else if (kind === '3') out.redownloads += units;
    else if (kind === '7') out.updates += units;
  }
  return out;
}

/** 直近 days 日を取り直す（遅れて出る日や、後から直る日があるので毎回まとめて上書きする）。 */
export async function collectAppStore(today: string, days = 7): Promise<StoreResult> {
  const vendor = process.env.ASC_VENDOR_NUMBER;
  const token = ascToken();
  if (!token || !vendor) return { ok: false, detail: 'ASC_KEY_ID / ASC_ISSUER_ID / ASC_PRIVATE_KEY / ASC_VENDOR_NUMBER が未設定', rows: [] };

  const rows: StoreRow[] = [];
  const missing: string[] = [];
  for (let i = 1; i <= days; i++) {
    const day = addDays(today, -i);
    // 404 は「まだ出ていない」か「その日は1件も無かった」。Apple は売上ゼロの日のレポートを作らない。
    // 3日以上前なら出揃っているので 0 として入れる（入れないとグラフが歯抜けになる）
    const got = await ascDay(token, vendor, day) ?? (i >= 3 ? { downloads: 0, redownloads: 0, updates: 0 } : null);
    if (!got) { missing.push(day); continue; }
    for (const [metric, value] of Object.entries(got)) rows.push({ day, source: 'asc', metric, value });
  }
  return { ok: true, detail: { saved: rows.length, notYet: missing }, rows };
}

// ── App Store の分析レポート（App Analytics） ────────────────────
//   売上レポートとは別物。App Store Connect の「App Analytics」と同じ数え方の「初回ダウンロード」と、
//   どこから入れたか（App Store の検索・ブラウズ・Web・他のアプリ）が取れる。鍵は売上と同じ（売上とレポート の役割で読める）。
//   申請（analyticsReportRequests）は一度作ればよく、Apple が毎日レポートを足していく。
//   申請を作るには Admin の鍵が要るので、2026-09-18 に一時的な Admin 鍵で作った。IDは秘密ではない。
const AN_ONGOING = 'e71ac8b7-2307-40ce-a85b-92a04771b65c';      // 毎日足される分（2026-09-17〜）
const AN_SNAPSHOT = 'a104d3a0-17fe-4225-a8db-675dc730e57c';     // 一度だけの過去分（2026-08-22〜09-18）
const AN_REPORT = 'App Downloads Standard';

/** どこから入れたか。Apple の Source Type を短い名前に寄せる */
function sourceKey(t: string): string {
  if (/search/i.test(t)) return 'search';
  if (/browse/i.test(t)) return 'browse';
  if (/web/i.test(t)) return 'web';
  if (/app referrer/i.test(t)) return 'app';
  return 'other';
}

async function ascGet(token: string, url: string): Promise<any> {
  const r = await fetch(url.startsWith('http') ? url : `https://api.appstoreconnect.apple.com${url}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error(`ASC analytics ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

/** 申請1つぶんの「App Downloads Standard」を、日ごとの数字にして返す。
 *  同じ日が複数のレポートに入っていることがあるので、処理日の新しいレポートの値で上書きする */
async function analyticsDays(token: string, requestId: string, into: Map<string, Record<string, number>>): Promise<number> {
  const reps = await ascGet(token, `/v1/analyticsReportRequests/${requestId}/reports?filter[name]=${encodeURIComponent(AN_REPORT)}`);
  const rep = reps.data?.[0];
  if (!rep) return 0;
  const instances: any[] = [];
  for (let url: string | null = `/v1/analyticsReports/${rep.id}/instances?filter[granularity]=DAILY&limit=200`; url;) {
    const page = await ascGet(token, url);
    instances.push(...(page.data ?? []));
    url = page.links?.next ?? null;
  }
  instances.sort((a, b) => String(a.attributes.processingDate).localeCompare(String(b.attributes.processingDate)));
  for (const ins of instances) {
    const perDay = new Map<string, Record<string, number>>();
    const segs = await ascGet(token, `/v1/analyticsReportInstances/${ins.id}/segments`);
    for (const seg of segs.data ?? []) {
      const buf = Buffer.from(await (await fetch(seg.attributes.url)).arrayBuffer());
      const [head, ...lines] = gunzipSync(buf).toString('utf8').trim().split('\n');
      const col = head.split('\t');
      const at = (n: string) => col.indexOf(n);
      const iDate = at('Date'), iType = at('Download Type'), iSrc = at('Source Type'), iCount = at('Counts'), iApp = at('App Apple Identifier');
      for (const line of lines) {
        const c = line.split('\t');
        if (iApp >= 0 && c[iApp] !== APP_ID) continue;
        const n = Number(c[iCount]) || 0;
        const row = perDay.get(c[iDate]) ?? { first_downloads: 0, redownloads: 0, updates: 0 };
        const type = c[iType] ?? '';
        if (/first-time/i.test(type)) {
          row.first_downloads += n;
          const k = `first_from_${sourceKey(c[iSrc] ?? '')}`;
          row[k] = (row[k] ?? 0) + n;
        } else if (/redownload/i.test(type)) row.redownloads += n;
        else if (/update/i.test(type)) row.updates += n;
        perDay.set(c[iDate], row);
      }
    }
    perDay.forEach((v, d) => into.set(d, v));
  }
  return instances.length;
}

/** 分析レポートを取り込む。過去分（一度だけ）→ 毎日分 の順に重ね、新しい方で上書きする */
export async function collectAppStoreAnalytics(): Promise<StoreResult> {
  const token = ascToken();
  if (!token) return { ok: false, detail: 'ASC_KEY_ID / ASC_ISSUER_ID / ASC_PRIVATE_KEY が未設定', rows: [] };
  const byDay = new Map<string, Record<string, number>>();
  const snapshot = await analyticsDays(token, AN_SNAPSHOT, byDay);
  const ongoing = await analyticsDays(token, AN_ONGOING, byDay);
  const rows: StoreRow[] = [];
  const SOURCES = ['search', 'browse', 'web', 'app', 'other'];
  byDay.forEach((v, day) => {
    if (day < START) return;
    // どこから入れたか は、その日に無かった経路も 0 で入れる（積み上げのグラフが歯抜けにならないように）
    for (const s of SOURCES) v[`first_from_${s}`] ??= 0;
    for (const [metric, value] of Object.entries(v)) rows.push({ day, source: 'asc_an', metric, value });
  });
  return { ok: true, detail: { days: byDay.size, reports: { snapshot, ongoing }, saved: rows.length }, rows };
}

// ── Google Play ──────────────────────────────────────────

let gcsToken: { value: string; expiresAt: number } | null = null;

async function googleToken(): Promise<string | null> {
  if (gcsToken && gcsToken.expiresAt > Date.now() + 60_000) return gcsToken.value;
  const email = process.env.FIREBASE_CLIENT_EMAIL;
  const key = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!email || !key) return null;
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: email, scope: 'https://www.googleapis.com/auth/devstorage.read_only',
    aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  if (!r.ok) throw new Error(`Google token ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = (await r.json()) as { access_token: string; expires_in?: number };
  gcsToken = { value: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return gcsToken.value;
}

/** CSV を「列名→値」の行に。先頭の BOM で UTF-16 か UTF-8 かを見分ける。 */
async function playCsv(token: string, bucket: string, object: string): Promise<Record<string, string>[] | null> {
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(object)}?alt=media`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GCS ${object} ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const text = (buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2).toString('utf16le') : buf.toString('utf8'))
    .replace(/^﻿/, '');
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const col = head.split(',');
  return lines.map((l) => {
    const c = l.split(',');
    return Object.fromEntries(col.map((name, i) => [name.trim(), (c[i] ?? '').trim()]));
  });
}

const PLAY_INSTALLS: Record<string, string> = {
  'Daily User Installs': 'installs',        // その日に初めて入れた人（端末ではなくアカウント単位）
  'Daily User Uninstalls': 'uninstalls',
  'Active Device Installs': 'active_devices', // その日に入っていた端末数
  'Total User Installs': 'total_user_installs', // これまでに入れた人の累計（消した人も含む）
};

/** 今月と先月のファイルを読んで、直近 days 日ぶんの行にする。 */
export async function collectPlay(today: string, days = 7): Promise<StoreResult> {
  const bucket = process.env.PLAY_REPORTS_BUCKET?.replace(/^gs:\/\//, '').split('/')[0];
  if (!bucket) return { ok: false, detail: 'PLAY_REPORTS_BUCKET が未設定', rows: [] };
  const token = await googleToken();
  if (!token) return { ok: false, detail: 'FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY が未設定', rows: [] };

  const since = [addDays(today, -days), START].sort()[1];
  const months: string[] = [];
  for (let d = `${since.slice(0, 7)}-01`; d <= today; ) {
    months.push(d.slice(0, 7).replace('-', ''));
    const n = new Date(`${d}T00:00:00Z`);
    n.setUTCMonth(n.getUTCMonth() + 1);
    d = n.toISOString().slice(0, 10);
  }

  const rows: StoreRow[] = [];
  const missing: string[] = [];
  for (const ym of months) {
    const installs = await playCsv(token, bucket, `stats/installs/installs_${PACKAGE}_${ym}_overview.csv`);
    if (!installs) { missing.push(`installs ${ym}`); continue; }
    for (const r of installs) {
      const day = r['Date'];
      if (!day || day < since) continue;
      for (const [csvName, metric] of Object.entries(PLAY_INSTALLS)) {
        const v = Number(r[csvName]);
        if (Number.isFinite(v) && r[csvName] !== '') rows.push({ day, source: 'play', metric, value: v });
      }
    }
  }
  return { ok: true, detail: { saved: rows.length, notYet: missing }, rows };
}

// ── ストアの順位 ─────────────────────────────────────────
//   検索の順位とカテゴリの順位を1日1回記録する（source = 'rank'）。どちらのストアも公式の数字は無いので、
//   誰でも見られるページから読む。値は順位（1が一番上）。読んだ範囲に無かった日は 0（＝圏外）を入れる。
//   取りに行けなかった日は行を入れない（圏外と区別するため）。
//   metric は「ios:推し活」「play:推し活」「ios_cat:エンタメ」の形。ダッシュボードは rank_ で始まるものを全部出すので、
//   言葉を足し引きするときは下の一覧だけ直せばよい。
//
//   iPhone の検索 … iTunes Search API の並び（App Store アプリの並びと同じではないので目安。上位200件まで）
//   Android の検索 … play.google.com の検索結果のページに出る順（ブラウザで見たときと同じ並び。25件ほどまで）
//   iPhone のカテゴリ … 無料のトップチャート（Apple の RSS。上位100位まで）

/** 順位を見る検索の言葉。宣伝で狙っている言葉に合わせて足し引きする */
export const RANK_TERMS = ['推し活', '推し活カレンダー', '推し カレンダー', 'グッズ 管理', 'オタ活', 'グッズ 予約'];
/** App Store のカテゴリ（1つ目 エンターテインメント・2つ目 ユーティリティ） */
const RANK_GENRES: [string, number][] = [['エンタメ', 6016], ['ユーティリティ', 6002]];

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** 一覧の中での位置（1始まり）。無ければ 0。 */
function position(ids: string[], id: string): number {
  return ids.indexOf(id) + 1;
}

async function iosSearch(term: string): Promise<number | null> {
  const u = `https://itunes.apple.com/search?country=jp&entity=software&limit=200&term=${encodeURIComponent(term)}`;
  const r = await fetch(u, { headers: { 'user-agent': UA } });
  if (!r.ok) return null;
  const j: any = await r.json().catch(() => null);
  if (!Array.isArray(j?.results)) return null;
  return position(j.results.map((x: any) => String(x.trackId)), APP_ID);
}

async function playSearch(term: string): Promise<number | null> {
  const u = `https://play.google.com/store/search?c=apps&hl=ja&gl=JP&q=${encodeURIComponent(term)}`;
  const r = await fetch(u, { headers: { 'user-agent': UA, 'accept-language': 'ja' } });
  if (!r.ok) return null;
  const html = await r.text();
  // ページに出る順に、重複を除いたパッケージ名を並べる。1件も無ければ読み方が変わったとみなす
  const ids = [...new Set([...html.matchAll(/details\?id=([A-Za-z0-9._]+)/g)].map(m => m[1]))];
  if (ids.length < 5) return null;
  return position(ids, PACKAGE);
}

async function iosGenre(genre: number): Promise<number | null> {
  const r = await fetch(`https://itunes.apple.com/jp/rss/topfreeapplications/limit=200/genre=${genre}/json`, { headers: { 'user-agent': UA } });
  if (!r.ok) return null;
  const j: any = await r.json().catch(() => null);
  const e = j?.feed?.entry;
  if (!Array.isArray(e)) return null;
  return position(e.map((x: any) => String(x?.id?.attributes?.['im:id'])), APP_ID);
}

/** 今日の順位。1つ読めなくても残りは記録する。 */
export async function collectRanks(today: string): Promise<StoreResult> {
  const jobs: [string, () => Promise<number | null>][] = [
    ...RANK_TERMS.map((t): [string, () => Promise<number | null>] => [`ios:${t}`, () => iosSearch(t)]),
    ...RANK_TERMS.map((t): [string, () => Promise<number | null>] => [`play:${t}`, () => playSearch(t)]),
    ...RANK_GENRES.map(([name, g]): [string, () => Promise<number | null>] => [`ios_cat:${name}`, () => iosGenre(g)]),
  ];
  const got = await Promise.all(jobs.map(async ([metric, f]) => {
    try { return [metric, await f()] as const; } catch { return [metric, null] as const; }
  }));
  const rows: StoreRow[] = [];
  const failed: string[] = [];
  for (const [metric, v] of got) {
    if (v == null) failed.push(metric);
    else rows.push({ day: today, source: 'rank', metric, value: v });
  }
  return { ok: failed.length === 0, detail: { saved: rows.length, failed }, rows };
}
