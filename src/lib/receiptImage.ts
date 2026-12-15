import type { CalendarEvent } from '../types';
import { stripWorkName } from './stripWorkName';
import { priceSpan } from './affiliate';

// 月のレシートの画像（2026-12-17 柴野「画像がないのを逆手にとって楽しませる仕組み・話題を生む機能」）。
// ♡した予定のうち、その月に買う・行くものを、店のレシートのように値段つきで並べた縦長の1枚。
// **予定の画像は使わない**ので、画像の無い予定でも作れて、X にそのまま出せる（lib/timetableImage.ts の「予定」の1枚と同じ考え）。
// 自分だけの予定（personal）と確認中の予定は載せない（人に見せる画像なので）。
// 値段は画面（カード・詳細）と同じ priceSpan。幅のあるものは安いほうで数え、「〜」を付ける

export type ReceiptLine = {
  /** 買う・行く日。予約の締切があればその日、無ければ発売・開催の日 */
  ymd: string;
  /** 「上旬」など、何日か決まっていない */
  vague: boolean;
  title: string;
  work: string;
  /** 値段（幅があれば安いほう）。無ければ null */
  price: number | null;
  /** 値段に幅がある */
  range: boolean;
};

export type Receipt = {
  lines: ReceiptLine[];
  /** 全部の合計（画像に載せきれなかった分も含む） */
  total: number;
  /** 値段の付いた予定の数 */
  priced: number;
  /** 合計に、幅のある値段が入っている */
  range: boolean;
};

/** その月に買う・行く予定を、日付順に並べる。month0 は 0 始まり。
 *  1つの予定は1つの月にだけ入れる（予約の締切がある物は締切の月。発売の月にもう一度数えない） */
export function monthReceipt(events: CalendarEvent[], year: number, month0: number): Receipt {
  const head = `${year}-${String(month0 + 1).padStart(2, '0')}-`;
  const lines: ReceiptLine[] = [];
  for (const e of events) {
    if (e.personal || e.pending) continue;
    const byEnd = !!e.preorderEnd;
    const ymd = e.preorderEnd ?? e.date;
    if (!ymd?.startsWith(head)) continue;
    const span = priceSpan(e);
    lines.push({
      ymd, vague: !byEnd && !!e.dateLabel,
      title: stripWorkName(e.title, e.workName) || e.title, work: e.workName ?? '',
      price: span ? span.min : null, range: !!span && span.max > span.min,
    });
  }
  lines.sort((a, b) => a.ymd.localeCompare(b.ymd) || a.title.localeCompare(b.title, 'ja'));
  const pricedLines = lines.filter((l) => l.price !== null);
  return {
    lines,
    total: pricedLines.reduce((a, l) => a + (l.price ?? 0), 0),
    priced: pricedLines.length,
    range: pricedLines.some((l) => l.range),
  };
}

const W = 1080;
// 縦は 1920 まで（9:16。これより長いと、ストーリーや X で上下が切れる）
const MAX_ROWS = 10;
const BACK = '#FBC000', PAPER = '#fdfcf8', INK = '#26262b', SUB = '#77777d';
const JP = '-apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';
const MONO = '"DM Mono", ui-monospace, monospace';
// 紙の左右の端と、文字の左右の端
const PX = 96, PW = W - PX * 2, L = PX + 62, R = PX + PW - 62;
const TOOTH = 30, DEPTH = 15;

function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

const yen = (n: number) => `¥${n.toLocaleString()}`;

/** 決まった種から、いつも同じ並びの数を出す（バーコードの縞。開くたびに変わらないように） */
function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** レシートを描く。高さは行の数で変わる（長いほどレシートらしい）。描いたあとの高さを返す */
export function drawReceipt(cv: HTMLCanvasElement, r: Receipt, year: number, month: number): number {
  const shown = r.lines.length > MAX_ROWS ? r.lines.slice(0, MAX_ROWS - 1) : r.lines;
  const more = r.lines.length - shown.length;
  const ROW = 92, top = 72;
  // 縦の割り付け（紙の上端からの距離）。値段の付いた予定が無い月は、合計の段を置かない
  const headH = 300;
  const rowsH = shown.length * ROW + (more ? 64 : 0);
  const sumH = r.priced ? 266 : 112, codeH = 286;
  const paperH = headH + rowsH + sumH + codeH;
  const H = top + paperH + 72;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;

  // 台紙
  g.fillStyle = BACK; g.fillRect(0, 0, W, H);

  // 紙（上と下はギザギザの切り口）
  const bottom = top + paperH;
  const teeth = Math.round(PW / TOOTH), tw = PW / teeth;
  const paper = () => {
    g.beginPath();
    g.moveTo(PX, top + DEPTH);
    for (let i = 0; i < teeth; i++) { g.lineTo(PX + tw * (i + 0.5), top); g.lineTo(PX + tw * (i + 1), top + DEPTH); }
    g.lineTo(PX + PW, bottom - DEPTH);
    for (let i = teeth - 1; i >= 0; i--) { g.lineTo(PX + tw * (i + 0.5), bottom); g.lineTo(PX + tw * i, bottom - DEPTH); }
    g.closePath();
  };
  g.save();
  g.shadowColor = 'rgba(90,55,0,.32)'; g.shadowBlur = 34; g.shadowOffsetY = 18;
  paper(); g.fillStyle = PAPER; g.fill();
  g.restore();
  g.save();
  paper(); g.clip();
  // 感熱紙のわずかな色むら
  const shade = g.createLinearGradient(PX, 0, PX + PW, 0);
  shade.addColorStop(0, 'rgba(0,0,0,.035)'); shade.addColorStop(0.08, 'rgba(0,0,0,0)'); shade.addColorStop(0.92, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,.045)');
  g.fillStyle = shade; g.fillRect(PX, top, PW, paperH);

  const dash = (y: number) => { g.save(); g.strokeStyle = INK; g.lineWidth = 2.5; g.setLineDash([12, 9]); g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); g.restore(); };
  const cx = W / 2;

  // 店の名前の所
  let y = top;
  g.fillStyle = INK; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = '800 92px Outfit, sans-serif'; g.fillText('FanHive', cx, y + 148);
  g.font = `700 38px ${JP}`; g.fillText(`${month}月の推し活`, cx, y + 214);
  g.fillStyle = SUB; g.font = `500 24px ${MONO}`; g.fillText(`${year}.${String(month).padStart(2, '0')}`, cx, y + 254);
  dash(y + headH - 8);
  y += headH;

  // 明細
  g.textBaseline = 'middle';
  shown.forEach((l, i) => {
    const mid = y + i * ROW + ROW / 2;
    const d = `${Number(l.ymd.slice(5, 7))}.${l.vague ? '--' : l.ymd.slice(8, 10)}`;
    g.textAlign = 'left'; g.fillStyle = INK; g.font = `500 30px ${MONO}`;
    g.fillText(d, L, mid - (l.work ? 14 : 0) + 1);
    const price = l.price === null ? '' : `${yen(l.price)}${l.range ? '〜' : ''}`;
    g.textAlign = 'right'; g.font = `500 34px ${MONO}`;
    const pw = price ? g.measureText(price).width + 28 : 0;
    if (price) g.fillText(price, R, mid - (l.work ? 14 : 0) + 1);
    const tx = L + 128, max = R - pw - tx;
    g.textAlign = 'left'; g.font = `600 32px ${JP}`;
    g.fillText(fit(g, l.title, max), tx, mid - (l.work ? 14 : 0));
    if (l.work) { g.fillStyle = SUB; g.font = `400 23px ${JP}`; g.fillText(fit(g, l.work, R - tx), tx, mid + 26); }
  });
  y += shown.length * ROW;
  if (more) {
    g.textAlign = 'left'; g.fillStyle = SUB; g.font = `600 28px ${JP}`; g.fillText(`ほか ${more}点`, L + 128, y + 30);
    y += 64;
  }

  // 点数と合計
  dash(y + 14);
  g.fillStyle = INK; g.textAlign = 'left'; g.font = `500 30px ${JP}`; g.fillText('点数', L, y + 62);
  g.textAlign = 'right'; g.font = `500 32px ${MONO}`; g.fillText(`${r.lines.length}点`, R, y + 62);
  if (r.priced) {
    // 合計の上は二重線
    g.strokeStyle = INK; g.lineWidth = 2.5;
    for (const dy of [100, 108]) { g.beginPath(); g.moveTo(L, y + dy); g.lineTo(R, y + dy); g.stroke(); }
    g.textAlign = 'left'; g.font = `700 44px ${JP}`; g.fillText('合計', L, y + 178);
    g.textAlign = 'right'; g.font = '800 96px Outfit, sans-serif';
    const total = `${yen(r.total)}${r.range ? '〜' : ''}`;
    // 桁が多いときは、はみ出さない大きさに
    const tmax = R - L - 150, tw0 = g.measureText(total).width;
    if (tw0 > tmax) g.font = `800 ${Math.floor(96 * tmax / tw0)}px Outfit, sans-serif`;
    g.fillText(total, R, y + 176);
  }
  dash(y + sumH - 12);
  y += sumH;

  // バーコード風の縞と、その下の数字
  const rnd = seeded(year * 100 + month + r.lines.length * 7919 + r.total * 31);
  const bh = 104, bars: [number, number][] = [];
  let bw = 0;
  while (bw < 540) { const w = 3 + Math.floor(rnd() * 4) * 3; bars.push([bw, w]); bw += w + 3 + Math.floor(rnd() * 3) * 3; }
  // 最後の縞の右端までを幅にして、真ん中に置く
  const last = bars[bars.length - 1], bx = cx - (last[0] + last[1]) / 2;
  g.fillStyle = INK;
  for (const [x, w] of bars) g.fillRect(bx + x, y + 34, w, bh);
  g.textAlign = 'center';
  g.font = `500 22px ${MONO}`;
  const code = `${year}${String(month).padStart(2, '0')} ${String(r.lines.length).padStart(4, '0')} ${String(r.total).padStart(7, '0')}`;
  g.fillText(code.split('').join(' '), cx, y + 34 + bh + 28);
  g.font = `500 28px ${MONO}`; g.fillText('fanhive.jp', cx, y + 34 + bh + 84);
  g.restore();
  g.textAlign = 'left';
  return H;
}
