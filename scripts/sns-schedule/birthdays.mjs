// SNS 用の「その作品の誕生日、ぜんぶ」の1枚（1080x1350 の PNG）。FanHive に入っているキャラの誕生日を、1月〜12月に並べる。
// 柴野 2026-12-03「ハイキューのまとめに、なんで誕生日が無いのかという反応があった。誕生日もあるよと伝えたい」
//
//   node scripts/sns-schedule/birthdays.mjs ハイキュー!!      sns-out/誕生日ぜんぶ/<作品名>.png に書き出す
//
// 読むのは本番の Supabase を anon key で（読み取りだけ）。予定表と同じく、画像は使わず自前の組版だけ。
// 名前が多くて入らないときは、文字を小さくして1枚に収める（描いて測る）
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { WORKS } from './works.mjs';
import { FOOT_CSS, footHtml } from './promo.mjs';

const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const targets = WORKS.filter((w) => names.includes(w.name));
if (!targets.length) { console.log('作品名を指定する（works.mjs の name と同じ）'); process.exit(1); }

const SUPABASE = 'https://jsgidtwxhueqgtvshdku.supabase.co/rest/v1';
const ANON = fs.readFileSync('src/lib/supabase.ts', 'utf8').match(/eyJ[^']+/)[0];
const get = async (q) => {
  const r = await fetch(`${SUPABASE}/${q}`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } });
  if (!r.ok) throw new Error(`Supabase ${r.status} ${await r.text()}`);
  return r.json();
};
const TODAY = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isBirthday = (e) => /誕生日/.test(e.category ?? '') && !/イベント|グルメ|キャンペーン|アニメ/.test(e.category ?? '');

async function load(work) {
  const [w] = await get(`works?select=id&name=eq.${encodeURIComponent(work.name)}`);
  const events = await get(`events?select=title,event_date,category&work_id=eq.${w.id}&pool=eq.0&event_date=gte.${TODAY}&category=like.*${encodeURIComponent('誕生日')}*&limit=1000`);
  // 1人1回（これからの1年で一番近い日）。名前は「◯◯の誕生日」「◯◯ 誕生日」から
  const byName = new Map();
  for (const e of events.filter(isBirthday)) {
    const name = e.title.replace(/\s*の?誕生日$/, '').trim();
    if (!byName.has(name) || e.event_date < byName.get(name)) byName.set(name, e.event_date);
  }
  const months = Array.from({ length: 12 }, () => []);
  for (const [name, d] of byName) months[+d.slice(5, 7) - 1].push({ day: +d.slice(8, 10), name });
  for (const m of months) m.sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
  return { months, total: byName.size };
}

// 折り返すときは区切り（・＝の前後・「の」の前・「区」の後）でだけ折る（「アッカーマ／ン」のように1文字だけ落ちないように）
const brk = (s) => s.replace(/([・＝])/g, '$1<wbr>').replace(/(.)の/g, '$1<wbr>の').replace(/区/g, '区<wbr>');

function html(work, { months, total }, fs_, ncol = 4, wrap = false) {
  const cols = months.map((list, i) => `<section class="mo">
      <h3><span class="n">${i + 1}</span><span class="u">月</span></h3>
      <ol>${list.map((p) => `<li><span class="d">${p.day}</span><span class="nm">${brk(esc(p.name))}</span></li>`).join('')}</ol>
    </section>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;600;700;800;900&display=block">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    :root { --work: ${work.color}; --fs: ${fs_}px; --cols: ${ncol}; }
    body { width: 1080px; height: 1350px; overflow: hidden; background: #fffdf7; color: #1d1d1f; border-top: 18px solid var(--work);
      font-family: "Noto Sans JP", sans-serif; padding: 34px 56px 36px; display: flex; flex-direction: column; }
    .head { display: flex; align-items: flex-end; justify-content: space-between; padding-bottom: 16px; border-bottom: 5px solid var(--work); }
    .work { font-size: 58px; font-weight: 900; line-height: 1.2; display: inline-block; padding: 2px 6px 2px 0; ${work.title} }
    .title { font-size: 46px; font-weight: 900; line-height: 1.15; margin-top: 4px; }
    .count { text-align: right; line-height: 1; white-space: nowrap; }
    .count b { font-size: 120px; font-weight: 900; letter-spacing: -.03em; ${work.title} }
    .count span { font-size: 36px; font-weight: 900; margin-left: 4px; }
    .grid { flex: 1; min-height: 0; columns: var(--cols); column-gap: 30px; column-fill: auto; margin-top: 20px; overflow: hidden; }
    .mo { break-inside: avoid; padding-bottom: calc(var(--fs) * .9); }
    h3 { display: flex; align-items: baseline; gap: 2px; margin-bottom: 4px; }
    h3 .n { font-size: calc(var(--fs) * 1.9); font-weight: 900; color: var(--work); line-height: 1; }
    h3 .u { font-size: calc(var(--fs) * .95); font-weight: 800; color: #6b6b70; }
    ol { list-style: none; }
    li { display: grid; grid-template-columns: 1.6em minmax(0, 1fr); align-items: baseline; font-size: var(--fs); line-height: 1.42; }
    li .d { font-weight: 800; color: var(--work); font-variant-numeric: tabular-nums; }
    li .nm { font-weight: 700; ${wrap ? 'line-height: 1.2; padding: .11em 0; word-break: keep-all; overflow-wrap: normal;' : 'white-space: nowrap; overflow: hidden; text-overflow: ellipsis;'} }
    ${FOOT_CSS}
    .foot { margin-top: 18px; }
  </style></head><body>
    <div class="head">
      <div><div class="work">${esc(work.name)}</div><div class="title">キャラの誕生日、ぜんぶ</div></div>
      <div class="count"><b>${total}</b><span>人</span></div>
    </div>
    <div class="grid">${cols}</div>
    ${footHtml()}
  </body></html>`;
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const tab = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
for (const work of targets) {
  const data = await load(work);
  // 一番多い月が欄に収まるまで文字を小さくする。4列で 16px まで下げても入らなければ（進撃の巨人の148人など）5列にし、
  // それでも長い名前（ダリウス・ベーア＝ヴァルブルン など）が切れるなら、名前を折り返す
  let size, ncol, wrap, ok = false;
  for ([ncol, size, wrap] of [[4, 30, false], [5, 20, false], [5, 20, true]]) {
    for (; size >= (ncol === 4 ? 16 : 13); size--) {
      await tab.setContent(html(work, data, size, ncol, wrap), { waitUntil: 'networkidle' });
      await tab.evaluate(() => document.fonts.ready);
      // 列に収まる（はみ出して次の列ができない）・名前が切れない
      ok = await tab.evaluate(() => { const g = document.querySelector('.grid'); return g.scrollWidth <= g.clientWidth + 1
        && [...document.querySelectorAll('.nm')].every((n) => n.scrollWidth <= n.clientWidth + 1); });
      if (ok) break;
    }
    if (ok) break;
  }
  if (!ok) console.log(`${work.name}: 収まらない（名前が切れているか、列からはみ出している）`);
  // 予定表（run.mjs）は作品のフォルダを作り直すたびに消すので、別のフォルダに出す
  const dir = path.join('sns-out', '誕生日ぜんぶ');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${work.name}.png`), await tab.screenshot());
  console.log(`${work.name}: ${data.total}人・${ncol}列・文字 ${size}px`);
}
await browser.close();
