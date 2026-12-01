// インスタの動画の素材（アプリの画面の録画）を、場面ごとに撮る。
//
//   node scripts/video/prepare.mjs ちいかわ          ← 先にアカウントの中身をそろえる
//   node scripts/video/record.mjs ちいかわ <出力先フォルダ>
//
// 動画用のアカウント（~/.fanhive/video.json）で本番（fanhive.jp）を開き、台本どおりに触って録画する。
// 場面ごとに別のファイル（raw/<場面>.mp4）にし、読み込みが済んだ時刻を clips.json に残す（compose.mjs が頭を切る）。
// 録画は「3倍の細かさのスクショを撮り続けて、コマの時刻から動画に組む」形。Playwright の recordVideo（WebKit）も
// Chrome の画面中継・CDP のスクショも、端末の画素の細かさ（3倍）を無視して 1倍で録り、1080 幅に広げるとぼやけた（2026-12-02）。
// page.screenshot だけが 3倍（1320x2157）で撮れる。1枚 60ms ほどかかるので、ブラウザのアニメーションを RATE 倍の速さに落とし、
// 台本の待ち・スクロールも同じだけゆっくりにして撮る。動画にするときに時刻を RATE 倍に縮めるので、仕上がりは実際の速さになる
// 画面は iPhone の 6.9 インチ（440pt 幅）。ステータスバーは録れないので、compose.mjs が実機のスクショから重ねる。
// そのぶん高さを 1920 − ステータスバーにしてある（1080 幅に縮めたとき 1920 になるように）。
//
// AI っぽく見せないため、スクロールは1回ごとの量と間を少しずつ変える（人の指の速さ）。
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const work = process.argv[2];
const outDir = process.argv[3];
if (!work || !outDir) { console.error('usage: node scripts/video/record.mjs <作品名> <出力先>'); process.exit(1); }
const rest = process.argv.slice(4);
// --icon=<画像> … ホームの作品の丸に選ぶ画像（キャラの顔の正方形）。カレンダーの点もこの画像のドット絵になる
const iconPath = rest.find((a) => a.startsWith('--icon='))?.slice(7);
const only = rest.filter((a) => !a.startsWith('--')); // 場面の名前を並べると、それだけ撮る
mkdirSync(join(outDir, 'stills'), { recursive: true });
// アイコンの場面で選んだ画像（localStorage の fan_work_images）。ほかの場面も同じ画像で開く
let workImages = null;
mkdirSync(join(outDir, 'raw'), { recursive: true });

const BASE = 'https://fanhive.jp';
const STATE = `${homedir()}/.fanhive/video.json`;
// 1320x2868（実機のスクショ）のうち上 189px がステータスバー。録画は残りの高さを 1080 幅に縮めて 1920 − 155 にする
const W = 440, H = Math.round((1920 - Math.round(189 * 1080 / 1320)) * 440 / 1080);
const HINTS = ['cal-overview', 'cal-swipe', 'cal-visit', 'cal-fold', 'cal-undated', 'cal-icons', 'cal-custom', 'home-icon', 'ex-swipe', 'ex-stamp', 'ex-follow', 'item-share', 'my-fanstar', 'my-sync'];

// 作品の id と、いいね済みの予定（詳細の場面に使う）を引く
const KEY = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8').match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
const db = createClient('https://jsgidtwxhueqgtvshdku.supabase.co', KEY, { auth: { persistSession: false } });
const { data: w } = await db.from('works').select('id').eq('name', work).maybeSingle();
if (!w) { console.error(`作品が無い: ${work}`); process.exit(1); }
const sess = JSON.parse(JSON.parse(readFileSync(STATE, 'utf8')).origins.find((o) => o.origin === BASE).localStorage.find((x) => x.name.endsWith('-auth-token')).value);
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const { data: liked } = await db.from('likes').select('events(id, title, type, event_date, preorder_end_date, image_url)').eq('user_id', sess.user.id);
const likedEvents = (liked ?? []).map((r) => r.events).filter(Boolean);
// 詳細で見せる予定: 予約の締切が近いグッズ（「あと◯日」と状態の段が出る）。無ければ発売の近いもの
const detail = likedEvents.filter((e) => e.preorder_end_date && e.preorder_end_date >= today).sort((a, b) => a.preorder_end_date.localeCompare(b.preorder_end_date))[0]
  ?? likedEvents.filter((e) => e.type === 'goods').sort((a, b) => a.event_date.localeCompare(b.event_date))[0];

const rnd = (a, b) => a + Math.random() * (b - a);
const RATE = 0.5;
/** 仕上がりで ms ミリ秒ぶん待つ（撮るときは 1/RATE 倍ゆっくり） */
const wait = (p, ms) => p.waitForTimeout(ms / RATE);
/** 人の指くらいの速さで下へ（量と間を少しずつ変える）。スマホの WebKit はマウスのホイールが使えないので、
 *  (x, y) の下にあるスクロールできる箱（無ければページ）をページの中で少しずつ動かす */
async function scrollBy(p, total, { x = W / 2, y = H * 0.6 } = {}) {
  let done = 0;
  while (done < total) {
    const step = Math.min(total - done, rnd(18, 34));
    await p.evaluate(({ x, y, step }) => {
      let el = document.elementFromPoint(x, y);
      while (el && el !== document.body) {
        const st = getComputedStyle(el);
        if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2) break;
        el = el.parentElement;
      }
      (el && el !== document.body ? el : document.scrollingElement).scrollBy(0, step);
    }, { x, y, step });
    done += step;
    await wait(p, rnd(12, 22));
  }
}
/** 画面の中でホームへ移る（トップを読み込み直すと LP に飛ぶので。index.html） */
const goHome = (p) => p.evaluate(() => { history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate')); });

const b = await chromium.launch({ channel: 'chrome' });
const clips = {};
async function scene(name, fn) {
  if (only.length && !only.includes(name)) return;
  const ctx = await b.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ja-JP', timezoneId: 'Asia/Tokyo',
    storageState: STATE,
  });
  // 使い方の案内（吹き出し）を全部「見た」ことにしてから開く
  await ctx.addInitScript(({ ids, imgs }) => {
    try {
      localStorage.setItem('fan_hints_seen', JSON.stringify(ids));
      if (imgs) localStorage.setItem('fan_work_images', imgs);
    } catch { /* */ }
  }, { ids: HINTS, imgs: workImages });
  const p = await ctx.newPage();
  // アニメーションを RATE 倍の速さにする（CSS のアニメーション・トランジション）
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: RATE });
  // 3倍の細かさのスクショを撮り続ける
  const frameDir = join(outDir, 'raw', `${name}-frames`);
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir, { recursive: true });
  const frames = [];
  let capturing = true;
  const t0 = Date.now();
  const loop = (async () => {
    while (capturing) {
      const t = Date.now();
      const buf = await p.screenshot({ type: 'jpeg', quality: 90 }).catch(() => null);
      if (!buf) { await p.waitForTimeout(30).catch(() => {}); continue; }
      const f = join(frameDir, `${String(frames.length).padStart(5, '0')}.jpg`);
      writeFileSync(f, buf);
      frames.push({ f, t: (t + Date.now()) / 2 });
    }
  })();
  let ready = 0;
  const markReady = () => { ready = Date.now(); };
  // 場面の中の目印（テーマの「作った結果が出た」「カレンダーが染まった」など）。compose.mjs が使う
  const markTimes = {};
  const mark = (k) => { markTimes[k] = Date.now(); };
  // 静止画（ポスターなどに使う）。ステータスバーは付かない
  const still = (k) => p.screenshot({ path: join(outDir, 'stills', `${k}.png`) });
  try { await fn(p, markReady, mark, still); } catch (e) { console.error(name, e); }
  await wait(p, 300);
  capturing = false;
  await loop;
  const tEnd = Date.now();
  await ctx.close();
  // コマを撮った時刻どおりの長さ（× RATE）で並べ、30fps の mp4 にする
  const dur = (i) => (((frames[i + 1]?.t ?? tEnd) - frames[i].t) / 1000) * RATE;
  const list = frames.map((x, i) => `file '${x.f}'\nduration ${dur(i).toFixed(4)}`).join('\n');
  const listPath = join(frameDir, 'list.txt');
  writeFileSync(listPath, `${list}\nfile '${frames.at(-1)?.f}'\n`);
  const out = join(outDir, 'raw', `${name}.mp4`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', out]);
  rmSync(frameDir, { recursive: true, force: true });
  const at = (t) => Math.max(0, ((t - (frames[0]?.t ?? t0)) / 1000) * RATE);
  const end = at(tEnd);
  const start = ready ? at(ready) : 0;
  const marks = Object.fromEntries(Object.entries(markTimes).map(([k, v]) => [k, Math.max(0, at(v) - start)]));
  clips[name] = { file: `raw/${name}.mp4`, start, end, marks };
  console.log(`${name}: ${(end - start).toFixed(1)}秒（頭 ${start.toFixed(1)}秒は読み込み・コマ ${frames.length}）`);
}

// アイコン: ホームの作品の丸を押して画像を選ぶ → 丸が変わる → カレンダーの点がキャラのドットになる（柴野・2026-12-02）
if (iconPath) {
  await scene('icon', async (p, ready, mark, still) => {
    await p.goto(`${BASE}/explore`, { waitUntil: 'networkidle' });
    await goHome(p);
    await wait(p, 3000); ready();
    await wait(p, 1200);
    const chooser = p.waitForEvent('filechooser');
    await p.locator('button[aria-label="作品アイコンを選ぶ"]').first().tap();
    await (await chooser).setFiles(iconPath);
    await wait(p, 1500);
    mark('picked');
    await wait(p, 1500);
    workImages = await p.evaluate(() => localStorage.getItem('fan_work_images'));
    await p.getByRole('button', { name: 'カレンダー' }).last().tap();
    await wait(p, 2000);
    mark('dots');
    await still('board-dots');
    await wait(p, 2500);
  });
}

// 探す: その作品で絞って、ゆっくり下へ。途中で1つにいいね
await scene('explore', async (p, ready, mark, still) => {
  await p.goto(`${BASE}/explore?work=${w.id}`, { waitUntil: 'networkidle' });
  await wait(p, 2500); ready();
  await wait(p, 1200);
  await still('explore');
  await scrollBy(p, 900);
  await wait(p, 900);
  // まだいいねしていないカードのいいねを1つ押す（画面に見えているもの）
  const hearts = p.locator('[data-event-id] button[aria-label="いいね"]');
  const n = await hearts.count();
  for (let i = 0; i < n; i++) {
    const h = hearts.nth(i);
    const box = await h.boundingBox();
    if (box && box.y > H * 0.25 && box.y < H * 0.8) { await h.tap(); break; }
  }
  await wait(p, 1500);
  await scrollBy(p, 700);
  await wait(p, 1500);
});

// ボード: 月のカレンダーのドット → 下へスクロールして、いいねした予定（あと何日・状態・未定）
await scene('board', async (p, ready) => {
  await p.goto(`${BASE}/saved`, { waitUntil: 'networkidle' });
  await wait(p, 2500); ready();
  await wait(p, 2200);
  await scrollBy(p, 650);
  await wait(p, 1600);
  await scrollBy(p, 380);
  await wait(p, 1800);
});

// 詳細: 締切の近いグッズ（あと何日・予約受付中などの段・日付）
await scene('detail', async (p, ready) => {
  if (!detail) return;
  await p.goto(`${BASE}/item/${detail.id}`, { waitUntil: 'networkidle' });
  await wait(p, 2500); ready();
  await wait(p, 1500);
  await scrollBy(p, 450);
  await wait(p, 2500);
});

// ホームのストーリー: ホーム → 作品の丸を押して新着をめくる
await scene('story', async (p, ready) => {
  await p.goto(`${BASE}/explore`, { waitUntil: 'networkidle' });
  await goHome(p);
  await wait(p, 3000); ready();
  await wait(p, 1500);
  const ring = p.locator(`button[aria-label="${work}の新着を1件ずつ見る"]`).first();
  if (await ring.count()) await ring.tap(); else console.error('story: 作品の丸が見つからない');
  await wait(p, 2200);
  for (let i = 0; i < 3; i++) { await p.mouse.click(W * 0.85, H * 0.5); await wait(p, rnd(1600, 2100)); }
});

// テーマ: 作品のキャラの色で3つ作る（柴野・2026-12-02「その作品のキャラにあったものでいくつか作る」）。
// 1つずつ別の場面（theme1〜3）にして、作った結果（result）と、染まったカレンダー（colored）の時刻に目印を付ける。
// AI で数秒〜十数秒かかる。待ちは編集で切る
const THEMES = {
  'ちいかわ': [
    ['ちいかわ', 'ちいかわの色。白とやさしいピンク、ほっぺの赤をアクセントに。角は丸く、ふんわり。'],
    ['ハチワレ', 'ハチワレの色。白と、澄んだ青。明るく、元気な感じで。'],
    ['うさぎ', 'うさぎの色。クリームがかった黄色と白。ポップで、にぎやかに。'],
  ],
  'ハイキュー!!': [
    ['烏野', '烏野高校の色。オレンジと黒。元気で、スポーティーに。'],
    ['青葉城西', '青葉城西の色。白とミントグリーン。さわやかに。'],
    ['音駒', '音駒高校の色。赤と黒。シャープに。'],
  ],
  '呪術廻戦': [
    ['虎杖', '虎杖悠仁の色。赤と黒。力強く。'],
    ['五条', '五条悟の色。白と、澄んだ空色。クールに。'],
    ['釘崎', '釘崎野薔薇の色。オレンジと茶色。きりっと。'],
  ],
}[work] ?? [[work, `${work}の雰囲気の色で。`]];
for (const [i, [, prompt]] of THEMES.entries()) {
  await scene(`theme${i + 1}`, async (p, ready, mark) => {
    await p.goto(`${BASE}/customize/theme`, { waitUntil: 'networkidle' });
    await wait(p, 2000); ready();
    await p.locator('textarea').first().tap();
    for (const ch of prompt) { await p.keyboard.type(ch); await wait(p, rnd(35, 90)); }
    await wait(p, 700);
    await p.getByRole('button', { name: '作る' }).tap();
    await p.getByRole('button', { name: '保存する' }).waitFor({ timeout: 60000 });
    mark('result');
    await wait(p, 1800);
    await p.getByRole('button', { name: '保存する' }).tap();
    await wait(p, 1200);
    // 染まったカレンダー（ボード）を見せる。読み込み直すと染まった色で開く
    await p.goto(`${BASE}/saved`, { waitUntil: 'networkidle' });
    await wait(p, 1500);
    mark('colored');
    await wait(p, 2500);
  });
}

await b.close();
// 一部の場面だけ撮り直したときは、前に撮った場面の記録に足す
const prev = (() => { try { return JSON.parse(readFileSync(join(outDir, 'clips.json'), 'utf8')).clips ?? {}; } catch { return {}; } })();
writeFileSync(join(outDir, 'clips.json'), JSON.stringify({ work, workId: w.id, detail: detail?.title ?? null, clips: { ...prev, ...clips } }, null, 2));
console.log(`→ ${outDir}/clips.json`);
