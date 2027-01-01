import { useSyncExternalStore } from 'react';

// 買い切りの見せ方を見比べるための、お試しの値（2027-01-02）。本物のお金は動かない。
// ビルドの時に VITE_LAB=1 を渡したプレビューだけで効く。印が無いビルドには、字も部品も入らない（本番・main には渡さない）

export const LAB = import.meta.env.VITE_LAB === '1';

export const AD_PRICES = [480, 800, 980] as const;
export const INK_PRICES = [160, 300] as const;
export type OnetimeItem = 'noAds' | 'inks';
/** k=売る物（なし・広告だけ・広告＋ほかの色）、ad・ink=値段、own=買った事になっている物 */
export type Lab = { k: 'none' | 'ads' | 'both'; ad: number; ink: number; own: OnetimeItem[] };

const KEY = 'fan_lab_v1';
// 窓で切り替えるまでは、本番と同じ見た目
const INIT: Lab = { k: 'none', ad: 800, ink: 300, own: [] };
const load = (): Lab => {
  if (!LAB) return INIT;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Lab>;
    return {
      k: v.k === 'ads' || v.k === 'both' ? v.k : 'none',
      ad: AD_PRICES.find((p) => p === v.ad) ?? INIT.ad,
      ink: INK_PRICES.find((p) => p === v.ink) ?? INIT.ink,
      own: (['noAds', 'inks'] as const).filter((x) => Array.isArray(v.own) && v.own.includes(x)),
    };
  } catch { return INIT; }
};

let lab = load();
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

export function setLab(patch: Partial<Lab>): void {
  if (!LAB) return;
  lab = { ...lab, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(lab)); } catch { /* この起動の間だけ */ }
  listeners.forEach((l) => l());
}
export const getLab = (): Lab => lab;
export function useLab(): Lab { return useSyncExternalStore(subscribe, getLab, getLab); }
