import { Capacitor } from '@capacitor/core';

// ストアに新しい版が出たときの「アップデートしてください」と、アップデートした人への新機能の紹介（2026-12-20 柴野）。
// ストアに出ている版は public/app-version.json に書く。**ストアで公開されてから**書き換える（先に書くと、まだ無い版へ誘ってしまう）。
// iOS は画面をアプリに同梱しているので、fanhive.jp の JSON を読みに行く（vercel.json で別の所からも読めるようにしてある）

export type Platform = 'ios' | 'android';
export const platform = (): Platform | null => {
  const p = Capacitor.getPlatform();
  return p === 'ios' || p === 'android' ? p : null;
};

/** このアプリの版（iOS は 1.31、Android は 1.3.0 の形）。ブラウザ・古いアプリで読めなければ null */
export async function appVersion(): Promise<string | null> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('App')) return null;
  try { const { App } = await import('@capacitor/app'); return (await App.getInfo()).version || null; } catch { return null; }
}

/** ストアに出ている版。読めなければ null（そのときは何も出さない） */
export async function storeVersion(p: Platform): Promise<string | null> {
  const base = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
  try {
    const r = await fetch(`${base}/app-version.json`, { cache: 'no-store' });
    if (!r.ok) return null;
    const v = (await r.json())?.[p];
    return typeof v === 'string' ? v : null;
  } catch { return null; }
}

/** a が b より新しいか（1.31 > 1.30、1.3.1 > 1.3.0。足りない桁は 0） */
export function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

export const storeUrl = (p: Platform): string =>
  p === 'ios' ? 'https://apps.apple.com/jp/app/id6801161205' : 'https://play.google.com/store/apps/details?id=jp.llp.fanhive';
