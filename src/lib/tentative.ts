import { useSyncExternalStore } from 'react';
import { appStateUser, pushAppStateDone } from './appState';

// 日付未定の予定を「だいたいこの日」と自分で仮に置いた日（2026-11-07 柴野）。
// ボードで、日付未定の欄から好きな日へ長押しで運んで置く。日付が決まった予定は、仮置きを無視して本当の日に出る。
// 当落・支払い・お届けの日（ownDates.ts）も、鍵を変えてここに入れる。
// 端末に覚え、ログイン中はアカウントにも上げる（user_app_state.tentative_dates・sql/2026-11-07-dismissed-events.sql）

const KEY = 'fan_tentative_dates';
const UNSENT = 'fan_tentative_unsent';
const CHANGE = 'fan-tentative';
type Map = Record<string, string>;

function read(): Map {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
let cache: Map | null = null;
const current = () => (cache ??= read());
/** 描画の外から読むとき（通知） */
export const readTentative = current;

// 送れなかった分。起動の同期はサーバーの値で手元を上書きするので、電波の無い所で入れた日が次の起動で消えないように覚えておく
type Changes = Record<string, string | null>;
type Unsent = { user: string; ops: Changes };
function readUnsent(): Unsent | null {
  try { const v = JSON.parse(localStorage.getItem(UNSENT) ?? 'null'); return v && typeof v.user === 'string' && v.ops && typeof v.ops === 'object' ? v : null; } catch { return null; }
}
function saveUnsent(v: Unsent | null): void {
  try { if (v && Object.keys(v.ops).length) localStorage.setItem(UNSENT, JSON.stringify(v)); else localStorage.removeItem(UNSENT); } catch { /* noop */ }
}

/** まとめて入れる（null は消す） */
export function changeTentative(changes: Changes): void {
  const m = { ...current() };
  for (const [k, day] of Object.entries(changes)) { if (day) m[k] = day; else delete m[k]; }
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* noop */ }
  cache = m;
  const user = appStateUser();
  if (user) {
    const old = readUnsent();
    const sent = { ...(old?.user === user ? old.ops : {}), ...changes };
    saveUnsent({ user, ops: sent });
    void pushAppStateDone('tentative_dates', m).then((ok) => {
      const now = readUnsent();
      if (!ok || now?.user !== user) return;
      // 送っている間に入れ直した分は残す
      saveUnsent({ user, ops: Object.fromEntries(Object.entries(now.ops).filter(([k, v]) => !(k in sent) || sent[k] !== v)) });
    });
  }
  window.dispatchEvent(new Event(CHANGE));
}

/** 仮に置く（day=null で取り消す） */
export function setTentative(id: string, day: string | null): void {
  changeTentative({ [id]: day });
}

window.addEventListener('fan-app-state-synced', () => {
  cache = null;
  const u = readUnsent();
  if (!u) return;
  if (u.user === appStateUser()) changeTentative(u.ops); else saveUnsent(null);
});

function subscribe(cb: () => void): () => void {
  const reload = () => { cache = null; cb(); };
  window.addEventListener(CHANGE, cb);
  window.addEventListener('fan-app-state-synced', reload);
  return () => { window.removeEventListener(CHANGE, cb); window.removeEventListener('fan-app-state-synced', reload); };
}

/** 予定 id → 仮に置いた日（YYYY-MM-DD） */
export function useTentative(): Map {
  return useSyncExternalStore(subscribe, current, current);
}
