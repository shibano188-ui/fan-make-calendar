// record.mjs で撮った場面から、インスタの動画の素材と下書きを作る（1080x1920）。
//
//   node scripts/video/compose.mjs <record.mjs の出力先> <書き出し先>
//
// 書き出すもの（DaVinci Resolve で組む前提。AI っぽく見せないため、動きやトランジションは足さない）:
//   素材/NN_場面.mp4   … 場面ごとの画面録画（ステータスバーを重ねた 1080x1920・テロップなし・使える所だけ）
//   テロップ/NN.png    … テロップの透過 PNG（1080x1920。画面の上 14% より下・上 3 分の 1 に置く）
//   締め.png           … 最後の画面
//   テロップ表.md       … 何秒に、どの素材のどこを使い、どの文字を出すか
//   下書き.mp4          … 上を並べただけの下書き（音なし。音はインスタの中で商用ライブラリから足す）
//
// 構成は「型A: 積み上げオープニング → 1作品の実演」（Obsidian: reports/アプリ宣伝リール バズる型分析.md）に、
// 柴野の構成のテーマ（好きな色に染まる）を足したもの。秒は各場面の「読み込みが済んだ時刻」からの位置で決めるので、
// 作品を替えて撮り直しても同じ台本で組める。
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const src = process.argv[2];
const out = process.argv[3];
if (!src || !out) { console.error('usage: node scripts/video/compose.mjs <撮った場面のフォルダ> <書き出し先>'); process.exit(1); }
const { work, clips } = JSON.parse(readFileSync(join(src, 'clips.json'), 'utf8'));

// 作品ごとの強調の色（「好き」だけこの色にする）
const ACCENT = { 'ちいかわ': '#ff7fa8', 'ハイキュー!!': '#ff8a1f', '呪術廻戦': '#4f8cff' }[work] ?? '#ffb400';

// 秒の割り振り。at = その場面の読み込みが済んだ時刻からの秒（mark を書くと、その目印からの秒）、len = 使う長さ
// text の **…** は強調の色、／ は改行
const PLAN = [
  // 冒頭（scripts/video/opening.mjs）。最後のコマがボードの録画の最初のコマなので、次のボードへそのままつながる
  { file: join(out, '冒頭', '冒頭.mp4'), len: 3.5, label: '冒頭.mp4（ポスターに刷ったキャッチコピー → 画面に寄る）' },
  { clip: 'board', at: 0.0, len: 2.4, text: 'いいねした予定が、ぜんぶここに' },
  { clip: 'board', at: 2.4, len: 2.6, text: 'あと何日かも、日付未定も、／ひと目で' },
  { clip: 'explore', at: 2.0, len: 3.0, text: '気になる予定は、いいねするだけ' },
  { clip: 'detail', at: 0.2, len: 2.4, text: '締切も、発売日も、／あと何日か分かる' },
  // ホームの作品の丸を押して画像を選ぶ → カレンダーの点もキャラのドットに（record.mjs の icon）
  { clip: 'icon', at: 1.0, len: 2.6, text: 'ホームのアイコンも、／**好き**なキャラに' },
  { clip: 'icon', mark: 'dots', at: 0.1, len: 1.8, text: 'カレンダーの点まで、／キャラのドットに' },
  // 「ストーリー」はインスタの言葉なので使わない（柴野・2026-12-02）
  { clip: 'story', at: 1.6, len: 2.6, text: '新しい予定は、ホームに届く' },
  // テーマはキャラの色で3つ（record.mjs の theme1〜3）。頼むところ → 染まったカレンダーを3色、短く切り替える
  { clip: 'theme1', at: 0.8, len: 1.6, text: 'キャラの色を、言葉で頼むと' },
  { clip: 'theme1', mark: 'colored', at: 0.2, len: 1.0, text: '**好き**な色に、染まる' },
  { clip: 'theme2', mark: 'colored', at: 0.2, len: 0.9, text: '**好き**な色に、染まる' },
  { clip: 'theme3', mark: 'colored', at: 0.2, len: 1.1, text: '**好き**な色に、染まる' },
];
const ENDING_LEN = 2.6;

const tmp = join(tmpdir(), `fanhive-compose-${process.pid}`);
mkdirSync(tmp, { recursive: true });
for (const d of ['素材', 'テロップ']) mkdirSync(join(out, d), { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);
const mg = (...a) => execFileSync('magick', a, { encoding: 'utf8' });

// ステータスバー: 実機のスクショの上 189px（1320 幅）を 1080 幅に縮め、背景をその場面の色に塗り替える（scripts/shot-store.mjs と同じ）
const STATUS_SRC = `${process.env.HOME}/Desktop/FanHive-screenshots-build9/01-購入画面.png`;
const strip = join(tmp, 'strip.png');
mg(STATUS_SRC, '-crop', '1320x189+0+0', '+repage', strip);
const barBg = mg(strip, '-format', '%[pixel:p{10,180}]', 'info:').trim();
function statusBarFor(frame) {
  const bg = mg(frame, '-format', '%[pixel:p{10,10}]', 'info:').trim();
  const f = join(tmp, `bar-${bg.replace(/\W/g, '')}.png`);
  mg(strip, '-fuzz', '6%', '-fill', bg, '-opaque', barBg, '-resize', '1080x155!', f);
  return f;
}

/** 場面の a〜a+len 秒を、ステータスバーを重ねた 1080x1920 にする */
function cut(name, a, len, dest) {
  const c = clips[name];
  const from = c.start + a;
  const frame = join(tmp, 'first.png');
  ff('-ss', String(from), '-i', join(src, c.file), '-frames:v', '1', frame);
  const bar = statusBarFor(frame);
  ff('-ss', String(from), '-t', String(len), '-i', join(src, c.file), '-i', bar,
    '-filter_complex', '[0:v]scale=1080:1765,setsar=1[app];[1:v][app]vstack,fps=30,format=yuv420p[v]',
    '-map', '[v]', '-an', '-c:v', 'libx264', '-crf', '16', dest);
}

// テロップと締めの画面を HTML で描く（ヒラギノの太字。インスタの標準の「背景つき」の文字に近い素朴な形）
const b = await chromium.launch({ channel: 'chrome' });
const page = await b.newPage({ viewport: { width: 1080, height: 1920 } });
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
async function captionPng(text, dest) {
  // 1行ずつ、半透明の黒い角丸の帯に白い文字（インスタの「背景つき」の文字に近い形）。改行は「／」の所だけ
  const lines = text.split('／').map((l) => esc(l).replace(/\*\*(.+?)\*\*/g, `<span style="color:${ACCENT}">$1</span>`));
  await page.setContent(`<html><body style="margin:0;background:transparent">
    <div style="position:absolute;top:300px;left:0;right:0;display:flex;flex-direction:column;align-items:center;gap:10px;
      font:700 58px/1.25 'Hiragino Sans','Hiragino Kaku Gothic ProN',sans-serif;color:#fff;letter-spacing:0.01em">
      ${lines.map((l) => `<div style="white-space:nowrap;background:rgba(20,20,20,.72);border-radius:18px;padding:10px 26px 14px">${l}</div>`).join('')}
    </div></body></html>`);
  await page.screenshot({ path: dest, omitBackground: true });
}
const icon = readFileSync(new URL('../../public/icon-512.png', import.meta.url)).toString('base64');
await page.setContent(`<html><body style="margin:0;width:1080px;height:1920px;background:#fff6dc;display:flex;flex-direction:column;align-items:center;justify-content:center;
  font-family:'Hiragino Sans','Hiragino Kaku Gothic ProN',sans-serif;color:#2b1d12">
  <div style="font-weight:800;font-size:70px;margin-bottom:80px">このアプリ、推してみない？</div>
  <img src="data:image/png;base64,${icon}" style="width:260px;height:260px;border-radius:58px;box-shadow:0 8px 30px rgba(0,0,0,.12)">
  <div style="font-weight:800;font-size:64px;margin-top:40px">FanHive</div>
  <div style="font-weight:600;font-size:40px;margin-top:24px;color:#6b5a48">App Store・Google Play で無料</div>
</body></html>`);
await page.screenshot({ path: join(out, '締め.png') });

// 場面ごとの素材（使える所を丸ごと）
const NAMES = { icon: 'アイコン', explore: '探す', board: 'ボード', detail: '詳細', story: 'ホーム', theme1: 'テーマ1', theme2: 'テーマ2', theme3: 'テーマ3' };
Object.keys(clips).forEach((name, i) => {
  const c = clips[name];
  cut(name, 0, Math.max(0.5, c.end - c.start - 0.15), join(out, '素材', `${String(i + 1).padStart(2, '0')}_${NAMES[name] ?? name}.mp4`));
});

// 下書き: 並べてテロップを重ねる
const parts = [];
const rows = [];
let t = 0;
for (const [i, s] of PLAN.entries()) {
  if (s.file) {
    // できあがった動画をそのまま使う（冒頭）。並べられるよう同じ形式に揃える
    const seg = join(tmp, `seg${i}.mp4`);
    ff('-i', s.file, '-t', String(s.len), '-vf', 'fps=30,scale=1080:1920,setsar=1,format=yuv420p', '-an', '-c:v', 'libx264', '-crf', '16', seg);
    parts.push(seg);
    rows.push(`| ${t.toFixed(1)}–${(t + s.len).toFixed(1)} | ${s.label} | （画像に刷ってある） |`);
    t += s.len;
    continue;
  }
  const seg = join(tmp, `seg${i}.mp4`);
  const a = (s.mark ? clips[s.clip].marks[s.mark] : 0) + s.at;
  cut(s.clip, a, s.len, seg);
  let part = seg;
  if (s.text) {
    const png = join(out, 'テロップ', `${String(i).padStart(2, '0')}.png`);
    await captionPng(s.text, png);
    part = join(tmp, `seg${i}-t.mp4`);
    ff('-i', seg, '-i', png, '-filter_complex', '[0:v][1:v]overlay=0:0,format=yuv420p[v]', '-map', '[v]', '-c:v', 'libx264', '-crf', '16', part);
  }
  parts.push(part);
  rows.push(`| ${t.toFixed(1)}–${(t + s.len).toFixed(1)} | ${NAMES[s.clip] ?? s.clip}（素材の ${a.toFixed(1)}–${(a + s.len).toFixed(1)} 秒） | ${s.text ? s.text.replace(/\*\*(.+?)\*\*/g, '【$1】') : '（文字なし）'} |`);
  t += s.len;
}
const end = join(tmp, 'ending.mp4');
ff('-loop', '1', '-t', String(ENDING_LEN), '-i', join(out, '締め.png'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '16', end);
parts.push(end);
rows.push(`| ${t.toFixed(1)}–${(t + ENDING_LEN).toFixed(1)} | 締め.png | このアプリ、推してみない？（締めの画面に入っている） |`);
await b.close();
writeFileSync(join(tmp, 'list.txt'), parts.map((p) => `file '${p}'`).join('\n'));
ff('-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-c', 'copy', join(out, '下書き.mp4'));

writeFileSync(join(out, 'テロップ表.md'), `# ${work} のリール（冒頭のポスター ＋ 型A ＋ アイコン・テーマ）

- 尺 ${(t + ENDING_LEN).toFixed(1)} 秒・1080x1920。テロップは テロップ/NN.png（表の上から順）。【】は強調の色（${ACCENT}）
- テロップの位置は上から 300px（画面の上 14% より下・上 3 分の 1）。下 35% と右の列はインスタの操作と重なるので空ける
- 音は入れていない。インスタに上げるときに、商用ライブラリの曲を小さめに足す（ビジネスアカウントは流行りの曲が使えない）
- 動き・トランジションは足さない（AI っぽく見えるため）。切り替えは音に合わせたカットだけ

| 秒 | 画面 | テロップ |
|---|---|---|
${rows.join('\n')}
`);
rmSync(tmp, { recursive: true, force: true });
console.log(`→ ${out}（下書き ${(t + ENDING_LEN).toFixed(1)} 秒）`);
