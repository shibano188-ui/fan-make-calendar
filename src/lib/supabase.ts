import { createClient, type User } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
  ?? 'https://jsgidtwxhueqgtvshdku.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string
  ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpzZ2lkdHd4aHVlcWd0dnNoZGt1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk0NDc5MzIsImV4cCI6MjA5NTAyMzkzMn0.Psq-N3K7XrmJT655TOcZrPxSkdFo75UGiFYDxy0X5m0';

// アプリがバックグラウンドに回った際などにfetchが永遠に解決しないことがあるため、
// 一定時間で強制的にabortして呼び出し元のcatchに処理を戻す。
function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // ログインの控えがあるのに更新できていない間は、公開の鍵で読み書きしない。自分の表が「0件」で成功して返り、
  // 予定・♡・会員の控えが空で上書きされる（2027-01-02）。AbortError にするのは、ほかの名前だと postgrest-js が3回やり直すため
  if (urlOf(input).includes('/rest/v1/') && new Headers(init?.headers).get('Authorization') === `Bearer ${supabaseAnonKey}` && storedSession()) {
    return Promise.reject(new DOMException('Failed to fetch', 'AbortError'));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const callerSignal = init?.signal;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', () => controller.abort());
  }
  const call = fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
  return urlOf(input).includes('grant_type=refresh_token') ? watchRenewal(call.then(keepSession)) : call;
}

const urlOf = (input: RequestInfo | URL): string => (input instanceof Request ? input.url : String(input));

// supabase-js は、ログインの更新が 500・429・402 や JSON でない返事で断られても「無効」と見て、端末の控えを消す。
// 匿名の人は元に戻れないので、本当に無効という返事（JSON の 400・401・403）だけを通し、ほかは通信の失敗と同じに扱わせる（2027-01-02）
function keepSession(r: Response): Response {
  if (r.ok || ([400, 401, 403].includes(r.status) && /json/.test(r.headers.get('content-type') ?? ''))) return r;
  throw new TypeError('Failed to fetch');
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

// supabase-js が「期限切れ」と見て更新を始める残り時間（auth-js の EXPIRY_MARGIN_MS）と同じ
export const EXPIRY_MARGIN_MS = 90_000;

/** 送っている途中の、ログインの更新（届いたら true） */
let renewing: Promise<boolean> | null = null;
let renewFailed = false;
/** つながった後に始まる、最初の更新の結果（届いたら true） */
let afterOnline: { result: Promise<boolean>; settle: (ok: boolean) => void } | null = null;
function watchRenewal(call: Promise<Response>): Promise<Response> {
  const waiting = afterOnline;
  const mine = call.then(() => true, () => false).then((ok) => {
    renewFailed = !ok;
    waiting?.settle(ok);
    if (renewing === mine) renewing = null;
    return ok;
  });
  renewing = mine;
  return call;
}

// つながった直後の保存を、圏外の間の失敗で断らない。やり直しは最長13秒ほど先なので、その結果まで待つ。
// 失敗の印を消すだけだと、つながったと知らせが来ても届かない時に、保存が列に並んで何分も返らない
window.addEventListener('online', () => {
  if (afterOnline) return;
  let settle!: (ok: boolean) => void;
  const result = new Promise<boolean>((resolve) => { settle = resolve; });
  const mine = afterOnline = { result, settle };
  const timer = setTimeout(() => settle(false), 15000);
  void result.then(() => { clearTimeout(timer); if (afterOnline === mine) afterOnline = null; });
});

/** ログインを更新できていなければ投げる。保存の前に呼ぶ。
 *  supabase-js は更新を待つ通信を1つずつ流すので、期限切れのまま圏外だと、起動時の読みの後ろに並んだ保存が何分も返らず、
 *  失敗を知らせる前に閉じられて黙って消える（2027-01-02）。時間切れで見切らないのは、列に残った保存が後から届くため */
export async function ensureCanSave(): Promise<void> {
  const s = storedSession();
  if (!s || s.expiresAt - Date.now() >= EXPIRY_MARGIN_MS) return;
  if (navigator.onLine !== false && ((renewing ? await renewing : !renewFailed) || await afterOnline?.result)) return;
  throw new TypeError('Failed to fetch');
}

/** 上と同じ。失敗を null や false で返す保存で使う */
export const canSave = (): Promise<boolean> => ensureCanSave().then(() => true, () => false);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: fetchWithTimeout },
});
