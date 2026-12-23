// SNS 用の画像（public/og-image.png・1200x630）を og.html から撮る（2026-12-23）。
// 中の画面は public/lp/hero-home.webp（shoot.mjs で撮ったもの）。撮り直したら、これも流し直す。
//
// 使い方:
//   node scripts/lp-shots/og.mjs [--out=public/og-image.png] [--check=<フォルダ>]
//   --check … X のカードでの見え方の確認用に、600x315 に縮めたものと、上下15px を切った 1200x600 の枠を描いたものも書く
//
// ブラウザは PC の Chrome（無ければ Playwright の chromium）。ファイルを直接開く（書体・画像は og.html からの相対パス）。
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const opt = Object.fromEntries(process.argv.slice(2).map((a) => {
  const t = a.replace(/^--/, '');
  const i = t.indexOf('=');
  return i < 0 ? [t, 'true'] : [t.slice(0, i), t.slice(i + 1)];
}));
const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(opt.out ?? path.join(HERE, '../../public/og-image.png'));

let browser;
try { browser = await chromium.launch({ channel: 'chrome' }); } catch { browser = await chromium.launch(); }
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(HERE, 'og.html')).href);
await page.evaluate(() => document.fonts.ready);
await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
// 書体が読めていないと端末の書体で撮れてしまうので止める
const fontOk = await page.evaluate(() => document.fonts.check('900 76px "Zen Maru Gothic"', '推しの予定、もう見逃さない。FanHive'));
if (!fontOk) throw new Error('Zen Maru Gothic が読めていない（public/lp/fonts を確かめる）');
await page.screenshot({ path: out });
console.log('書いた:', out);

if (opt.check) {
  fs.mkdirSync(opt.check, { recursive: true });
  const src = `data:image/png;base64,${fs.readFileSync(out).toString('base64')}`;
  const view = async (name, w, h, html) => {
    const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await p.setContent(`<body style="margin:0;position:relative">${html}</body>`);
    await p.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    await p.screenshot({ path: path.join(opt.check, name) });
    await p.close();
  };
  // X のカードの大きさに縮めた見え方
  await view('og-600x315.png', 600, 315, `<img src="${src}" width="600" height="315" style="display:block">`);
  // 上下15px が切れた所に印を付けたもの
  await view('og-safe.png', 1200, 630, `<img src="${src}" style="display:block"><div style="position:absolute;left:0;right:0;top:15px;height:600px;outline:2px dashed red"></div>`);
  console.log('確認用:', opt.check);
}
await browser.close();
