import { useSyncExternalStore } from 'react';

// ホームのカードで左へ払って「スキップ」にした予定（2026-12-16 柴野）。
// スキップした予定はもうカードに出さない。まとめの「スキップした予定」から見返せて、♡ を押せばカレンダーに入る。
// 探すの「非表示」（dismissed.ts）とは別に持つ: スキップはカードから外すだけで、探す・カレンダー・詳細には出る。
// 端末にだけ覚える（アカウントに上げるには user_app_state に列が要る。今回は足していない）

const KEY = 'fan_passed_event_ids';
/** 増え続けないよう、新しいほうから残す数 */
const MAX = 2000;
const CHANGE = 'fan-passed';

function read(): string[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

let cache: Set<string> | null = null;
function current(): Set<string> {
  if (!cache) cache = new Set(read());
  return cache;
}

function write(list: string[]): void {
  const kept = list.slice(-MAX);
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* noop */ }
  cache = new Set(kept);
  window.dispatchEvent(new Event(CHANGE));
}

export function passEvent(id: string): void {
  write([...[...current()].filter((x) => x !== id), id]);
}

export function restorePassed(id: string): void {
  if (!current().has(id)) return;
  write([...current()].filter((x) => x !== id));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener(CHANGE, cb);
  return () => window.removeEventListener(CHANGE, cb);
}

/** スキップした予定の id（並びはスキップした順） */
export function usePassed(): Set<string> {
  return useSyncExternalStore(subscribe, current, current);
}
