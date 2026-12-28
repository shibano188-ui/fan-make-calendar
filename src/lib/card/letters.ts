import { affine, area, bounds, closing, diff, EMPTY, fit, grow, hull, inter, move, parts, poly, rect, rot180, rot90, stroke, thick, topo, union, width, type Paths } from './geom';

// 刷り方「特大」の字。細い骨組み（M PLUS 1 の細い字）をマスの形に引き伸ばしてから、同じ太さの肉を付ける。
// こうすると、縦長・横長に伸ばしても線の太さがそろう。数字の主役と「今日」は自分で描いた骨組み。
// 試作（Python の bkit.py）を移したもの

/** 端末が遅い時に画面を固めないための合図。字を作る時間が続いたら投げ、受け取った側が一息おいて最初からやり直す（出来た字は覚えているので、続きから進む） */
export const PAUSE = Symbol('pause');
const SLICE_MS = 70;

/** 1字の輪郭（1字=1000 の座標・下が＋・ベースラインが0）。wg は太さ 100〜900 */
export type OutlineOf = (ch: string, wg: number) => Paths;

/** 弱める度合い・守る度合いはここだけ。keep=字のすき間を、書体の太字の何割まで残すか */
export const LETTER = { keep: .62, keepHira: .74 };

export const SMALL = 'ッャュョァィゥェォヵヶっゃゅょぁぃぅぇぉ';
const SYM = '‼⁉×☆★♪♡♥❤♫◎○●◇◆□■△▲▽▼※【】「」『』《》〈〉（）…〜～＝–—―“”‘’';
export const OPEN = '「『【（(《〈“‘';
const ROT = '〜～：:（）()【】「」『』《》〈〉…=＝-–—―'; // 縦組みで寝かせる
export const isAscii = (c: string) => c.charCodeAt(0) < 128 || SYM.includes(c);
export const isKana = (c: string) => (c >= '\u3040' && c <= '\u30ff') || isAscii(c);
const isAlpha = (c: string) => /[A-Za-z]/.test(c);
const isAlnum = (c: string) => /[A-Za-z0-9]/.test(c);
/** 全角の英数字・記号を半角に */
export const norm = (t: string) => [...t].map((c) => ((c >= '！' && c <= '～' && !'～（）'.includes(c)) || (c >= 'Ⅰ' && c <= 'ⅿ') || '²³'.includes(c) ? c.normalize('NFKC') : c)).join('').replace(/−/g, '-').trim();

const BONES = [820, 700, 560, 440, 320, 220, 140, 100];
const CAP = 730;
const r2 = (v: number) => Math.round(v * 100) / 100;
export type Opt = { gap?: number; cov?: number; tmax?: number; slit?: number; cut?: number; bone?: number | null; weights?: number[]; even?: boolean; vert?: boolean };

/** 超楕円の弧。主役の数字に使う */
export function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 2.35, k = 64): [number, number][] {
  const o: [number, number][] = [];
  for (let i = 0; i <= k; i++) {
    const a = (a0 + (a1 - a0) * i / k) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    o.push([cx + rx * Math.sign(c) * Math.abs(c) ** (2 / n), cy + ry * Math.sign(s) * Math.abs(s) ** (2 / n)]);
  }
  return o;
}
const disc = (cx: number, cy: number, r: number, ry = r) => poly(Array.from({ length: 72 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 36), cy + ry * Math.sin(i * Math.PI / 36)] as [number, number]));

export function makeLetters(outline: OutlineOf, has: (ch: string) => boolean) {
  const memo = <T,>(m: Map<string, T>, k: string, f: () => T): T => { const v = m.get(k); if (v !== undefined) return v; const n = f(); m.set(k, n); return n; };
  const G = new Map<string, Paths>(), B = new Map<string, Paths[]>(), L = new Map<string, Paths>(), LN = new Map<string, Paths>(), SM = new Map<string, [Paths, number]>();

  /** M PLUS 1 に無い記号。中を抜く物は、線の太さを太さの指定に合わせる */
  function symbol(ch: string, wg: number): Paths | null {
    const cx = 0, cy = -380, R = 400, t = 40 + wg * .05; let g: Paths | null = null;
    if ('★☆'.includes(ch)) { const r = R * 1.08; g = poly(Array.from({ length: 10 }, (_, i) => { const k = r * (i % 2 ? .46 : 1); return [cx + k * Math.sin(i * Math.PI / 5), cy + r * .04 - k * Math.cos(i * Math.PI / 5)] as [number, number]; })); }
    else if ('♥♡❤'.includes(ch)) g = poly(Array.from({ length: 120 }, (_, i) => { const a = i * Math.PI / 60, k = R / 16; return [cx + k * 16 * Math.sin(a) ** 3, cy - k * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 1.5)] as [number, number]; }));
    else if ('●○◎'.includes(ch)) g = disc(cx, cy, R);
    else if ('◆◇'.includes(ch)) g = poly([[cx, cy - R], [cx + R, cy], [cx, cy + R], [cx - R, cy]]);
    else if ('■□'.includes(ch)) g = rect(cx - R * .88, cy - R * .88, cx + R * .88, cy + R * .88);
    else if ('▲△'.includes(ch)) g = poly([[cx, cy - R * .85], [cx + R, cy + R * .85], [cx - R, cy + R * .85]]);
    else if ('▼▽'.includes(ch)) g = poly([[cx, cy + R * .85], [cx + R, cy - R * .85], [cx - R, cy - R * .85]]);
    if (g) {
      if ('☆♡○◇□△▽◎'.includes(ch)) g = diff(g, grow(g, -t, 'miter', 5));
      return ch === '◎' ? union(g, disc(cx, cy, R * .36)) : g;
    }
    if ('♪♫'.includes(ch)) return union(disc(-130, -90, 175, 130), rect(-12 - t * .2, -780, 38 + t * .5, -90), poly([[38, -780], [38, -560], [290, -400], [330, -520], [38 + t * .5, -780]]));
    if ('‼⁉'.includes(ch)) { const p = glyph('!', wg), q = glyph(ch === '‼' ? '!' : '?', wg); return union(p, move(q, bounds(p)[2] - bounds(q)[0] + 90, 0)); }
    return null;
  }
  const glyph = (ch: string, wg: number): Paths => memo(G, ch + wg, () => (has(ch) ? null : symbol(ch, wg)) ?? outline(ch, wg));

  const cutOf = (ch: string, cut: number) => (isAscii(ch) ? 0 : ch >= '\u3040' && ch < '\u30a0' ? cut * .25 : cut);
  function make(ch: string, w: number, h: number, t0: number, cut: number, wg: number, slit: number): Paths {
    const m = Math.min(w, h), i = Math.min(t0 * (1 - cutOf(ch, cut)), m * .45), t = Math.min(t0, m * .45), b = rect(0, 0, w, h);
    return inter(closing(inter(grow(fit(glyph(ch, wg), i, i, w - 2 * i, h - 2 * i), t), b), Math.max(1, m * slit * .4)), b);
  }
  /** 字のすき間（開いた谷と、閉じた穴）の形。書体のいちばん太い字から取り、マスを 100×100 とした座標で持つ */
  const bays = (ch: string) => memo(B, ch, () => {
    const q = fit(glyph(ch, 900), 0, 0, 100, 100);
    return parts(grow(grow(diff(hull(q), q), -1.2, 'round'), 1.2, 'round')).filter((p) => area(p) > 60);
  });
  /** すき間がどれだけ残っているか（いちばん埋まった所の割合。1=書体の太字と同じ） */
  function openness(ch: string, g: Paths, w: number, h: number): number {
    const bs = bays(ch); if (!bs.length) return 1;
    const u = affine(g, 100 / w, 100 / h, 0, 0);
    return Math.min(...bs.map((p) => area(diff(p, u)) / area(p)));
  }
  /** w×h に1字。線の太さは、字の穴や部品の数が変わらない所まで太らせる。T=目標の太さ */
  let spent = 0;
  const letter = (ch: string, w: number, h: number, cov = .62, tmax = .2, slit = .028, cut = .3, bone: number | null = null, T: number | null = null): Paths =>
    memo(L, [ch, w, h, cov, tmax, slit, cut, bone, T].join(), () => {
      if (spent > SLICE_MS) { spent = 0; throw PAUSE; }
      const start = performance.now(), b0 = bounds(glyph(ch, 100)), sx = w / Math.max(1, b0[2] - b0[0]), sy = h / Math.max(1, b0[3] - b0[1]), r = Math.max(sx / sy, sy / sx), m = Math.min(w, h);
      let wg = bone ?? (r < 1.5 ? 820 : r < 2 ? 700 : r < 2.7 ? 560 : r < 3.5 ? 440 : 320);
      if (T && !bone) for (const b of BONES.filter((v) => v <= wg)) { wg = b; if (thick(make(ch, w, h, m * .004, cut, b, slit)) <= T) break; }
      const am = w * h * .0005, thin = make(ch, w, h, m * .004, cut, wg, slit), t0 = topo(thin, am), kana = isKana(ch), s = m * slit;
      const keep = ch >= '\u3040' && ch < '\u30a0' ? LETTER.keepHira : kana || bays(ch).length <= 6 ? LETTER.keep : LETTER.keep * .72;
      // 開いた谷（んの右、人の足の間）が埋まらないように
      const need = isAscii(ch) ? 0 : Math.min(keep, .85 * openness(ch, thin, w, h));
      let lo = m * .004, hi = m * tmax;
      for (let i = 0, n = m < 60 ? 6 : 8; i < n; i++) { // 小さい字は、細かく詰めても見分けが付かない
        const t = (lo + hi) / 2, g = make(ch, w, h, t, cut, wg, slit), ag = area(g);
        let bad = ag / (w * h) > cov || (!!T && thick(g) > T) || (!!need && thick(g) > m * (kana ? .31 : .235));
        if (!bad) {
          const c = closing(g, s), tp = topo(kana ? c : g, am);
          bad = (area(c) - ag) / (w * h) > (kana ? .004 : .02) || (kana ? tp[0] !== t0[0] || tp[1] !== t0[1] : tp[1] > t0[1] || tp[0] < t0[0] - 1);
        }
        if (kana && !bad) { const d = topo(grow(g, s * .34), am); bad = d[0] < t0[0] || d[1] > t0[1]; }
        if (!bad && need) bad = openness(ch, g, w, h) < need;
        if (bad) hi = t; else lo = t;
      }
      const out = make(ch, w, h, lo, cut, wg, slit); spent += performance.now() - start; return out;
    });

  /** [進む幅, 字の実寸の幅, 上端, 下端]。幅は漢字1字=1、上下は 0〜1 */
  function cell(ch: string, vert: boolean): [number, number, number, number] {
    if (SMALL.includes(ch)) return vert ? [.76, .76, 0, 1] : [.76, .76, .24, 1];
    if (ch === 'ー') return [.74, .74, 0, 1];
    if (ch === '・') return [.42, .42, 0, 1];
    if (ch === ' ' || ch === '　') return [.34, 0, 0, 1];
    const [a, b, c, d] = bounds(glyph(ch, 800));
    if (isAscii(ch)) {
      let w = (c - a) / 860, top = 1 + b / CAP, bot = 1 + d / CAP;
      if (SYM.includes(ch)) { top = Math.max(0, (b + 835) / 910); bot = Math.min(1, (d + 835) / 910); }
      if (vert && ROT.includes(ch)) { w = Math.max(.2, w); return [w + .06, w, 0, 1]; }
      if (vert && '!?‼⁉'.includes(ch)) return [.92, Math.max(.3, w), 0, 1];
      if (/[A-Z0-9]/.test(ch)) { top = 0; bot = 1; }
      return [Math.max(.2, w) + .02, Math.max(.2, w), Math.max(-.02, top), bot];
    }
    const nw = Math.min(1, Math.max(.7, (c - a) / 850)), nh = Math.min(1, Math.max(.52, (d - b) / 850));
    if (ch === '一') return vert ? [.42, .42, 0, 1] : [.86, .86, 0, 1];
    if (vert) return [nh, nh, 0, 1];
    if (d - b < 560) return [nw, nw, Math.max(0, (b + 790) / 870 - .04), Math.min(1, (d + 790) / 870 + .04)]; // へ・つ など平たい字は、縦に伸ばさない
    return [nw, nw, 0, 1];
  }
  const units = (t: string, vert = false) => [...t].reduce((n, c) => n + cell(c, vert)[0], 0);

  /** 1行（1列）を w×h ぴったりに */
  const line = (text: string, x: number, y: number, w: number, h: number, o: Opt = {}): Paths =>
    move(memo(LN, [text, w, h, JSON.stringify(o)].join('|'), () => compose(text, w, h, o)), x, y);
  function compose(text: string, w: number, h: number, o: Opt): Paths {
    const { gap = 6, cov = .62, tmax = .2, slit = .028, weights, cut = .3, bone = null, even = true, vert = false } = o;
    if (vert) text = text.replace(/!!/g, '‼').replace(/!\?/g, '⁉');
    const chars = [...text], cs = chars.map((c) => cell(c, vert));
    // 下に出る字（, g y など）がある行は、その分だけ全体を縮める
    if (!vert) { const dn = Math.max(1, ...cs.map((c) => c[3])); if (dn > 1.02) h /= dn; }
    const us = cs.map((c, i) => c[0] * (weights ? weights[i] : 1)), k = ((vert ? h : w) - gap * (chars.length - 1)) / us.reduce((a, b) => a + b, 0);
    let p = 0;
    const plan = chars.map((c, i) => {
      const a = us[i] * k, q = cs[i]; let cw: number, ch: number, ox: number, oy: number;
      if (vert) {
        [cw, ch, ox, oy] = [w, a, 0, p];
        if (SMALL.includes(c)) { ox = w * .24; cw = w * .76; }
        else if (isAscii(c) && !/\s/.test(c) && !ROT.includes(c)) { cw = Math.min(w, Math.max(w * .3, w * q[1])); ox = (w - cw) / 2; }
      } else [cw, ch, ox, oy] = [a * (q[0] ? q[1] / q[0] : 1), h * (q[3] - q[2]), p, h * q[2]];
      p += a + gap;
      return { c, cw: r2(cw), ch: r2(ch), ox, oy, g: EMPTY };
    });
    const skip = (c: string) => 'ー・一 　'.includes(c), space = (c: string) => c === ' ' || c === '　';
    const mk = (c: string, cw: number, ch: number, T: number | null, cv = cov, sl = slit, bn = bone) => letter(c, cw, ch, cv, tmax, sl, cut, bn, T);
    const base = plan.filter((q) => !skip(q.c) && !(isAscii(q.c) && !isAlnum(q.c))).map((q) => thick(mk(q.c, q.cw, q.ch, null)));
    const th = (base.length ? base : [thick(rect(0, 0, w * .2, h))]).sort((a, b) => a - b);
    const mm = (cw: number, ch: number) => .11 * Math.min(cw, ch); // かなは最低でもこの太さ（濁点や小書きのすき間のせいで、糸のように細く止まるのを防ぐ）
    const ref = Math.max(th[Math.floor(th.length * .8)], chars.every(isKana) ? Math.min(...plan.filter((q) => !space(q.c)).map((q) => mm(q.cw, q.ch))) : 0);
    let T = th[Math.floor(th.length * .45)];
    if (T < .72 * ref || th[0] < .72 * ref) T = th.find((v) => v >= .72 * ref) ?? 1.6 * ref; // 細くなった字に、行の太さを引きずられない
    // 英字は書体の形のまま（どの字も同じ倍率で伸びるので、太さはもともとそろっている）。伸ばし方がきつい時だけ骨組みから作る
    const al = plan.filter((q) => isAlpha(q.c)); let wl = 0;
    if (al.length) {
      const r0 = al.map((q) => { const b = bounds(glyph(q.c, 820)); return (q.cw / (b[2] - b[0])) / (q.ch / (b[3] - b[1])); }).sort((a, b) => a - b)[al.length >> 1];
      if (r0 > .55 && r0 < 1.8) wl = [900, 820, 700, 560].find((v) => al.reduce((n, q) => n + thick(fit(glyph(q.c, v), 0, 0, q.cw, q.ch)), 0) / al.length <= T * 1.1) ?? 560;
    }
    const out = plan.filter((q) => !space(q.c));
    for (const q of out) {
      const { c, cw, ch } = q;
      if (c === 'ー') q.g = vert ? rect(cw / 2 - T * .62, 0, cw / 2 + T * .62, ch) : rect(0, ch / 2 - T * .62, cw, ch / 2 + T * .62);
      else if (c === '一') q.g = rect(0, ch / 2 - T * .62, cw, ch / 2 + T * .62);
      else if (c === '・') q.g = rect(cw / 2 - T * .75, ch / 2 - T * .75, cw / 2 + T * .75, ch / 2 + T * .75);
      else if (vert && ROT.includes(c)) { const z = rot90(glyph(c, 820)), zw = Math.min(cw, cw * width(z) / 900); q.g = fit(z, (cw - zw) / 2, 0, zw, ch); }
      else if (isAscii(c) && !isAlnum(c) && !'〜～'.includes(c)) q.g = fit(glyph(c, 820), 0, 0, cw, ch);
      else if (wl && isAlpha(c)) q.g = fit(glyph(c, wl), 0, 0, cw, ch);
      else {
        const T1 = r2(T * (isKana(c) ? 1.1 : 1)), dak = c.normalize('NFD').length > 1; let g = mk(c, cw, ch, even && chars.length > 1 ? T1 : null); // 行の太さをそろえる
        const enough = Math.max((SMALL.includes(c) || dak ? .6 : .72) * Math.min(T, ref), isKana(c) && !isAscii(c) ? mm(cw, ch) : 0);
        for (const [sl, bn] of [[.03, bone], [.02, null], [.016, 820]] as [number, number | null][]) { // 1字だけ細く残ったら、すき間の条件をゆるめてもう一度
          if (thick(g) >= enough) break;
          const n = mk(c, cw, ch, T1, cov + .06, sl, bn); if (thick(n) > thick(g)) g = n;
        }
        q.g = g;
      }
    }
    const ks = out.filter((q) => !isAscii(q.c) && !skip(q.c));
    if (!even && ks.length > 1) { // 濁点などで細くなった字があれば、太い字をそこへ寄せる
      const lim = 1.45 * Math.min(...ks.map((q) => thick(q.g) / Math.min(q.cw, q.ch)));
      for (const q of ks) {
        const t = r2(lim * Math.min(q.cw, q.ch)); if (thick(q.g) <= t) continue;
        const c = ([[slit, bone], [.03, bone], [.02, null], [.016, 820]] as [number, number | null][]).map(([sl, bn]) => mk(q.c, q.cw, q.ch, t, cov, sl, bn)).filter((g) => thick(g) >= .75 * t && thick(g) <= t * 1.05);
        if (c.length) q.g = c.reduce((a, b) => (thick(b) > thick(a) ? b : a));
      }
    }
    return out.flatMap((q) => move(q.g, q.ox, q.oy));
  }

  /** 小さい字（字の実寸で詰める）。[形, 幅] */
  const small0 = (text: string, s: number, track: number, vert: boolean, wg: number): [Paths, number] => memo(SM, [text, s, track, vert, wg].join('|'), () => {
    const k = s / .88 / 1000; let p = 0; const out: Paths = [];
    for (const c of text) {
      if (c === ' ' || c === '　') { p += s * .28; continue; }
      let g = glyph(c, wg); if (!g.length) continue;
      let [a, b, cc, d] = bounds(g);
      if (vert) {
        if (c === 'ー' || ROT.includes(c)) { g = rot90(g); [a, b, cc, d] = bounds(g); }
        out.push(...affine(g, k, k, -(a + cc) / 2 * k + s / 2, p - b * k)); p += (d - b) * k + s * track;
      } else { out.push(...affine(g, k, k, p - a * k, s * .93)); p += (cc - a) * k + s * track; }
    }
    return [out, p - s * track];
  });
  function small(text: string, x: number, y: number, s: number, o: { align?: 'l' | 'r' | 'c'; track?: number; vert?: boolean; wg?: number } = {}): Paths {
    const [g, p] = small0(text, s, o.track ?? .06, !!o.vert, o.wg ?? 800);
    return move(g, x - (o.align === 'r' ? p : o.align === 'c' ? p / 2 : 0), y);
  }
  /** 幅に入るまで縮め、それでも入らなければ … で止める */
  function fitSmall(text: string, x: number, y: number, s: number, maxw: number, mn = 15): Paths {
    while (s > mn && width(small(text, 0, 0, s)) > maxw) s -= .5;
    let t = text;
    while (t.length > 1 && width(small(t, 0, 0, s)) > maxw) t = [...t.replace(/…+$/, '')].slice(0, -1).join('').trimEnd() + '…';
    return small(t, x, y, s);
  }

  return { glyph, letter, cell, units, line, small, fitSmall };
}
export type Letters = ReturnType<typeof makeLetters>;

// ── 主役の数字（自分で描いた骨組み）。w×h に数字1つ。a=線の太さ。端は必ず紙の中に納まる
function digit(d: string, w: number, h: number, a: number): Paths {
  const r = a / 2, x0 = r, y0 = r, x1 = w - r, y1 = h - r, cx = w / 2, B = rect(0, 0, w, h);
  const open = (p: [number, number][], q = r) => stroke(p, q), ring = (p: [number, number][]) => stroke(p.slice(0, -1), r, 'round', true);
  if (d === '0') return ring(arc(cx, h / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 360));
  if (d === '1') { const sx = w - r; return union(open([[sx, 0], [sx, h]]), inter(open([[sx + r * .2, -a * .1], [-a * .2, h * .3]], r * .92), rect(0, 0, sx, h))); }
  if (d === '2') {
    const ym = h * .31, rx = (x1 - x0) / 2, top = arc(cx, ym, rx, ym - r, 188, 360), p0 = top[top.length - 1], p3 = [x0 + rx * .12, h - a * .55], p1 = [p0[0], ym + h * .13], p2 = [p3[0] + (x1 - x0) * .42, p3[1] - h * .24];
    const nk = Array.from({ length: 40 }, (_, i) => { const t = (i + 1) / 40, u = 1 - t; return [0, 1].map((k) => u ** 3 * p0[k] + 3 * t * u * u * p1[k] + 3 * t * t * u * p2[k] + t ** 3 * p3[k]) as [number, number]; });
    return inter(union(open([...top, ...nk]), rect(0, h - a, w, h)), B);
  }
  if (d === '3') {
    const q = h * .475, r1 = (q - y0) / 2, rr = (y1 - q) / 2, rx = (x1 - x0) / 2;
    return inter(union(open(arc(cx, y0 + r1, rx * .93, r1, 196, 450)), open(arc(cx, q + rr, rx, rr, 270, 526)), rect(cx - w * .1, q - r, cx + 1, q + r)), B);
  }
  if (d === '4') {
    const sx = w * .74, yb = h * .7;
    return inter(union(rect(sx - r, 0, sx + r, h), rect(0, yb - r, w, yb + r), inter(open([[sx - r * .2, -a * .1], [-a * .16, yb + r * .2]], r * .94), rect(0, 0, sx, yb + r))), B);
  }
  if (d === '5') {
    const yb = h * .655, ry = h - r - yb, bowl = open(arc(cx, yb, (x1 - x0) / 2, ry, 250, 512)), xl = w * .09;
    const v = inter(bowl, rect(xl + a, 0, xl + a + 1, yb)), y = v.length ? bounds(v)[3] : yb - ry + r; // 縦の棒の下端を、椀の内側の線に合わせる
    return inter(union(rect(xl, 0, w * .95, a), rect(xl, 0, xl + a + 1, y), diff(bowl, rect(-w, -h, xl + a, yb - r * .2))), B);
  }
  if (d === '6' || d === '9') {
    const q = h * .64, g = inter(union(ring(arc(cx, q, (x1 - x0) / 2, h - r - q, 0, 360)), open(arc(cx, h * .5, (x1 - x0) / 2, h * .5 - r, 180, 304)), open([[x0, h * .48], [x0, q]])), B);
    return d === '6' ? g : rot180(g, cx, h / 2);
  }
  if (d === '7') { const xb = w * .24; return poly([[0, 0], [w, 0], [w, a * .98], [xb + a * 1.12, h], [xb, h], [w - a * 1.22, a], [0, a]]); }
  const q = h * .475, r1 = (q - y0) / 2, rr = (y1 - q) / 2; // 8
  return union(ring(arc(cx, y0 + r1, (x1 - x0) / 2 * .92, r1, 0, 360)), ring(arc(cx, q + rr, (x1 - x0) / 2, rr, 0, 360)));
}
/** 数字の並び。太さは全部同じ */
export function bigNumber(num: string, x: number, y: number, w: number, h: number, fat = .36, gap = 14): Paths {
  const cs = [...num], us = cs.map((c) => (c === '1' ? .74 : 1)), Lw = w - gap * (cs.length - 1), sum = us.reduce((a, b) => a + b, 0), ws = us.map((u) => Lw * u / sum);
  const a = Math.min(fat * Math.min(...ws), /[235689]/.test(num) ? h * .235 : h * .34); let p = x;
  return cs.flatMap((c, i) => { const g = move(digit(c, ws[i], h, a), p, y); p += ws[i] + gap; return g; });
}
