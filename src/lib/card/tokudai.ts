import { area, bounds, diff, distance, grow, inter, mask, move, rect, rot90, spots, stroke, union, width, type Paths } from './geom';
import { arc, bigNumber, isKana, norm, OPEN, type Letters, type Opt } from './letters';
import type { DayArt, OshiArt, WorksArt } from './types';

// 刷り方「特大」。字そのものを紙いっぱいに組み、推しポイントやひとことは字の線の中に置く。
// ここは形だけを決めて、色は塗る時に当てる（色を変えても組み直さない）。試作（Python の sheets.py）を移したもの。
// 紙は 540×675、塗る時に2倍にする

/** paper=紙の色、main=主役の色、ink=小さい字の色 */
export type Role = 'paper' | 'main' | 'ink';
export type Op = { role: Role; g: Paths } | { photo: true; g: Paths };
export type Sheet = { flip: boolean; ops: Op[] }; // flip=当日。紙と主役の色を入れ替える

const W = 540, H = 675, M = 22, EDGE = 15; // EDGE=写真を数字の形で抜く時の、刷り色の縁の太さ
const TT: Opt = { gap: 5, cov: .66, tmax: .13, cut: .25 };
const BR = 'ッャュョァィゥェォーっゃゅょぁぃぅぇぉんン・、。,.〜～)）】」』》〉!?…:♪☆★× ';
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const kind = (c: string) => ((c >= '\u4e00' && c <= '\u9fff') || c === '々' ? 'k' : c >= '\u3040' && c < '\u30a0' ? 'h' : c >= '\u30a0' && c <= '\u30ff' ? 't' : 'a');
const latin = (t: string) => [...t].filter((c) => /[A-Za-z]/.test(c)).length > t.length * .45;
const clean = (a: string, b: string) => kind(a[a.length - 1]) !== kind(b[0]) || 'のとはがを!?☆★♪:×・〜】」'.includes(a[a.length - 1]);

export function makeTokudai(L: Letters) {
  const { units, line, small, fitSmall, cell, glyph } = L;
  const uw = (r: string) => Math.max(.3, units(r));

  /** 題を2つに割る。空き・字の種類の変わり目・助詞のあとを選び、まん中に近い所 */
  function cut2(t: string): [string, string] {
    let best: [number, string, string] = [9e9, t, '']; const all = uw(t);
    for (let i = 1; i < t.length; i++) {
      if ((BR.includes(t[i]) && !('〜～'.includes(t[i]) && t[i - 1] === ' ')) || t[i - 1] === '第' || OPEN.includes(t[i - 1]) || (t.length > 2 && (i < 2 || t.length - i < 2)) || (/[A-Za-z0-9]/.test(t[i]) && /[A-Za-z0-9]/.test(t[i - 1]))) continue;
      const a = t.slice(0, i).trim(), b = t.slice(i).trim(); if (!a || !b) continue;
      let s = Math.abs(uw(a) - uw(b)) / all; const p = t[i - 1];
      if (' !?☆★♪:×・'.includes(p)) s -= .5;
      else if ('のとはがを'.includes(p) && kind(t[i]) !== 'h') s -= .25;
      else if (kind(t[i]) !== kind(p) && !(kind(p) === 'k' && kind(t[i]) === 'h')) s -= .2;
      if (s < best[0]) best = [s, a, b];
    }
    return [best[1], best[2]];
  }
  /** w×h の枠に、字の形がいちばん自然になる段数で割る */
  function wrap(t: string, w: number, h: number, gap = 8, mx = 4): string[] {
    let bad = 0, R = [t];
    const cost = (r: string[]) => { const rh = (h - gap * (r.length - 1)) / r.length; return bad + Math.max(...r.map((q) => Math.abs(Math.log(rh / (w / uw(q)) / 1.1)))) + .05 * r.length; };
    let best = { c: cost(R), R };
    while (R.length < mx) {
      const i = R.reduce((m, q, j) => (uw(q) > uw(R[m]) ? j : m), 0), [a, b] = R[i].length > 2 || R.length === 1 ? cut2(R[i]) : [R[i], '']; if (!b) break;
      if (!clean(a, b)) bad += .7; // カタカナの語の途中では、なるべく割らない
      R = [...R.slice(0, i), a, b, ...R.slice(i + 1)]; const c = cost(R); if (c < best.c) best = { c, R };
    }
    return best.R;
  }

  function sheet(flip = false) {
    const ops: Op[] = [], frame = rect(0, 0, W, H);
    const fill = (g: Paths, role: Role) => { const q = inter(union(g), frame); if (q.length) ops.push({ role, g: q }); };
    const photo = (g: Paths) => ops.push({ photo: true, g: inter(union(g), frame) });
    return { ops, fill, photo, done: (): Sheet => ({ flip, ops }) };
  }
  type S = ReturnType<typeof sheet>;

  function block(sh: S, t: string, x: number, y: number, w: number, h: number, c: Role, gap = 8, mx = 4, R = wrap(t, w, h, gap, mx)) {
    const us = R.map((r) => (1 / uw(r)) ** .4), all = h - gap * (R.length - 1);
    R.forEach((r, i) => { const hh = all * us[i] / sum(us); sh.fill(line(r, x, y, Math.min(w, uw(r) * hh * 1.9), hh, TT), c); y += hh + gap; });
  }
  /** 小さく「推し活カレンダー」＋虫眼鏡＋「FanHive で検索」を1行で。使った幅を返す */
  function search(sh: S, x: number, y: number, c: Role, s = 21): number {
    const t = small('FanHive で検索', 0, 0, s, { track: .055 }), d = s * .92, r = d * .3;
    const ic = union(stroke(arc(0, 0, r, r, 0, 360, 2, 40).slice(0, -1), d * .085, 'round', true), stroke([[r * .72, r * .72], [d * .6, d * .6]], d * .105));
    const q = small('推し活カレンダー', 0, (s - 17) * .93, 17, { track: .055 }), qx = width(q) + 10, tx = qx + d * 1.26, w = tx + width(t); // 下の線を「で検索」にそろえる
    sh.fill(move([...q, ...move(ic, qx + r + d * .085, s * .44), ...move(t, tx, 0)], x - w, y), c);
    return w;
  }

  const heights = (rs: string[]) => { const m = Math.max(...rs.map(uw)); return rs.map((r, i) => (i === 0 && rs.length > 1 && r.length <= 2 ? 1.12 : 1) * (m / Math.max(1, uw(r))) ** .35); };
  /** 主役の名前を何段に割るか。割り方を全部ためして、1字の形がいちばん自然な物を選ぶ。1字だけの段は作らない（1字ずつ縦に積むのは可）。小さいかな・ん・ー は前の字と離さない */
  function rowsOf(t: string, w: number, h: number, gap = 14): string[] {
    const cost = (rs: string[]) => {
      const us = heights(rs), all = h - gap * (rs.length - 1);
      return Math.max(...rs.map((r, i) => Math.abs(Math.log(Math.max(all * us[i] / sum(us) / ((w - gap * (r.length - 1)) / uw(r)), .05) / 1.12)))) + .04 * rs.length + (rs.length > 1 && uw(rs[rs.length - 1]) < uw(rs[0]) ? .03 : 0);
    };
    const splits = (q: string, mx: number): string[][] => {
      const out: string[][] = [];
      const go = (st: number, acc: string[]) => { out.push([...acc, q.slice(st)]); if (acc.length + 1 < mx) for (let i = st + 1; i < q.length; i++) go(i, [...acc, q.slice(st, i)]); };
      go(0, []);
      const ok = out.filter((R) => (q.length === 1 || R.every((r) => r.length > 1)) && !R.slice(1).some((r) => BR.includes(r[0]) || false));
      return ok.length ? ok : [[q]];
    };
    const pick = (c: string[][]) => c.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    for (const sep of ' 　・') { // 姓と名の切れ目があれば、そこで段を分ける
      const i = t.indexOf(sep);
      if (i > 0 && i < t.length - 1 && t.length > 3) { const a = t.slice(0, i), b = t.slice(i + 1).split(sep).join(''); return pick(splits(a, 2).flatMap((x) => splits(b, 2).map((y) => [...x, ...y]))); }
    }
    return pick([...splits(t, 4), ...(t.length >= 2 && t.length <= 4 ? [[...t]] : [])]);
  }
  /** 主役の名前。切らずに全部見せる */
  function giant(t0: string, x: number, y: number, w: number, h: number, rs?: string[], gap = 14): Paths {
    const t = norm(t0); rs = rs ?? rowsOf(t, w, h, gap);
    if (rs.length > 1 && rs.every((r) => r.length === 1) && (rs.length > 2 || [...t].some((c) => BR.includes(c)))) return line(t, x, y, w, h, { vert: true, gap, cov: .66, tmax: .2, cut: .1, slit: .04 }); // 縦に積む
    const u = heights(rs), all = h - gap * (rs.length - 1); let yy = y;
    return rs.flatMap((r, i) => {
      const hh = all * u[i] / sum(u), cs = [...r], kn = cs.every((c) => (c >= '\u30a0' && c <= '\u30ff') || c.charCodeAt(0) < 128), hira = !kn && cs.every(isKana);
      const weights = cs.map((c) => { if (!isKana(c) || 'ー・ '.includes(c)) return 1; const b = bounds(glyph(c, 100)); return Math.max(.62, Math.min(1, (b[2] - b[0]) / 800)); });
      const g = line(r, x, yy, w, hh, { gap: kn && r.length >= 2 && r.length <= 3 ? 24 : gap, weights, cov: .68, tmax: .2, cut: .1, slit: kn ? .1 : hira ? .03 : .04, even: !kn, bone: kn ? 100 : null });
      yy += hh + gap; return g;
    });
  }
  const titleRows = (t: string) => (units(t) <= 13 ? 1 : 2);
  const titleNeed = (t: string, maxh = 130, mn = 58) => {
    if (titleRows(t) === 1) return Math.max(mn, Math.min(maxh, (W - 2 * M) / uw(t) / 1.12));
    const [a, b] = cut2(t); return 2 * Math.max(38, Math.min(58, (W - 2 * M) / Math.max(uw(a), uw(b)))) + 8;
  };
  /** 題を紙幅いっぱいに。長い題は2段 */
  function titleBlock(sh: S, t: string, y: number, c: Role, maxh = 130, mn = 58) {
    const w = W - 2 * M, h = titleNeed(t, maxh, mn), u = uw(t);
    if (titleRows(t) === 1) { sh.fill(line(t, M, y, Math.min(w, u * h * 1.75), h, TT), c); return; }
    const [a, b] = cut2(t), hh = (h - 8) / 2; sh.fill(line(a, M, y, b ? w : Math.min(w, u * hh * 1.75), hh, TT), c); if (b) sh.fill(line(b, M, y + hh + 8, w, hh, TT), c);
  }

  // ── 字の中・紙の空きに、字を置く場所を探す
  type Put = { res: Paths[]; s: number };
  /** texts を同じ大きさで region の中に置く。入る中でいちばん大きく。先に打った語ほど上 */
  function place(region0: Paths, texts: string[], smax: number, smin: number, verts: boolean[], q = 2): Put | null {
    const base = mask(grow(region0, -1.5), W, H, q); // 線と線の細いすき間をまたがない
    for (let s = smax; s >= smin; s--) {
      const c = s * .32, mk = { ...base, d: base.d.slice() }, res: Paths[] = [];
      for (const t of texts) {
        let best: { sc: number; g: Paths; x: number; y: number; w: number; h: number } | null = null;
        for (const v of verts) {
          if (v && t.length < 2) continue;
          const g = small(t, 0, 0, s, { track: .05, vert: v }), [a, b, cc, d] = bounds(g), bw = cc - a + 2 * c, bh = d - b + 2 * c, ok = spots(mk, bw, bh); if (!ok) continue;
          const D = distance(ok); let bi = -1, bs = -1e9;
          for (let i = 0; i < D.length; i++) if (ok.d[i]) { const e = Math.min(D[i], s * .22) - 6 * Math.floor(i / ok.w) / Math.max(1, ok.h - 1); if (e > bs) { bs = e; bi = i; } }
          const X = (bi % ok.w) * q, Y = Math.floor(bi / ok.w) * q, sc = bs - (v ? 8 : 0);
          if (!best || sc > best.sc) best = { sc, g: move(g, X + c - a, Y + c - b), x: X, y: Y, w: bw, h: bh };
        }
        if (!best) break;
        res.push(best.g); const e = s * .9;
        for (let y = Math.max(0, Math.floor((best.y - e) / q)); y < Math.min(mk.h, (best.y + best.h + e) / q); y++) mk.d.fill(0, y * mk.w + Math.max(0, Math.floor((best.x - e) / q)), y * mk.w + Math.min(mk.w, Math.floor((best.x + best.w + e) / q)));
      }
      if (res.length === texts.length) return { res, s };
    }
    return null;
  }
  /** 横組みを優先。横だと小さくなりすぎる時だけ縦を使う（縦は字の交わる所をふさいで、主役が読みにくくなる） */
  function placeIn(region: Paths, texts: string[], smax: number, smin: number): Put | null {
    const a = place(region, texts, smax, smin, [false]), as = a?.s ?? 0, b = as < smax * .75 ? place(region, texts, smax, smin, [false, true]) : null, bs = b?.s ?? 0;
    return bs > 1.5 * as || (as < 26 && bs > 1.2 * as) ? b : a;
  }
  type Spot = { v: boolean; x: number; y: number; w: number; h: number; a: number };
  /** region の中で、この題がいちばん大きく入る四角 */
  const found = new Map<string, Spot | null>();
  function fmax(region: Paths, text: string, o: { vmin?: number; cap?: number; asps?: number[]; vert?: boolean[] } = {}): Spot | null {
    const key = [text, area(region), ...bounds(region), JSON.stringify(o)].join(), hit = found.get(key); if (hit !== undefined) return hit;
    const q = 3, pad = .18, mk = mask(region, W, H, q); let best: (Spot & { sc: number }) | null = null;
    for (const v of o.vert ?? [false, true]) {
      const n = sum([...text].map((c) => cell(c, v)[0]));
      for (const asp of o.asps ?? [.55, .7, .85, 1, 1.2, 1.45]) {
        let lo = o.vmin ?? 24, hi = o.cap ?? 675, keep: { X: NonNullable<ReturnType<typeof spots>>; bw: number; bh: number; a: number } | null = null;
        while (hi - lo > 2) {
          const a = (lo + hi) / 2, [bw, bh] = v ? [a + 2 * pad * a, a / asp * n + 2 * pad * a] : [a * asp * n + 2 * pad * a, a + 2 * pad * a], X = spots(mk, bw, bh);
          if (X) { lo = a; keep = { X, bw, bh, a }; } else hi = a;
        }
        if (!keep) continue;
        const { X, bw, bh, a } = keep, sc = (bw - 2 * pad * a) * (bh - 2 * pad * a) * (1 - .12 * Math.abs(Math.log(asp))) * (v && o.cap ? .8 : 1);
        if (!best || sc > best.sc) { const D = distance(X); let j = 0; for (let i = 1; i < D.length; i++) if (D[i] > D[j]) j = i; best = { sc, v, x: (j % X.w) * q + pad * a, y: Math.floor(j / X.w) * q + pad * a, w: bw - 2 * pad * a, h: bh - 2 * pad * a, a }; }
      }
    }
    found.set(key, best); return best;
  }

  /** 下の小さい字。左を「名前」「いつから」の2段にする。上端を返す */
  function foot(sh: S, d: { name: string; since: string }): number {
    const y = H - M - 21, w = search(sh, W - M, H - 14 - 19.5, 'ink'), left = W - 2 * M - w - 14;
    if (d.name && d.since) { sh.fill(fitSmall(d.name + 'の推し', M, H - 34 - 24, 22, W - 2 * M), 'ink'); sh.fill(small(d.since + '〜', M, H - 14 - 17.2, 18.5), 'ink'); return y - 3; }
    if (d.name) sh.fill(fitSmall(d.name + 'の推し', M, H - 14 - 20.6, 22, left), 'ink');
    else if (d.since) sh.fill(small(d.since + '〜', M, H - 14 - 17.2, 18.5), 'ink');
    return y + 12;
  }
  type Row = [string, string];
  const wallH = (its: Row[], w: number) => sum(its.map(([a, b]) => Math.max(26, Math.min(42, (w - 16) / Math.min(21, uw(a) + uw(b)) * .98)) + 11)) - 11;
  /** 品名と値段を、表にせず1行ずつ紙幅に組む。値段だけ色を変える */
  function wall(sh: S, its: Row[], x: number, y: number, w: number) {
    for (const [a0, b] of its) {
      let a = a0; while (uw(a) + uw(b) > 21 && a.length > 4) a = [...a.replace(/…+$/, '')].slice(0, -1).join('').trimEnd() + '…';
      const ua = uw(a), ub = uw(b), g = 16, h = Math.max(26, Math.min(42, (w - g) / (ua + ub) * .98)), wa = Math.min((w - g) * ua / (ua + ub), ua * h * 1.35), wb = Math.min(w - g - wa, ub * h * 1.35), o: Opt = { gap: 3, cov: .66, tmax: .13, cut: .2 };
      sh.fill(line(a, x, y, wa, h, o), 'ink'); sh.fill(line(b, x + w - wb, y, wb, h, o), 'main'); y += h + 11;
    }
  }

  function oshi(d: OshiArt, photo: boolean): Sheet {
    const sh = sheet(), t = norm(d.work), o = norm(d.oshi || d.work), fy = foot(sh, d), solo = !d.oshi || !d.work; let bottom = fy - 18;
    const goods = d.goods?.items.length ? d.goods : null;
    if (goods) {
      const its = goods.items.slice(0, 3).map((q): Row => [norm(q.name), norm(q.price ?? q.date ?? '')]), wh = wallH(its, W - 2 * M), tot = 62; let y = fy - 20 - tot;
      const q = small(goods.more ? `+${goods.more}件` : '', M, y + tot - 22, 22); if (goods.more) sh.fill(q, 'ink');
      sh.fill(small('今月', M, y + (goods.more ? 4 : 20), 22), 'ink');
      const tw = Math.min(W - 2 * M - Math.max(82, width(q) + 16), uw(goods.total) * tot * 1.25); sh.fill(line(goods.total, W - M - tw, y, tw, tot, { gap: 5, cov: .7, tmax: .15, cut: .2 }), 'main');
      y -= 20 + wh; wall(sh, its, M, y, W - 2 * M); bottom = y - 20;
    }
    let rs: string[] | undefined, y1 = bottom, y0 = M; const w = W - 2 * M;
    if (!solo) {
      const maxh = goods ? 78 : 130, mn = goods ? 50 : 58; let th = titleNeed(t, maxh, mn);
      const rr = rowsOf(o, w, bottom - th - 16 - M), cap = w / Math.max(...rr.map(uw)) * 1.96 * rr.length; // 主役が細長くなりすぎない高さまで
      const n = o.length, one = !goods && !photo && n >= 3 && n <= 4 && (rr.length === 1 || rr.length === n);
      if (one) { // 3〜4字の名前は1段。細長くなる分は、作品の名前を大きく組む
        rs = [o]; const full = bottom - 16 - M, cw = w / uw(o), t1 = w / uw(t) * 2.1, R = full - t1 <= cw * 2.9 ? [t] : wrap(t, w, full - cw * 2.7, 8, 3);
        th = Math.min(Math.max(th, full - cw * (R.length === 1 ? 2.45 : 2.7)), sum(R.map((r) => w / uw(r) * 2.1)) + 8 * (R.length - 1)); block(sh, t, M, bottom - th, w, th, 'ink', 8, 4, R);
      } else if (!goods && titleRows(t) === 1 && bottom - th - 16 - M > cap) { th = Math.min(th * 1.55, bottom - 16 - M - cap); sh.fill(line(t, M, bottom - th, Math.min(w, uw(t) * th * 1.75), th, TT), 'ink'); }
      else titleBlock(sh, t, bottom - th, 'ink', maxh, mn);
      y1 = bottom - th - 16;
    }
    // 写真は「もう1字」。字がその上に食い込み、紙の色の縁が写真を切る
    const x1 = W - M, x0 = photo && o.length <= 2 && !goods ? x1 - (x1 - M) * .555 : M, wide = photo && x0 === M;
    const make = () => { if (wide) y0 = y1 - (y1 - M) * .53; return union(giant(o, x0, y0, x1 - x0, y1 - y0, rs)); };
    // 推しポイントは主役の字の線の中に。小さくしか入らない（画の多い漢字など）時は、字をふさがないように下の1行へ出す
    const pts = d.points.slice(0, 3).map(norm); let big = make(), put = pts.length ? placeIn(big, pts, 44, 18) : null;
    if (pts.length && (!put || put.s < (/[\u3400-\u9fff]/.test(o) ? 32 : 23))) { put = null; y1 -= 38; big = make(); sh.fill(fitSmall(pts.join('  ／  '), M, y1 + 10, 27, w), 'ink'); }
    if (photo) { sh.photo(wide ? rect(0, 0, W, y1 * .57) : rect(0, 0, x1 * .6, y1)); sh.fill(grow(big, 10), 'paper'); }
    sh.fill(big, 'main');
    put?.res.forEach((q) => sh.fill(q, 'paper'));
    return sh.done();
  }

  function works(d: WorksArt): Sheet {
    const sh = sheet(), ts = d.works.map(norm).filter(Boolean).slice(0, 5), fy = foot(sh, d), g = 9, bh = fy - 20 - M, n = ts.length;
    if (n <= 1) { // 1つだけ: 題を紙いっぱいに
      const t = ts[0] ?? '', y1 = fy - 18; if (!t) return sh.done();
      if (t.length <= 4) sh.fill(giant(t, M, M, W - 2 * M, y1 - M), 'main');
      else {
        const R = wrap(t, W - 2 * M, (y1 - M) * .72, 14), us = R.map((r) => (1 / uw(r)) ** .9), all = y1 - M - 14 * (R.length - 1); let y = M;
        R.forEach((r, i) => { const h = all * us[i] / sum(us); sh.fill(line(r, M, y, W - 2 * M, h, { gap: 9, cov: .7, tmax: .17, slit: .034, cut: .15 }), 'main'); y += h + 14; });
      }
      return sh.done();
    }
    // 1つだけ右の列に縦で組む
    const vi = n >= 4 ? ts.findIndex((t, i) => i > 0 && !latin(t) && t.length >= 3 && t.length <= 9) : -1, cw = 96, bw = W - 2 * M - (vi > 0 ? cw + g + 5 : 0);
    if (vi > 0) sh.fill(line(ts[vi], W - M - cw, M, cw, bh, { ...TT, vert: true }), 'ink');
    const rest = ts.filter((_, i) => i !== 0 && i !== vi), [a, b] = uw(ts[0]) > (n <= 2 ? 3.4 : 4.5) ? cut2(ts[0]) : [ts[0], ''], h1 = bh * (n <= 2 ? .72 : .56), ha = h1 * (b ? .7 : 1); let y = M;
    sh.fill(line(a, M, y, bw, ha, { gap: 7, cov: .66, tmax: .18, cut: .25 }), 'main'); y += ha + g;
    if (b) { sh.fill(line(b, M, y, bw, h1 - ha - g, TT), 'main'); y = M + h1 + g; }
    // 長い題は2段に割って、字がつぶれないようにする
    const rows = rest.flatMap((t, i) => { const long = bw / uw(t) < 34 && cut2(t)[1]; return (long ? cut2(t) : [t]).map((r) => ({ r, i })); });
    const L0 = M + bh - y - g * (rows.length - 1), hs = rows.map(({ r }, i) => (bw / Math.max(4, uw(r))) ** .85 * (i === 0 ? 1.18 : 1));
    rows.forEach(({ r, i }, k) => { const h = L0 * hs[k] / sum(hs); sh.fill(line(r, M, y, Math.min(bw, uw(r) * h * 1.9), h, TT), i % 2 ? 'main' : 'ink'); y += h + g; });
    return sh.done();
  }

  /** 上の小さい字。左=あと・番号、右=品名・日付 */
  function info(sh: S, d: DayArt, verb: string, c: Role): number {
    sh.fill(small(verb, M, M, 24), c); sh.fill(small(`No.${d.no}`, M, M + 33, 20), c); const x = W * .4;
    sh.fill(fitSmall(norm(d.item), x, M, 24, W - M - x, 19), c); sh.fill(small(d.date, x, M + 33, 24), c);
    search(sh, W - M, M + 66, c); return M + 82;
  }
  /** 題を右の列に縦組み。長い題は2列、英字は横に寝かせる。使った幅を返す */
  function sideTitle(sh: S, t: string, x1: number, y0: number, y1: number): number {
    const all = y1 - y0;
    if (latin(t)) { const cw = Math.min(88, all / uw(t) * 1.45), g = rot90(line(t, 0, 0, Math.min(all, uw(t) * cw * 1.2), cw, TT)); sh.fill(move(g, x1, y0), 'ink'); return cw; }
    if (units(t, true) * 88 * .66 <= all) { sh.fill(line(t, x1 - 88, y0, 88, Math.min(all, units(t, true) * 88 * 1.45), { ...TT, vert: true }), 'ink'); return 88; }
    const [a, b] = cut2(t), cw = 56, k = Math.min(cw * 1.5, all / Math.max(units(a, true), units(b || a, true)));
    sh.fill(line(a, x1 - cw, y0, cw, k * units(a, true), { ...TT, vert: true }), 'ink'); if (!b) return cw;
    sh.fill(line(b, x1 - 2 * cw - 10, y0, cw, k * units(b, true), { ...TT, vert: true }), 'ink'); return 2 * cw + 10;
  }
  /** 日めくり。1桁は題を右の列に、2桁以上は題を数字の線の中に（入らなければ上に） */
  function day(d: DayArt, photo: boolean): Sheet {
    const sh = sheet(), X = 14, E = photo ? EDGE : 0, t = norm(d.work), nu = d.days, n = String(nu), one = n.length === 1, y0 = info(sh, d, d.verb + 'まで あと', 'ink'); let word = d.word ? norm(d.word) : '', lim = y0 + 18;
    if (d.price) { const x = W * .4, h = Math.min(64, (W - M - x) / uw(d.price)), w = Math.min(W - M - x, uw(d.price) * h * 1.25); sh.fill(line(d.price, W - M - w, y0 + 14, w, h, { gap: 5, cov: .7, tmax: .15, cut: .2 }), 'ink'); lim = y0 + 94; }
    const level = nu <= 1 ? .84 : Math.max(.47, .825 - .0135 * nu), fat = one ? (n !== '1' ? .35 : .5) : photo ? .47 : .44 - .16 * Math.min(nu, 30) / 30;
    let base = Math.max(H * (1 - level), lim), dw = W - 2 * X;
    const rows = (mw: number): [string, number][] => (units(word) <= 12 ? [word] : cut2(word).filter(Boolean)).map((r) => [r, Math.min(37, mw / uw(r) / .95)]);
    if (one) { const cw = sideTitle(sh, t, W - M, base, H - M); dw = Math.min(W - M - cw - 18 - X, (H - base) * (n !== '1' ? .86 : .74)); }
    if (photo && !one) { // 写真で抜く2桁は、題もひとことも上に
      const th = titleNeed(t, 72); titleBlock(sh, t, lim, 'ink', 72); let y = lim + th + 14;
      if (word) { for (const [r, h] of rows(W - 2 * M)) { sh.fill(line(r, M, y, Math.min(W - 2 * M, uw(r) * h * 1.05), h, TT), 'ink'); y += h + 7; } y += 7; }
      base = Math.max(base, y + 2); word = '';
    }
    const free = one || photo; let g: Paths = [], tf: Spot | null = null, f: Spot | null = null, R: [string, number][] = [], bot = H, top = base;
    search: for (const band of word ? [false, true] : [false]) { // ひとこと: まず数字の線の中、だめなら紙の下に段を取る
      R = band ? rows(one ? dw + X - M : W - 2 * M) : []; const bh = band ? sum(R.map((r) => r[1] + 7)) + M + 9 : 0; bot = H - bh;
      for (const inside of free ? [null] : [true, false]) {
        top = one ? base : Math.max(lim, base - bh); if (inside === false) top = Math.max(top, lim + titleNeed(t, 96) + 18);
        g = union(bigNumber(n, X + E, top + E, dw - 2 * E, bot - top - E, fat, E ? 2 * E + 3 : 14)); let room = inter(g, rect(0, 0, W, H)); tf = f = null;
        if (inside) {
          const q = fmax(room, t);
          if (!q || Math.min(q.a, q.w * q.h / units(t, q.v) / Math.max(1, q.a)) < 33 || (q.v && q.h / units(t, true) < .72 * q.w)) continue;
          tf = q; room = diff(room, rect(q.x - 16, q.y - 16, q.x + q.w + 16, q.y + q.h + 16));
        }
        if (word && !band && !photo && units(word) <= 10) f = fmax(room, word, { vmin: 26, cap: 48, asps: [.7, .85, 1], vert: [false] }) ?? fmax(room, word, { vmin: 26, cap: 48, asps: [.85, 1, 1.2], vert: [true] });
        if (!word || band || f) break search;
      }
    }
    if (photo) { sh.fill(grow(g, EDGE), 'main'); sh.photo(g); } // 数字の形で写真を切り抜き、縁に刷り色を残す
    else sh.fill(g, 'main');
    if (tf) sh.fill(line(t, tf.x, tf.y, tf.w, tf.h, { ...TT, vert: tf.v }), 'paper');
    else if (!free) titleBlock(sh, t, lim + 2, 'ink', Math.min(96, top - lim - 18));
    if (f) sh.fill(line(word, f.x, f.y, f.w, f.h, { ...TT, vert: f.v }), 'paper');
    let y = bot + 16;
    for (const [r, h] of R) { sh.fill(line(r, M, y, Math.min(one ? dw + X - M : W - 2 * M, uw(r) * h * 1.05), h, TT), 'ink'); y += h + 7; }
    return sh.done();
  }
  /** 当日。紙と主役の色が入れ替わり、数字の代わりに「今日」（自分で描いた字） */
  function today(d: DayArt, photo: boolean): Sheet {
    const sh = sheet(true), t = norm(d.work), y0 = info(sh, d, d.verb.endsWith('日') ? d.verb : d.verb + '日', 'main'), h = 392, top = H - h, a = 52, w = 248, b = a * .98;
    const st = (p: [number, number][], q: number) => stroke(p.map(([u, v]) => [u * w, v * h]), q / 2, 'miter');
    const ima = inter(union(st([[-.06, .42], [.5, .06], [1.06, .42]], a), st([[.27, .47], [.73, .47]], a * .8), st([[.08, .665], [.82, .665], [.36, 1.08]], a * .92)), rect(0, 0, w, h));
    const hi = diff(rect(0, 0, w, h), [...rect(b, b * .85, w - b, h / 2 - b * .36), ...rect(b, h / 2 + b * .36, w - b, h - b * .85)]);
    const z = y0 + 18; let bh = top - 18 - z, word = d.word ? norm(d.word) : '';
    if (photo) sh.photo(rect(0, top - 14, W, H));
    const big = move([...ima, ...move(hi, w + 16, 0)], 14, top); if (photo) sh.fill(grow(big, 9), 'paper'); sh.fill(big, 'main');
    if (d.price && !word) word = d.price;
    if (word) { const hw = Math.min(34, (W - 2 * M) / uw(word) / .8); sh.fill(line(word, M, z + bh - hw, Math.min(W - 2 * M, uw(word) * hw * 1.05), hw, TT), 'main'); bh -= hw + 12; }
    block(sh, t, M, z, W - 2 * M, bh, 'main', 8, 3); return sh.done();
  }
  return { oshi, works, day: (d: DayArt, photo: boolean) => (d.days <= 0 ? today(d, photo) : day(d, photo)) };
}
