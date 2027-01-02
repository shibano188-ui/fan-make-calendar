import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// LINE Seed JP は字の範囲ごとに分かれた woff2 だけを使う（同じ中身の woff は出さない。入れると iOS の容量が倍になる）
const dropWoff = {
  name: 'fanhive-line-seed-woff2-only',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!id.includes('@fontsource/line-seed-jp') || !id.includes('.css')) return;
    // 〆 は、この書体だと崩し字になって小さいと読めない。この字だけ端末の書体で出す
    return code.replace('U+3006,', '').replace(/,\s*url\([^)]*\.woff\)\s*format\((['"])woff\1\)/g, '');
  },
};

export default defineConfig({
  // 書体（woff/woff2）は CSS に base64 で埋め込まない。埋め込むと描画を止める CSS が 60KiB ほど重くなる（12/19 軽量化）
  build: { assetsInlineLimit: (file: string) => (/\.woff2?$/.test(file) ? false : undefined) },
  define: {
    // どのビルドが動いているか端末で判別するための刻印（マイページ最下部に表示）
    __BUILD_TIME__: JSON.stringify(
      new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false }),
    ),
  },
  plugins: [
    dropWoff,
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'FanHive',
        short_name: 'FanHive',
        description: 'ファン同士で作る共有カレンダー',
        theme_color: '#0e0e10',
        background_color: '#0e0e10',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        share_target: {
          action: '/post',
          method: 'GET',
          params: { title: 'title', text: 'text', url: 'url' },
        },
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        // /api/ 配下は SPA ではない（指標ダッシュボード等）。除外しないと
        // Service Worker が index.html を返してしまい、PWAを一度開いた端末では開けない。
        // 規約類の .html も同じ（/about.html → /tokushoho.html の転送もサーバーに届かなくなる）。
        // 判定は「パス＋クエリ」に当たるので、/get.html?src=share のようにクエリが付いても外れるようにする
        // （$ だけだと共有ページの「アプリで開く」→ /get.html?… が SPA の 404 になっていた・2026-10-10）
        navigateFallbackDenylist: [/^\/api\//, /\.html($|\?)/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // 古い形式の woff は先読みしない（今の端末は woff2 を読む）
        globPatterns: ['**/*.{js,css,html,svg,ico,woff2}'],
        // LP（lp.html と public/lp/ の画像・フォント）と体験ゲーム（guide.html と public/guide/ のフォント）は
        // アプリの利用者に先読みさせる必要が無いので外す（入れると更新が1回遅れて見える）
        globIgnores: ['lp.html', 'lp/**', 'guide.html', 'guide/**',
          // 規約などのページはネットから読む作り（navigateFallbackDenylist）なので、先読みは要らない
          'privacy.html', 'terms.html', 'get.html', 'tokushoho.html', 'press.html',
          // 画面の書体は全部で約11MB。先読みせず、使った範囲だけ下の runtimeCaching で残す
          'assets/line-seed-jp-*',
          // 推しカード・日めくりの絵を作る部品と書体（合わせて約1MB）。使う人だけが読み、下の runtimeCaching で残す
          'assets/cardEngine-*', 'assets/card-*.woff2'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(cardEngine-.*\.js|card-.*\.woff2)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'card', expiration: { maxEntries: 12, maxAgeSeconds: 90 * 86400 } },
          },
          {
            urlPattern: /\/assets\/line-seed-jp-.*\.woff2$/,
            handler: 'CacheFirst',
            options: { cacheName: 'fonts', expiration: { maxEntries: 400, maxAgeSeconds: 365 * 86400 } },
          },
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      // @capacitor-firebase/messaging のWeb実装が読む firebase/messaging を空実装に差し替える。
      // このプラグインは iOSネイティブ専用（Androidは @capacitor/push-notifications のまま）なので、
      // Web用に firebase パッケージ本体を抱える必要がない。詳細は firebaseMessagingWebStub.ts
      'firebase/messaging': fileURLToPath(new URL('./src/lib/firebaseMessagingWebStub.ts', import.meta.url)),
    },
  },
})
