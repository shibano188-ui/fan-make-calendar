// 体験ページの計測と、推しの名前の送信。外枠（outer.ts）からだけ呼ぶ。
//
// 体験ページで外へ送るのはこの2つだけ（ほかはログイン・Supabase・API につながない）。
//   lp_track          … LP と同じ表（lp_daily）。sql/2026-09-30-lp-daily.sql・sql/2026-12-04-guide-steps.sql
//   guide_oshi_submit … 推しの名前。名前・日時・src だけ（sql/2026-12-04-guide-oshi-names.sql）
// 送り方は LP（public/lp.html の sendEvent）と同じ:
//   ・fanhive.jp と www.fanhive.jp は本番、それ以外（Vercel のプレビュー・localhost）は開発用（fanhive-dev）
//   ・自動操作のブラウザ（navigator.webdriver）は送らない
//   ・src は LP と同じ sessionStorage の印（fanhive.src）を使う。LP から来た人は LP の経路のまま数える
//   ・送れなくても画面は止めない

// key は公開前提の値（CLAUDE.md）。本番は publishable key（JWT ではない）なので apikey だけ。開発用は anon key（JWT）なので両方付ける
const SUPABASE = ['fanhive.jp', 'www.fanhive.jp'].includes(location.hostname)
  ? { url: 'https://jsgidtwxhueqgtvshdku.supabase.co', key: 'sb_publishable_LrqixF2NR51n00kWn6cxZg_vE3T_uhl', bearer: false }
  : {
      url: 'https://srlxgpodxdvfunyqejav.supabase.co',
      key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNybHhncG9keGR2ZnVueXFlamF2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3MzE0OTgsImV4cCI6MjEwNTMwNzQ5OH0.qr0cJpDbH_No1KYatybEaPkJgSCf6H4dIVbWU4ZIJMc',
      bearer: true,
    };

const SRC_KEY = 'fanhive.src';
// 送った印（同じタブの中で1回だけのもの）。LP の page_view の印（fanhive.pv_sent）とは別の名前にする。
// 同じだと、LP から来た人の体験ページの閲覧が数えられない
const SENT_PREFIX = 'fanhive.guide_sent.';

/** 体験ページの場面（ダッシュボードの GUIDE_STEPS と同じ並び） */
export type GuideStep =
  | 's1_next' | 's1_skip' | 's2_follow' | 's3_open' | 's3_new' | 's3_swipe' | 's4_open' | 's4_tap' | 's6_end';

export type Store = 'app_store' | 'google_play';

function resolveSrc(): string {
  try {
    const q = new URLSearchParams(location.search).get('src');
    if (q) sessionStorage.setItem(SRC_KEY, q);
    return sessionStorage.getItem(SRC_KEY) || 'direct';
  } catch {
    return 'direct';
  }
}

/** 同じタブの中で1回目なら true（印を付ける）。印を残せない端末では毎回 true */
function firstTime(key: string): boolean {
  try {
    if (sessionStorage.getItem(SENT_PREFIX + key)) return false;
    sessionStorage.setItem(SENT_PREFIX + key, '1');
  } catch { /* 印を残せなくても送る */ }
  return true;
}

function rpc(fn: string, body: Record<string, unknown>): void {
  if (navigator.webdriver) return;
  try {
    // keepalive: ストアへ移る直前に呼んでも送り切る
    fetch(`${SUPABASE.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE.key,
        ...(SUPABASE.bearer ? { Authorization: `Bearer ${SUPABASE.key}` } : {}),
      },
      body: JSON.stringify(body),
    }).then((res) => {
      if (!res.ok) console.warn('[FanHive guide] 送れなかった', fn, res.status);
    }).catch((e) => console.warn('[FanHive guide] 送れなかった', fn, e));
  } catch (e) {
    console.warn('[FanHive guide] 送れなかった', fn, e);
  }
}

function lpTrack(metric: 'page_views' | 'download_clicks' | 'guide_steps', placement: string, store = ''): void {
  rpc('lp_track', { p_metric: metric, p_src: resolveSrc(), p_placement: placement, p_store: store || null });
}

/** 体験ページを開いた（同じタブの中で1回） */
export function trackPageView(): void {
  if (firstTime('page_view')) lpTrack('page_views', 'guide');
}

/** その場面まで進んだ（場面ごとに、同じタブの中で1回） */
export function trackStep(step: GuideStep): void {
  if (firstTime(step)) lpTrack('guide_steps', step);
}

/** ストアのボタン（押されるたびに数える。LP と同じ）。placement は下の帯＝guide、おわりの画面＝guide_end */
export function trackDownload(store: Store, placement: 'guide' | 'guide_end'): void {
  lpTrack('download_clicks', placement, store);
}

/**
 * 場面1で入れた推しの名前を送る。前後の空白を除いて空なら送らない。20字まで（DB でも切る）。
 * 1回の体験で1回だけ（同じタブで「もう一度体験する」をしても送らない）
 */
export function submitOshi(name: string): void {
  const v = name.trim().slice(0, 20);
  if (!v || !firstTime('oshi')) return;
  rpc('guide_oshi_submit', { p_name: v, p_src: resolveSrc() });
}

// ストアのページ（LP と同じ）
export const STORE_URLS: Record<Store, string> = {
  app_store: 'https://apps.apple.com/jp/app/id6801161205',
  google_play: 'https://play.google.com/store/apps/details?id=jp.llp.fanhive',
};

/**
 * ストアへ移る。LP の storeClick と同じ移り方:
 * X などのアプリ内ブラウザでは、新しいタブ（window.open）だとブラウザの中でストアの Web が開くだけになるので、スマホは同じタブで移る。
 * Android のアプリ内ブラウザ（WebView）は https の Play も Web のまま開くので、見えない iframe で market:// を先に試し、
 * 1.5秒たっても画面が残っていれば Web の Play へ
 */
export function openStore(store: Store): void {
  const url = STORE_URLS[store];
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (store === 'google_play' && /; wv\)|TwitterAndroid/.test(ua)) {
    const f = document.createElement('iframe');
    f.style.display = 'none';
    f.src = url.replace('https://play.google.com/store/apps/', 'market://');
    document.documentElement.appendChild(f);
    setTimeout(() => { if (!document.hidden) location.href = url; }, 1500);
  } else if (isIOS || /Android/.test(ua)) {
    location.href = url;
  } else {
    window.open(url, '_blank', 'noopener');
  }
}
