// インスタ（FanHive の公式アカウント）に、ハイキュー!! の予定を自動で投稿する（柴野 2026-12-08）。
// インスタはハイキュー!! だけに絞っている。X は今までどおり、画像をドライブに置いて手で出す。
//
//   node --experimental-strip-types scripts/sns-schedule/instagram.mjs spot       きょうの直前の投稿（節目が無い日は何もしない）
//   node --experimental-strip-types scripts/sns-schedule/instagram.mjs monthly    月のまとめ（今月の予定・今月の誕生日・アプリ紹介）
//   … --dry                 投稿しない。sns-out/instagram/ に JPEG と本文を書き出すだけ（手元で確かめる用）
//   … --date 2026-12-05     日付を指定（spot のみ・試す用）
//
// 毎朝 GitHub Actions（.github/workflows/instagram.yml）が動かす。手順と鍵の入れ方は docs/INSTAGRAM.md
//
// 決めごと
// - 直前は1日1投稿。その日の予定が何件あっても、複数枚の投稿1つにまとめる（連投でスパム扱いされないように）
// - 画像は X 用と同じもの（spot.mjs・run.mjs が作る）。直前は「画像なし」の版（Decisions/2026-09-29-fanhive-sns-post-plan）。
//   ただし誕生日は、公式の画像がある版（柴野 2026-12-08）
// - インスタの API は、どこからでも開ける URL の JPEG しか受け取らないので、R2 に置いてから渡す
// - 同じ日に2回動いても2回出さない（R2 に「出した」印を置く）
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { r2Config, presignPut } from '../../api/_r2.ts';

const WORK = 'ハイキュー!!';
const TAGS = '#ハイキュー #ハイキュー!! #haikyuu #ハイキューグッズ #FanHive';
const FOOT = '予約の締切や発売日は、推し活アプリ「FanHive」がお知らせします📲\nアプリはプロフィールのリンクから';
const GRAPH = 'https://graph.instagram.com/v22.0';
const MAX_CAROUSEL = 10;

const args = process.argv.slice(2);
const mode = args.find((a) => a === 'spot' || a === 'monthly');
const DRY = args.includes('--dry');
const dateArg = args.includes('--date') ? args[args.indexOf('--date') + 1] : null;
if (!mode) { console.log('spot か monthly を指定する'); process.exit(1); }

const TODAY = dateArg ?? new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const mdw = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}(${WD[new Date(d + 'T00:00:00Z').getUTCDay()]})`;

const token = process.env.IG_ACCESS_TOKEN;
const r2 = r2Config();
if (!DRY && (!token || !r2)) {
  console.log('IG_ACCESS_TOKEN か R2_* が未設定なので何もしない（docs/INSTAGRAM.md）');
  process.exit(0);
}

// ── 投稿する画像と本文を決める ─────────────────────────────────
const node = (script, ...a) => execFileSync(process.execPath, [`scripts/sns-schedule/${script}`, ...a], { stdio: 'inherit' });

/** 直前: spot.mjs が作った、その日のハイキュー!! の画像（まとめ → 1件ずつ。画像ありの版は使わない） */
function spotPost() {
  node('spot.mjs', WORK, TODAY);
  const dir = path.join('sns-out', '直前', TODAY);
  if (!fs.existsSync(dir)) return null;
  const pngs = fs.readdirSync(dir).filter((f) => f.startsWith(`${WORK}_`) && f.endsWith('.png') && !/_(画像あり|ケーキの絵|公式サイトの画像)\.png$/.test(f));
  if (!pngs.length) return null;
  const summaries = pngs.filter((f) => f.startsWith(`${WORK}_まとめ_`)).sort();
  const cards = pngs.filter((f) => !f.startsWith(`${WORK}_まとめ_`)).sort();
  // 誕生日は、公式の画像（X の公式のお祝いの投稿）がある版を使う（柴野 2026-12-08）。無ければ文字だけの版
  const all = fs.readdirSync(dir);
  const pick = (f) => { const alt = f.replace(/\.png$/, '_画像あり.png'); return f.split('_')[1] === '誕生日' && all.includes(alt) ? alt : f; };
  // ファイル名は「作品_節目_題名_id.png」（spot.mjs の fileName）
  const items = cards.map((f) => { const [, kind, title] = f.replace(/\.png$/, '').split('_'); return { kind, title }; });
  const birthdays = items.filter((i) => i.kind === '誕生日');
  const others = items.filter((i) => i.kind !== '誕生日');
  const lines = [];
  if (birthdays.length && !others.length) {
    lines.push(`【${WORK}】${mdw(TODAY)} は${birthdays.map((b) => b.title.replace(/\s*の?誕生日$/, '').trim()).join('・')}の誕生日🎂`, '', 'おめでとう！');
  } else {
    lines.push(`【${WORK}】${mdw(TODAY)} の予定`, '');
    for (const i of items) lines.push(`・${i.kind}｜${i.title}`);
  }
  lines.push('', FOOT, '', TAGS);
  return { key: `spot-${TODAY}`, files: [...summaries, ...cards.map(pick)].map((f) => path.join(dir, f)), caption: lines.join('\n') };
}

/** 月のまとめ: run.mjs が作った今月の予定表（何枚か）・今月の誕生日・アプリ紹介 */
function monthlyPost() {
  node('run.mjs', WORK);
  const dir = path.join('sns-out', WORK);
  const month = TODAY.slice(0, 7);
  const all = fs.readdirSync(dir);
  const pages = all.filter((f) => new RegExp(`^${month}(-\\d+)?\\.png$`).test(f))
    .sort((a, b) => (+(a.match(/-(\d+)\.png$/)?.[1] ?? 0)) - (+(b.match(/-(\d+)\.png$/)?.[1] ?? 0)));
  const files = [...pages, ...all.filter((f) => f === `${month}_誕生日.png`), ...all.filter((f) => f === 'アプリ紹介_A.png')];
  if (!pages.length && files.length <= 1) return null;
  const m = +month.slice(5);
  const caption = [
    `【${WORK}】${m}月の予定まとめ📅`, '',
    'グッズの発売・予約締切・イベント・キャラの誕生日を、1か月分まとめました。',
    '保存しておくと便利です！', '',
    FOOT, '', TAGS,
  ].join('\n');
  return { key: `monthly-${month}`, files: files.map((f) => path.join(dir, f)), caption };
}

// ── JPEG にする（複数枚のときは 4:5 にそろえる・余白は画像の端の色）──────────
async function toJpegs(files, pad) {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
  const tab = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  const out = [];
  for (const f of files) {
    const src = `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
    await tab.setContent(`<body style="margin:0"><img id="i" src="${src}"></body>`);
    const { w, h, bg } = await tab.evaluate(async () => {
      const i = document.getElementById('i'); await i.decode();
      const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(i, 0, 0);
      const p = x.getImageData(4, i.naturalHeight - 4, 1, 1).data;
      return { w: i.naturalWidth, h: i.naturalHeight, bg: `rgb(${p[0]},${p[1]},${p[2]})` };
    });
    // 複数枚の投稿は1枚目の縦横比で全部が切り取られるので、短い画像は下に余白を足して 1080x1350 にする（上の作品の色の帯が浮かないように）
    const H = pad ? Math.max(1350, h) : h;
    await tab.setViewportSize({ width: w, height: H });
    await tab.setContent(`<body style="margin:0;width:${w}px;height:${H}px;background:${bg}"><img src="${src}" style="display:block"></body>`);
    await tab.evaluate(() => document.querySelector('img').decode());
    out.push(await tab.screenshot({ type: 'jpeg', quality: 92 }));
  }
  await browser.close();
  return out;
}

// ── R2 ──────────────────────────────────────────────────────
async function put(key, body, type) {
  const r = await fetch(presignPut(r2, key, type, body.length), { method: 'PUT', headers: { 'content-type': type, 'content-length': String(body.length) }, body });
  if (!r.ok) throw new Error(`R2 ${r.status} ${await r.text()}`);
  return `${r2.publicBase}/${key}`;
}
const posted = async (key) => (await fetch(`${r2.publicBase}/sns/instagram/posted/${key}.json`)).ok;

// ── インスタ ────────────────────────────────────────────────
async function ig(method, p, params = {}) {
  const body = new URLSearchParams({ ...params, access_token: token });
  const r = await fetch(method === 'GET' ? `${GRAPH}/${p}?${body}` : `${GRAPH}/${p}`, method === 'GET' ? {} : { method, body });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(`Instagram ${p}: ${JSON.stringify(j.error ?? j)}`);
  return j;
}
async function ready(id) {
  for (let i = 0; i < 30; i++) {
    const { status_code } = await ig('GET', id, { fields: 'status_code' });
    if (status_code === 'FINISHED') return;
    if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new Error(`Instagram の受け取りに失敗（${id}: ${status_code}）`);
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`Instagram の受け取りが終わらない（${id}）`);
}
async function publish(me, urls, caption) {
  let creation;
  if (urls.length === 1) {
    creation = (await ig('POST', `${me}/media`, { image_url: urls[0], caption })).id;
  } else {
    const children = [];
    for (const u of urls) { const { id } = await ig('POST', `${me}/media`, { image_url: u, is_carousel_item: 'true' }); await ready(id); children.push(id); }
    creation = (await ig('POST', `${me}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption })).id;
  }
  await ready(creation);
  return (await ig('POST', `${me}/media_publish`, { creation_id: creation })).id;
}

// ── 本体 ─────────────────────────────────────────────────────
const post = mode === 'spot' ? spotPost() : monthlyPost();
if (!post) { console.log(`${TODAY}: ${WORK} の${mode === 'spot' ? '直前の予定' : '月のまとめ'}は無い`); process.exit(0); }
if (!DRY && await posted(post.key)) { console.log(`${post.key}: もう投稿してある`); process.exit(0); }

// 10枚を超えるときは10枚ずつに分けて出す（本文に「1/2」）
const chunks = [];
for (let i = 0; i < post.files.length; i += MAX_CAROUSEL) chunks.push(post.files.slice(i, i + MAX_CAROUSEL));
for (const [n, files] of chunks.entries()) {
  const caption = chunks.length > 1 ? post.caption.replace(/\n/, `（${n + 1}/${chunks.length}）\n`) : post.caption;
  const jpegs = await toJpegs(files, files.length > 1);
  if (DRY) {
    const dir = path.join('sns-out', 'instagram', `${post.key}${chunks.length > 1 ? `-${n + 1}` : ''}`);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    jpegs.forEach((b, i) => fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(2, '0')}_${path.basename(files[i], '.png')}.jpg`), b));
    fs.writeFileSync(path.join(dir, '本文.txt'), caption);
    console.log(`--dry: ${dir}（${jpegs.length}枚）\n${caption}\n`);
    continue;
  }
  const urls = [];
  for (const [i, b] of jpegs.entries()) urls.push(await put(`sns/instagram/${post.key}/${n + 1}-${i + 1}.jpg`, b, 'image/jpeg'));
  const { user_id } = await ig('GET', 'me', { fields: 'user_id' });
  const id = await publish(user_id, urls, caption);
  console.log(`${post.key}: 投稿した（${id}・${urls.length}枚）`);
}
if (!DRY) await put(`sns/instagram/posted/${post.key}.json`, Buffer.from(JSON.stringify({ at: new Date().toISOString() })), 'application/json');
