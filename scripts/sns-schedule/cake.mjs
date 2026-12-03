// 画像のない誕生日のケーキの絵（アプリの src/components/birthday/BirthdayArt.tsx と同じ絵・B1＝地は作品の色）。
// SNS の直前の1枚で、公式の画像が無い誕生日に使う（2026-12-03 柴野）。絵を変えるときは両方を直す
const EDGE = (x) => 62 + 9 * Math.sqrt(Math.max(0, 1 - ((x - 50) / 30) ** 2));
const DRIPS = [[24, 6], [31, 11], [38, 5], [45, 13], [53, 7], [60, 12], [67, 5], [74, 9]].map(([x, len]) => {
  const y = EDGE(x) - 1, w = 3.1;
  return `M${x - w} ${y} L${x - w} ${y + len} A${w} ${w} 0 0 0 ${x + w} ${y + len} L${x + w} ${y} Z`;
}).join(' ');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function cakeSvg(name, color) {
  const len = [...name].reduce((s, ch) => s + (/[\x20-\x7e]/.test(ch) ? 0.56 : 1), 0);
  const ns = Math.min(10.5, 44 / Math.max(3, len));
  const h = ns + 17;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="1000" height="1000">
  <rect width="100" height="100" fill="${color}"/>
  <ellipse cx="50" cy="90" rx="38" ry="6" fill="rgba(0,0,0,.16)"/>
  <path d="M20 62 L20 84 A30 8 0 0 0 80 84 L80 62 Z" fill="#F6E3BE"/>
  <path d="M20 74 A30 8 0 0 0 80 74 L80 77 A30 8 0 0 1 20 77 Z" fill="#E9C98F"/>
  <g fill="#FBBF00"><ellipse cx="50" cy="62" rx="30" ry="9"/><path d="${DRIPS}"/></g>
  <ellipse cx="50" cy="61" rx="27" ry="7.2" fill="#FFCF2E"/>
  <ellipse cx="38" cy="59.5" rx="7" ry="1.6" fill="#fff" opacity=".55"/>
  <g transform="translate(0 -8) rotate(-4 50 40)">
    <rect x="20" y="22" width="60" height="${h}" rx="${h / 2}" fill="#3B2116"/>
    <rect x="21.5" y="23" width="57" height="${h - 2.5}" rx="${(h - 2.5) / 2}" fill="#5A3220"/>
    <text x="50" y="31.5" text-anchor="middle" font-family="Outfit, sans-serif" font-weight="800" font-size="6" fill="#FFD25A" letter-spacing=".25">Happy Birthday</text>
    <text x="50" y="${33.5 + ns}" text-anchor="middle" font-family="'Noto Sans JP', sans-serif" font-weight="900" font-size="${ns}" fill="#FFF8EC">${esc(name)}</text>
  </g>
  <g transform="translate(71 47)">
    <rect x="-1.9" y="0" width="3.8" height="16" rx="1.2" fill="#fff"/>
    <path d="M-1.9 3 L1.9 1 L1.9 3 L-1.9 5Z M-1.9 8 L1.9 6 L1.9 8 L-1.9 10Z M-1.9 13 L1.9 11 L1.9 13 L-1.9 15Z" fill="${color}"/>
    <path d="M0 -8 C3 -4 3 -1.5 0 -.5 C-3 -1.5 -3 -4 0 -8 Z" fill="#FF8A2B"/>
    <path d="M0 -4.6 C1.3 -3 1.3 -1.6 0 -1.1 C-1.3 -1.6 -1.3 -3 0 -4.6 Z" fill="#FFE27A"/>
  </g>
</svg>`;
}

/** 文字の書体を読み込んでから PNG にし、img に入れられる data URL で返す（img の中の SVG は外の書体を読めないため） */
export async function cakePng(browser, name, color) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@800&family=Noto+Sans+JP:wght@900&display=block">
    <style>*{margin:0}body{width:1000px;height:1000px}</style></head><body>${cakeSvg(name, color)}</body></html>`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 1000, height: 1000 } });
  await page.close();
  return 'data:image/png;base64,' + png.toString('base64');
}
