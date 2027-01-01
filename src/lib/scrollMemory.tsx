import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

// 戻ったときに、さっき見ていた位置へ戻す（2026-12-03 柴野「フリックで戻るとさっき見てたところじゃなくて全部戻る」）。
//
// 画面のスクロールは window。履歴の1件ごと（location.key）にスクロールの量を覚え、戻る（POP）で開いたときだけ戻す。
// 新しく開いた（PUSH・タブの移動）ときは上から。
// 探す・カレンダーは自分で戻している（押した予定の高さに合わせる・ボードの位置）ので、ここでは触らない。
// 中身はあとから読み込まれて伸びるので、届くまで少しの間やり直す。指で触ったらやめる。

const KEY = 'fan_scroll_memory';
const MAX = 60;
const OWN_RESTORE = ['/explore', '/saved'];

type Store = Record<string, number>;
const load = (): Store => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Store; } catch { return {}; } };
let store: Store = load();
const save = () => {
  const keys = Object.keys(store);
  if (keys.length > MAX) for (const k of keys.slice(0, keys.length - MAX)) delete store[k];
  try { sessionStorage.setItem(KEY, JSON.stringify(store)); } catch { /* この起動の間だけ覚える */ }
};

/** App.tsx に1つだけ置く */
export function ScrollMemory() {
  const location = useLocation();
  const navType = useNavigationType();
  // 起動したときの履歴は key が 'default' で、開き直すたびに同じになるので、パスも合わせて見分ける
  const entry = `${location.key}:${location.pathname}`;
  const keyRef = useRef(entry);

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    // 位置はその場で覚え、書き出しだけ間引く（押してすぐ移ったときも、最後の位置が残るように）
    let t = 0;
    const on = () => {
      store[keyRef.current] = window.scrollY;
      if (!t) t = window.setTimeout(() => { t = 0; save(); }, 300);
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => { window.removeEventListener('scroll', on); clearTimeout(t); };
  }, []);

  // 画面が切り替わった時点で（次のスクロールの知らせより前に）今の履歴に切り替える。
  // 前の画面の高さが縮んで出るスクロールを、前の履歴の位置として覚えないように
  useLayoutEffect(() => {
    const moved = !keyRef.current.endsWith(`:${location.pathname}`);
    keyRef.current = entry;
    if (OWN_RESTORE.includes(location.pathname)) return;
    // 新しく開いた画面は上から（前の画面の位置を引き継がない）。同じ画面の中の書きかえ（REPLACE）はそのまま
    if (navType === 'PUSH' || (navType === 'REPLACE' && moved)) { window.scrollTo(0, 0); return; }
    if (navType !== 'POP') return;
    const y = store[entry];
    // 上で見ていた画面は上へ（前の画面を下まで送っていると、その位置のまま出ていた）
    if (!y) { window.scrollTo(0, 0); return; }
    let stop = false;
    const quit = () => { stop = true; };
    window.addEventListener('touchstart', quit, { passive: true, once: true });
    window.addEventListener('wheel', quit, { passive: true, once: true });
    const start = performance.now();
    const step = () => {
      if (stop) return;
      window.scrollTo(0, y);
      const off = Math.abs(window.scrollY - y);
      const ms = performance.now() - start;
      // 届いても画像の読み込みで動くので、少しの間は合わせ続ける
      if ((off > 2 || ms < 600) && ms < 3000) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => {
      stop = true;
      window.removeEventListener('touchstart', quit);
      window.removeEventListener('wheel', quit);
    };
  }, [entry]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** 戻って開いたか。画面ごとの「開いたら一番上へ」をしないために使う */
export function useIsBack(): boolean {
  return useNavigationType() === 'POP';
}

/** 画面の中の値（タブ・横スクロールなど）を履歴の1件ごとに覚える。戻ったときだけ前の値を返す */
export function backValue<T>(name: string, locationKey: string, isBack: boolean): T | undefined {
  if (!isBack) return undefined;
  try { const v = sessionStorage.getItem(`fan_back:${name}:${locationKey}`); return v == null ? undefined : JSON.parse(v) as T; } catch { return undefined; }
}
export function rememberBackValue(name: string, locationKey: string, value: unknown): void {
  try { sessionStorage.setItem(`fan_back:${name}:${locationKey}`, JSON.stringify(value)); } catch { /* noop */ }
}
