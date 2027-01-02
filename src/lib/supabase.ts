import { createClient, type User } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
  ?? 'https://jsgidtwxhueqgtvshdku.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string
  ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpzZ2lkdHd4aHVlcWd0dnNoZGt1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk0NDc5MzIsImV4cCI6MjA5NTAyMzkzMn0.Psq-N3K7XrmJT655TOcZrPxSkdFo75UGiFYDxy0X5m0';

// アプリがバックグラウンドに回った際などにfetchが永遠に解決しないことがあるため、
// 一定時間で強制的にabortして呼び出し元のcatchに処理を戻す。
function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const callerSignal = init?.signal;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', () => controller.abort());
  }
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

// ログインの控えの置き場所。supabase-js の既定と同じ名前（上げた時に名前が変わると、下の関数が静かに効かなくなる）
const AUTH_KEY = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;

/** この端末に残っているログインの控え。消えるのは、ログアウト・削除と、サーバーが無効と答えた時だけ */
export function storedSession(): { user: User | null; expiresAt: number } | null {
  try {
    const s = JSON.parse(localStorage.getItem(AUTH_KEY) ?? 'null') as { refresh_token?: string; expires_at?: number; user?: User } | null;
    return s?.refresh_token ? { user: s.user?.id ? s.user : null, expiresAt: (s.expires_at ?? 0) * 1000 } : null;
  } catch { return null; }
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: fetchWithTimeout },
});
