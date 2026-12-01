// インスタの動画の冒頭（約3.5秒）を作る。作り込んだ1枚（リソグラフ風のポスター）にキャッチコピーを刷り、
// 真ん中の画面へカメラが寄って、そのままボードの録画の最初のコマにつながる（柴野・2026-12-02「最初は作り込んだ画像で、そこからブワーッと広がって進む」）。
//
//   node scripts/video/opening.mjs <record.mjs の出力先> <書き出し先>
//
// 書き出すもの（書き出し先/冒頭/）:
//   冒頭.mp4            … 1080x1920・30fps・3.5秒。最後のコマ＝ボードの録画の最初のコマ
//   ポスター_文字なし.png … DaVinci で動きを付け直すとき用の土台
//   文字1.png・文字2.png … 1枚目・2枚目のキャッチコピー（透過）
//   画面の位置.json       … ポスターの中の画面の位置（寄る先）
//
// 刷り方はリソ（蛍光ピンク・青・黄色の版がわずかにずれる・紙のざらつき）。柴野の試作（ハチの巣 v5）で選んだ「リソ」に合わせた。
// 刷る予定は、動画用のアカウントがいいねした実際の予定（scripts/video/prepare.mjs）。
// 動きは「2枚目の文字が刷られる」と「画面に寄る」の2つだけ（AI っぽく見せないため）。
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

const src = process.argv[2];
const out = join(process.argv[3] ?? '', '冒頭');
if (!process.argv[3]) { console.error('usage: node scripts/video/opening.mjs <撮った場面のフォルダ> <書き出し先>'); process.exit(1); }
mkdirSync(out, { recursive: true });
const { work, clips } = JSON.parse(readFileSync(join(src, 'clips.json'), 'utf8'));
const tmp = join(tmpdir(), `fanhive-opening-${process.pid}`);
mkdirSync(join(tmp, 'f'), { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);
const mg = (...a) => execFileSync('magick', a, { encoding: 'utf8' });

const INK = { pink: '#ff48b0', blue: '#0078bf', yellow: '#ffe800', paper: '#f2f0ea', navy: '#1d2a6b' };
const ACCENT = { 'ちいかわ': INK.pink, 'ハイキュー!!': '#ff6c2f', '呪術廻戦': INK.blue }[work] ?? INK.pink;
const LINE1 = '予定も、締切の通知も、購入先も。';
const LINE2 = ['ぜんぶ1つで、', '**好き**に没頭してみない？'];

// ── 寄る先の画面＝ボードの録画の最初のコマ（ステータスバーを重ねたもの。compose.mjs の cut と同じ） ──
const board = clips.board;
const frame = join(tmp, 'board.png');
ff('-ss', String(board.start), '-i', join(src, board.file), '-frames:v', '1', frame);
const strip = join(tmp, 'strip.png');
mg(`${homedir()}/Desktop/FanHive-screenshots-build9/01-購入画面.png`, '-crop', '1320x189+0+0', '+repage', strip);
const barBg = mg(strip, '-format', '%[pixel:p{10,180}]', 'info:').trim();
const bg = mg(frame, '-format', '%[pixel:p{10,10}]', 'info:').trim();
const bar = join(tmp, 'bar.png');
mg(strip, '-fuzz', '6%', '-fill', bg, '-opaque', barBg, '-resize', '1080x155!', bar);
const screen = join(tmp, 'screen.png');
mg(bar, '(', frame, '-resize', '1080x1765!', ')', '-append', screen);
writeFileSync(join(out, '最後のコマ.png'), readFileSync(screen));
const screenB64 = readFileSync(screen).toString('base64');

// ── 刷る予定（いいねした予定から、日付の違うものを8つ） ──
const KEY = readFileSync(new URL('../../src/lib/supabase.ts', import.meta.url), 'utf8').match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
const db = createClient('https://jsgidtwxhueqgtvshdku.supabase.co', KEY, { auth: { persistSession: false } });
const sess = JSON.parse(JSON.parse(readFileSync(`${homedir()}/.fanhive/video.json`, 'utf8')).origins.find((o) => o.origin === 'https://fanhive.jp').localStorage.find((x) => x.name.endsWith('-auth-token')).value);
const { data: liked } = await db.from('likes').select('events(title, type, event_date, end_date, date_label, prefecture)').eq('user_id', sess.user.id);
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const days = (d) => Math.round((Date.parse(d) - Date.parse(today)) / 86400_000);
// 名前は短く（作品名・【】の注意書き・長い副題を落とす）
const short = (t) => {
  const s = t.replace(/【[^】]*】/g, '').replace(/ポップアップストア|POP UP STORE|POP UP SHOP/gi, 'POP UP').replace(/セブン‐イレブン/g, 'セブン')
    .replace(new RegExp(`^${work.replace(/[!?]/g, '\\$&')}\\s*`), '').replace(/\s*(×|x)\s*/g, '×').replace(/^[×\s]+/, '').trim();
  // 2行（全角18字ほど）まで。長いものは区切りの良いところ（空白・！）で切る
  if (s.length <= 18) return s;
  const cut = s.slice(0, 18).search(/[\s!！]+[^\s!！]*$/);
  return cut > 6 ? s.slice(0, cut) : `${s.slice(0, 17)}…`;
};
const evs = (liked ?? []).map((r) => r.events).filter(Boolean).sort((a, b) => a.event_date.localeCompare(b.event_date));
const picked = [];
const seenDate = new Map();
for (const e of evs) {
  const k = `${e.event_date}-${e.type}`;
  if (seenDate.has(k)) { seenDate.get(k).n++; continue; }
  const t = { e, n: 1 };
  seenDate.set(k, t);
  picked.push(t);
}
const tickets = picked.slice(0, 6).map(({ e, n }) => {
  const when = e.date_label ? `${Number(e.event_date.slice(5, 7))}月${e.date_label === '中' ? '' : e.date_label}` : e.end_date && e.end_date !== e.event_date ? `${md(e.event_date)}–${md(e.end_date)}` : md(e.event_date);
  const kind = e.date_label ? '日付未定' : e.type === 'event' ? (days(e.event_date) <= 0 ? '開催中' : '開催') : (days(e.event_date) > 0 ? `発売まで あと${days(e.event_date)}日` : '発売');
  const name = n > 1 && e.type === 'goods' ? `${short(e.title).split(/\s/)[0]} ほか${n}点` : short(e.title);
  return { when, kind, name };
});

// ── ポスター ──
const PHONE = { w: 470, x: (1080 - 470) / 2, y: 740 };
PHONE.h = Math.round(PHONE.w * 1920 / 1080);
const POS = [ // チケットの置き場所（左に3つ・右に3つ。画面の縁に少しだけかかる）
  { x: 18, y: 800, r: -5 }, { x: 34, y: 1110, r: 3 }, { x: 16, y: 1420, r: -3 },
  { x: 818, y: 860, r: 4 }, { x: 800, y: 1170, r: -3 }, { x: 822, y: 1470, r: 3 },
];
const COLORS = [INK.pink, INK.blue, INK.yellow];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const accent = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, `<span class="acc">$1</span>`);
/** 1行を2版で刷る（下の版を少しずらす＝リソの版ずれ） */
const ln = (l) => `<span class="ln"><span class="under">${accent(l)}</span><span class="top">${accent(l)}</span></span>`;
const html = ({ text1 = true, text2 = true, base = true, animate = true } = {}) => `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:${base ? INK.paper : 'transparent'}}
  .stage{position:absolute;inset:0;transform-origin:${PHONE.x + PHONE.w / 2}px ${PHONE.y + PHONE.h / 2}px;${animate ? 'animation:zoom .8s cubic-bezier(.7,0,.3,1) 2.7s both;' : ''}}
  @keyframes zoom{to{transform:translate(${540 - (PHONE.x + PHONE.w / 2)}px,${960 - (PHONE.y + PHONE.h / 2)}px) scale(${1080 / PHONE.w})}}
  .grain{position:absolute;inset:0;mix-blend-mode:multiply;opacity:.35;pointer-events:none}
  .dots{position:absolute;width:520px;height:520px;border-radius:50%;background:radial-gradient(${INK.yellow} 34%,transparent 36%) 0 0/22px 22px;mix-blend-mode:multiply;opacity:.9}
  .h{position:absolute;left:0;right:0;text-align:center;font-family:'Hiragino Sans';font-weight:900;color:${INK.blue};letter-spacing:.01em}
  .h span.ln{position:relative;display:inline-block;white-space:nowrap}
  .h span.under{position:absolute;left:4px;top:3px;color:${INK.pink};opacity:.7;mix-blend-mode:multiply;white-space:nowrap}
  .h span.top{position:relative}
  .acc{color:${ACCENT}}
  .h span.under .acc{color:${INK.blue}}
  .l1{top:300px;font-size:52px}
  .l2{top:420px;font-size:84px;line-height:1.18}
  ${animate ? `.l2{animation:press .18s steps(2,end) 1.25s both} @keyframes press{0%{opacity:0;transform:translate(6px,-4px)}100%{opacity:1;transform:none}}` : ''}
  .phone{position:absolute;left:${PHONE.x - 16}px;top:${PHONE.y - 16}px;width:${PHONE.w + 32}px;height:${PHONE.h + 32}px;border-radius:72px;background:${INK.navy}}
  .phone img{position:absolute;left:16px;top:16px;width:${PHONE.w}px;height:${PHONE.h}px;border-radius:56px}
  .tk{position:absolute;width:236px;padding:16px 18px 18px;border-radius:14px;font-family:'Hiragino Maru Gothic ProN';color:${INK.navy};mix-blend-mode:multiply}
  .tk::after{content:'';position:absolute;left:12px;right:12px;top:58%;border-top:4px dotted rgba(29,42,107,.35)}
  .tk b{display:block;font-family:'Hiragino Sans';font-weight:900;font-size:36px;line-height:1.05;white-space:nowrap}
  .tk i{display:block;font-style:normal;font-size:21px;margin-top:6px;opacity:.8}
  .tk em{display:block;font-style:normal;font-size:24px;margin-top:20px;line-height:1.25}
</style></head><body><div class="stage">
  ${base ? `
  <div class="dots" style="left:-180px;top:-140px"></div><div class="dots" style="right:-200px;top:1480px"></div>
  <div class="phone"><img src="data:image/png;base64,${screenB64}"></div>
  ${tickets.map((t, i) => { const p = POS[i]; return `<div class="tk" style="left:${p.x}px;top:${p.y}px;transform:rotate(${p.r}deg);background:${COLORS[i % 3]}${COLORS[i % 3] === INK.yellow ? '' : '99'}"><b style="${t.when.length > 8 ? 'font-size:30px' : ''}">${esc(t.when)}</b><i>${esc(t.kind)}</i><em>${esc(t.name)}</em></div>`; }).join('')}
  <svg class="grain" width="1080" height="1920"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .2  0 0 0 0 .2  0 0 0 0 .25  0 0 0 .55 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>` : ''}
  ${text1 ? `<div class="h l1">${ln(LINE1)}</div>` : ''}
  ${text2 ? `<div class="h l2">${LINE2.map(ln).join('<br>')}</div>` : ''}
</div></body></html>`;

const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
// DaVinci 用の部品
await p.setContent(html({ text1: false, text2: false, animate: false })); await p.screenshot({ path: join(out, 'ポスター_文字なし.png') });
await p.setContent(html({ base: false, text2: false, animate: false })); await p.screenshot({ path: join(out, '文字1.png'), omitBackground: true });
await p.setContent(html({ base: false, text1: false, animate: false })); await p.screenshot({ path: join(out, '文字2.png'), omitBackground: true });
writeFileSync(join(out, '画面の位置.json'), JSON.stringify({ x: PHONE.x, y: PHONE.y, w: PHONE.w, h: PHONE.h, scaleToFill: 1080 / PHONE.w }, null, 2));
// 動き: アニメーションを止めて、1コマずつ時刻を進めて撮る（30fps・3.5秒）
await p.setContent(html());
await p.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
const FPS = 30, LEN = 3.5;
for (let i = 0; i < FPS * LEN; i++) {
  await p.evaluate((ms) => document.getAnimations().forEach((a) => { a.currentTime = ms; }), (i / FPS) * 1000);
  await p.screenshot({ path: join(tmp, 'f', `${String(i).padStart(4, '0')}.png`) });
}
await b.close();
ff('-framerate', String(FPS), '-i', join(tmp, 'f', '%04d.png'), '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', join(out, '冒頭.mp4'));
rmSync(tmp, { recursive: true, force: true });
console.log(`→ ${out}（チケット ${tickets.length}枚: ${tickets.map((t) => `${t.when} ${t.name}`).join(' / ')}）`);
