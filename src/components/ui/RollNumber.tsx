import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../lib/fluid';

// 数字が短く回って止まる（2026-12-17 柴野「使いたくなる仕掛け」）。カレンダーの「これから7日」と、詳細の「あと◯日」で使う。
// 回るのは、その数字を初めて見せたときと、前に見せた数から変わったときだけ（戻ってきた・スクロールで出入りした、では回さない）。
// 前に見せた数はアプリを開いている間だけ覚える。桁数が変わる数は通らない（まわりの文字が横に動かないように）

const shown = new Map<string, number>();
const DURATION = 360;

export default function RollNumber({ value, rollKey, from }: {
  value: number;
  /** どの数字か（同じ数字を2回目から回さないための名前） */
  rollKey: string;
  /** 初めて見せるときの出発点。'up'＝下から数え上がる・'down'＝上から減ってくる（残り日数） */
  from: 'up' | 'down';
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    const prev = shown.get(rollKey);
    shown.set(rollKey, value);
    if (!el) return;
    // 回っている途中で数が変わると、片づけ（下）が前の数を書き戻した後にここへ来る。回さない時も今の数を書いておく
    el.textContent = String(value);
    if (prev === value || prefersReducedMotion()) return;
    // 同じ桁数の中だけを動く
    const digits = String(value).length;
    const lo = digits === 1 ? 0 : 10 ** (digits - 1);
    const hi = 10 ** digits - 1;
    const start = Math.max(lo, Math.min(hi, prev ?? (from === 'up' ? value - 12 : value + 9)));
    if (start === value) return;
    let raf = 0;
    let done = false;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / DURATION);
      // 終わりぎわをゆっくり（止まる所が見える）
      const eased = 1 - (1 - p) ** 3;
      el.textContent = String(Math.round(start + (value - start) * eased));
      if (p < 1) raf = requestAnimationFrame(tick); else done = true;
    };
    el.textContent = String(start);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.textContent = String(value);
      // 回り終える前に画面を離れたら、見せたことにしない（次に開いたときに回す）
      if (!done && shown.get(rollKey) === value) { if (prev === undefined) shown.delete(rollKey); else shown.set(rollKey, prev); }
    };
  }, [value, rollKey, from]);
  return <span ref={ref}>{value}</span>;
}
