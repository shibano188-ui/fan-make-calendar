import type { CalendarEvent } from '../types';
import { stripWorkName } from './stripWorkName';
import { isBirthdayEvent } from './birthday';

// 月の予定表の画像（2026-12-16 柴野「画像が少ないのを逆手にとって、楽しませたり人を集める仕組みが欲しい」）。
// ♡した予定の、その月の締切・発売・開催を、時刻表のように日付順に並べた1枚。**予定の画像は使わない**ので、
// 提携先の画像が無い予定でも作れて、X にそのまま出せる。見た目はまとめ画像（pages/Matome.tsx）と揃える（紙の地・大きな月の数字）。
// 自分だけの予定（personal）と確認中の予定は載せない（人に見せる画像なので）。

// roundRect は iOS 15 に無い（呼ぶと例外で画面が白くなる）。無ければ角の無い四角にする
export function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  if ((g as CanvasRenderingContext2D & { roundRect?: unknown }).roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
}

export type Row = {
  ymd: string;
  kind: '締切' | '発売' | '開催' | '誕生日' | '受付開始';
  title: string;
  work: string;
  color: string;
  /** 会期の終わり（開催だけ）。'1.10' の形 */
  until?: string;
  /** もう始まっている会期（今日の行に載せる） */
  on?: boolean;
};

const ORDER: Record<Row['kind'], number> = { 締切: 0, 受付開始: 1, 発売: 2, 開催: 3, 誕生日: 4 };
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}.${ymd.slice(8, 10)}`;

/** その月に当たる日付を、予定から拾って日付順に並べる。month0 は 0 始まり。today を渡すと、もう終わった物を載せない */
export function monthRows(events: CalendarEvent[], year: number, month0: number, colorOf: (e: CalendarEvent) => string, today = ''): Row[] {
  const head = `${year}-${String(month0 + 1).padStart(2, '0')}-`;
  const rows: Row[] = [];
  const add = (r: Row, end?: string) => {
    if (r.ymd >= today) rows.push(r);
    else if (r.kind === '開催' && end && end >= today) rows.push({ ...r, ymd: today, on: true });
  };
  for (const e of events) {
    if (e.personal || e.pending) continue;
    const base = { title: stripWorkName(e.title, e.workName) || e.title, work: e.workName ?? '', color: colorOf(e) };
    const goods = e.type === 'goods';
    if (e.preorderEnd?.startsWith(head)) add({ ...base, ymd: e.preorderEnd, kind: '締切' });
    if (e.preorderStart?.startsWith(head) && e.preorderStart !== e.preorderEnd) add({ ...base, ymd: e.preorderStart, kind: '受付開始' });
    // 「上旬」などの日付（dateLabel）は、何日か決まっていないので載せない
    if (e.date?.startsWith(head) && !e.dateLabel) {
      // キャラの誕生日は「開催」ではなく「誕生日」の札
      add({ ...base, ymd: e.date, kind: goods ? '発売' : isBirthdayEvent(e) ? '誕生日' : '開催', until: !goods && e.endDate && e.endDate !== e.date ? md(e.endDate) : undefined }, e.endDate);
    }
  }
  return rows.sort((a, b) => a.ymd.localeCompare(b.ymd) || ORDER[a.kind] - ORDER[b.kind] || a.title.localeCompare(b.title, 'ja'));
}

const W = 1080, H = 1350;
const MAX_ROWS = 11;

/** 1枚に載せる行。入りきらない月は、締切とこれから始まる開催 → 会期中の開催 → ほか の順に、日の近い物から選ぶ */
export function fitRows(rows: Row[], max = MAX_ROWS): Row[] {
  if (rows.length <= max) return rows;
  const rank = (r: Row) => (r.kind === '締切' || (r.kind === '開催' && !r.on) ? 0 : r.kind === '開催' ? 1 : 2);
  const picked = new Set([...rows].sort((a, b) => rank(a) - rank(b)).slice(0, max - 1)); // 同じ順位の中は、もとの日付順のまま
  return rows.filter((r) => picked.has(r));
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const INK = '#1c1c1e', SUB = '#6e6e73', LINE = '#cfc7b8', PAPER = '#f4efe6';
const JP = '-apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';

/** 幅に入るように後ろを切る */
function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

export function drawTimetable(cv: HTMLCanvasElement, rows: Row[], year: number, month: number): void {
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  // 地（まとめ画像と同じ、点の方眼の紙）
  g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
  g.fillStyle = '#d9d2c5';
  for (let y = 18; y < H; y += 36) for (let x = 18; x < W; x += 36) { g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }

  // 見出し: 大きな月の数字
  g.textBaseline = 'alphabetic';
  g.font = '800 280px Outfit, sans-serif';
  const num = String(month), nw = g.measureText(num).width;
  g.fillStyle = '#FBC000'; g.fillText(num, 46, 292);
  g.fillStyle = INK; g.font = `800 76px ${JP}`; g.fillText('月', 46 + nw + 4, 286);
  g.fillStyle = SUB; g.font = '500 26px "DM Mono", ui-monospace, monospace'; g.textAlign = 'right'; g.fillText(String(year), W - 56, 96); g.textAlign = 'left';

  // 表。行が少ない月は1行を高くして、紙の上の方だけに寄らないようにする
  const shown = fitRows(rows);
  const more = rows.length - shown.length;
  const n = shown.length + (more ? 1 : 0);
  const top = 348, bottom = H - 112;
  const rowH = Math.min(118, Math.max(78, (bottom - top) / Math.max(n, 1)));
  const big = rowH >= 100;
  const line = (y: number, strong = false) => { g.strokeStyle = strong ? INK : LINE; g.lineWidth = strong ? 3 : 1.5; g.beginPath(); g.moveTo(56, y); g.lineTo(W - 56, y); g.stroke(); };
  line(top, true);
  shown.forEach((r, i) => {
    const y = top + i * rowH, mid = y + rowH / 2;
    const first = i === 0 || shown[i - 1].ymd !== r.ymd;
    const d = new Date(Number(r.ymd.slice(0, 4)), Number(r.ymd.slice(5, 7)) - 1, Number(r.ymd.slice(8, 10)));
    g.textBaseline = 'middle';
    // 日付（同じ日が続くときは最初の行にだけ）
    if (first) {
      g.fillStyle = INK; g.font = `800 ${big ? 58 : 46}px Outfit, sans-serif`; g.textAlign = 'right';
      g.fillText(String(d.getDate()), 136, mid + 2);
      g.textAlign = 'left';
      g.fillStyle = d.getDay() === 0 ? '#d64545' : d.getDay() === 6 ? '#3b73c4' : SUB; g.font = `600 ${big ? 26 : 22}px ${JP}`;
      g.fillText(WEEK[d.getDay()], 146, mid + (big ? 8 : 6));
    }
    // 種類の札。締切だけ塗る（いちばん見てほしいので）
    g.font = `700 ${big ? 24 : 21}px ${JP}`;
    const tagW = g.measureText(r.kind).width + 26, tagH = big ? 40 : 34, tagX = 206;
    roundRectPath(g, tagX, mid - tagH / 2, tagW, tagH, 8);
    if (r.kind === '締切') { g.fillStyle = INK; g.fill(); g.fillStyle = PAPER; }
    else { g.strokeStyle = INK; g.lineWidth = 2; g.stroke(); g.fillStyle = INK; }
    g.fillText(r.kind, tagX + 13, mid + 1);
    // 名前と作品
    const tx = 206 + 122, tw = W - 56 - tx;
    // 2行目は 作品（会期があれば「〜1.10」も）
    const sub = [r.work, r.until ? `〜${r.until}` : ''].filter(Boolean).join('  ');
    g.fillStyle = INK; g.font = `700 ${big ? 36 : 30}px ${JP}`;
    g.fillText(fit(g, r.title, tw), tx, mid - (sub ? (big ? 17 : 14) : 0));
    if (sub) {
      const wy = mid + (big ? 25 : 21);
      g.fillStyle = r.color; g.beginPath(); g.arc(tx + 8, wy, 7, 0, 7); g.fill();
      g.fillStyle = SUB; g.font = `500 ${big ? 23 : 20}px ${JP}`; g.fillText(fit(g, sub, tw - 26), tx + 24, wy + 1);
    }
    // 行の下の線。次も同じ日なら、日付の列は空けて引く
    const sameNext = i < shown.length - 1 && shown[i + 1].ymd === r.ymd;
    g.strokeStyle = LINE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(sameNext ? 206 : 56, y + rowH); g.lineTo(W - 56, y + rowH); g.stroke();
  });
  if (more) {
    const mid = top + shown.length * rowH + rowH / 2;
    g.textBaseline = 'middle'; g.fillStyle = SUB; g.font = `600 26px ${JP}`; g.fillText(`ほか ${more}件`, 206, mid);
  }

  // 行が少ない月は下が空くので、小さな月のカレンダーを置く（予定のある日に丸。締切の日は塗る）
  const listEnd = top + n * rowH;
  const first = new Date(year, month - 1, 1).getDay(), days = new Date(year, month, 0).getDate();
  const weeks = Math.ceil((first + days) / 7);
  // 1マスの高さは空きに合わせる（狭すぎるときは置かない）
  const cellH = Math.min(62, (bottom - listEnd - 36 - 44) / weeks), calH = 44 + weeks * cellH;
  if (cellH >= 48) {
    const marks = new Map<number, boolean>(); // 日 → 締切があるか
    for (const r of rows) { const d = Number(r.ymd.slice(8, 10)); marks.set(d, (marks.get(d) ?? false) || r.kind === '締切'); }
    const x0 = 56, cw = (W - 112) / 7, y0 = bottom - calH + 6;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    WEEK.forEach((w, i) => { g.fillStyle = i === 0 ? '#d64545' : i === 6 ? '#3b73c4' : SUB; g.font = `600 20px ${JP}`; g.fillText(w, x0 + cw * (i + 0.5), y0 + 14); });
    for (let d = 1; d <= days; d++) {
      const k = first + d - 1, cx = x0 + cw * ((k % 7) + 0.5), cy = y0 + 44 + cellH * (Math.floor(k / 7) + 0.5);
      const mark = marks.get(d);
      if (mark !== undefined) {
        g.beginPath(); g.arc(cx, cy, Math.min(24, cellH / 2 - 3), 0, 7);
        if (mark) { g.fillStyle = INK; g.fill(); } else { g.strokeStyle = INK; g.lineWidth = 2.5; g.stroke(); }
      }
      g.fillStyle = mark ? PAPER : mark === false ? INK : '#a59d8e'; g.font = '800 24px Outfit, sans-serif'; g.fillText(String(d), cx, cy + 1);
    }
    g.textAlign = 'left';
  }

  // 下（まとめ画像と同じ）
  g.fillStyle = '#FBC000'; roundRectPath(g, 56, H - 70, 36, 36, 10); g.fill();
  g.fillStyle = '#fff'; g.font = '800 15px Outfit, sans-serif'; g.textBaseline = 'middle'; g.fillText('FH', 63, H - 51);
  g.fillStyle = INK; g.font = `700 24px ${JP}`; g.fillText('FanHive', 104, H - 51);
  g.fillStyle = SUB; g.font = '500 22px "DM Mono", ui-monospace, monospace'; g.textAlign = 'right'; g.fillText('fanhive.jp', W - 56, H - 51); g.textAlign = 'left';
}
