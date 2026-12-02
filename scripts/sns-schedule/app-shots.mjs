// SNS 画像の「アプリ紹介」に載せる、アプリの画面（ホーム・カレンダー）を撮り直す。
//
//   node scripts/sns-schedule/app-shots.mjs                 アプリ紹介を作る作品ぶん（works.mjs の promo）
//   node scripts/sns-schedule/app-shots.mjs ハイキュー!!     作品を絞る
//
// 動画用のアカウント（~/.fanhive/video.json）を作品ごとに scripts/video/prepare.mjs でそろえて（その作品だけフォロー・
// その作品の予定にいいね）、本番の Web を開いて撮る。終わったら動画で使っているちいかわに戻す。
// 撮った画面は scripts/sns-schedule/assets/<作品名>/ に入れてコミットする（毎朝の GitHub Actions はログインできないので、撮った画面を使い回す）。
// ちいかわの画面は、作品の無いアプリ紹介用に assets/ の直下にも置く。
// カレンダーの点の色は、その作品の予定表の色にしてから撮る（アプリは作品を見た順にパレットから色を付けるので、作品を切り替えて撮ると色がばらばらになる）。
// カレンダーの「これから7日」（数が 0・1 だとさみしく見える）は消してから撮る。
// 予定の詳細は商品の画像で埋まるので撮らない
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createClient } from '@supabase/supabase-js';
import { WORKS } from './works.mjs';

const STATE = `${homedir()}/.fanhive/video.json`;
const BASE = 'https://fanhive.jp';
const ASSETS = 'scripts/sns-schedule/assets';
const VIDEO_WORK = 'ちいかわ';
// 使い方の案内（吹き出し）を全部「見た」ことにしてから開く（scripts/video/record.mjs と同じ）
const HINTS = ['cal-overview', 'cal-swipe', 'cal-visit', 'cal-fold', 'cal-undated', 'cal-icons', 'cal-custom', 'home-icon', 'ex-swipe', 'ex-stamp', 'ex-follow', 'item-share', 'my-fanstar', 'my-sync'];
const only = process.argv.slice(2);
const targets = only.length ? WORKS.filter((w) => only.includes(w.name)) : WORKS.filter((w) => w.promo);
const KEY = readFileSync('src/lib/supabase.ts', 'utf8').match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
// 点の色はサーバーの user_app_state.work_colors が起動時に手元へ上書きされるので、サーバー側に入れる（動画用のアカウントだけ）
const db = createClient('https://jsgidtwxhueqgtvshdku.supabase.co', KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const sess = JSON.parse(JSON.parse(readFileSync(STATE, 'utf8')).origins.find((o) => o.origin === BASE).localStorage.find((x) => x.name.endsWith('-auth-token')).value);
const { data: auth } = await db.auth.setSession({ access_token: sess.access_token, refresh_token: sess.refresh_token });
if (auth?.user?.email !== 'video@fanhive.jp') { console.error('動画用のアカウントにログインできない。止めます'); process.exit(1); }
const setColors = (colors) => db.from('user_app_state').upsert({ user_id: auth.user.id, work_colors: colors, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
const workId = async (name) => (await (await fetch(`https://jsgidtwxhueqgtvshdku.supabase.co/rest/v1/works?select=id&name=eq.${encodeURIComponent(name)}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })).json())[0]?.id;

const prepare = (work) => execFileSync('node', ['scripts/video/prepare.mjs', work], { stdio: ['ignore', 'ignore', 'inherit'] });
const b = await chromium.launch({ channel: 'chrome' });

/** ready: 読み込みが済んだら出る文字（読み込み中の灰色の枠を撮らないように） */
async function shot(file, ready, open, tidy, colors) {
  // iPhone の画面の比率（1:2.17）。比率を変えると画像の側で押しつぶされて見えるので、ここで決めたまま使う
  const ctx = await b.newContext({ viewport: { width: 400, height: 868 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', storageState: STATE });
  await ctx.addInitScript(({ ids, colors }) => {
    try {
      localStorage.setItem('fan_hints_seen', JSON.stringify(ids));
      if (colors) localStorage.setItem('fan_work_colors', JSON.stringify(colors));
    } catch { /* */ }
  }, { ids: HINTS, colors });
  const p = await ctx.newPage();
  await open(p);
  await p.getByText(ready).first().waitFor({ timeout: 60_000 });
  // 画像が出るのを待つ（読み込み中の空の枠を撮らないように。出ない画像があっても20秒で撮る）
  await p.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 20_000 }).catch(() => {});
  await p.waitForTimeout(1500);
  if (tidy) await p.evaluate(tidy);
  await p.screenshot({ path: file, type: 'jpeg', quality: 88 });
  await ctx.close();
}
// 「これから7日」の見出しと、その下の4つの数
const hideWeek = () => {
  const h = [...document.querySelectorAll('div')].find((d) => d.firstChild?.nodeValue === 'これから7日');
  h?.nextElementSibling?.remove();
  h?.remove();
};

for (const work of targets) {
  try {
  prepare(work.name);
  const colors = { [await workId(work.name)]: work.color };
  await setColors(colors);
  const dir = `${ASSETS}/${work.name}`;
  mkdirSync(dir, { recursive: true });
  // ホームはトップを読み込むと LP に飛ぶので、探すを開いてから画面の中で移る
  // 待つ文字は作品のカードに必ずあるもの（「新着を見る」は新着が無い作品では出ない）
  await shot(`${dir}/app-home.jpg`, 'この作品を探す', async (p) => {
    await p.goto(`${BASE}/explore`, { waitUntil: 'load' });
    await p.evaluate(() => { history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate')); });
  }, null, colors);
  await shot(`${dir}/app-board.jpg`, 'これから7日', (p) => p.goto(`${BASE}/saved`, { waitUntil: 'load' }), hideWeek, colors);
  if (work.name === VIDEO_WORK) for (const n of ['home', 'board']) copyFileSync(`${dir}/app-${n}.jpg`, `${ASSETS}/app-${n}.jpg`);
  console.log(`${work.name}: 撮った`);
  } catch (e) { console.error(`${work.name}: 撮れなかった`, e.message); } // 1作品で止めず、ほかの作品は撮る
}
await b.close();
// 動画用のアカウントを、動画で使っている作品に戻す
if (targets.at(-1)?.name !== VIDEO_WORK) prepare(VIDEO_WORK);
