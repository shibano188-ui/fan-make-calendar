// 体験ページの外枠（試作）。iframe の読み込み・ストアのボタン・?debug=1 の確認表示。

const debug = new URLSearchParams(location.search).has('debug');
const frame = document.getElementById('g-app') as HTMLIFrameElement;

// 本物の localStorage に、iframe の中で書いた値が出てこないかを見る（置き換えが効いているか）
try { localStorage.removeItem('guide_probe'); } catch { /* noop */ }

// 最初の画面を描き終えてから iframe を読み込む（外枠を先に出す）
const loadApp = () => { frame.src = `/guide/app.html${debug ? '?debug=1' : ''}`; };
if (document.readyState === 'complete') loadApp(); else addEventListener('load', loadApp);

// ストアのボタン（LP の storeClick と同じ移り方。試作なので計測はまだ送らない）
const STORE_URLS: Record<string, string> = {
  app_store: 'https://apps.apple.com/jp/app/id6801161205',
  google_play: 'https://play.google.com/store/apps/details?id=jp.llp.fanhive',
};
document.querySelectorAll<HTMLAnchorElement>('[data-store]').forEach((a) => {
  a.addEventListener('click', (e) => {
    const store = a.dataset.store!;
    const url = STORE_URLS[store];
    e.preventDefault();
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
  });
});

if (debug) {
  const out = document.getElementById('g-debug')!;
  out.hidden = false;
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'guide-debug') return;
    let leaked: string | null = null;
    try { leaked = localStorage.getItem('guide_probe'); } catch (err) { leaked = `error: ${err}`; }
    out.textContent = JSON.stringify({
      ua: navigator.userAgent,
      viewport: `${innerWidth}x${innerHeight}`,
      // null なら iframe の中の書き込みは本物の localStorage に届いていない（＝置き換えが効いている）
      probeInRealStorage: leaked,
      iframe: e.data.report,
    }, null, 1);
  });
}
