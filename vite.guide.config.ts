import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// 体験ページ（fanhive.jp/guide.html）だけのビルド。アプリのビルド（vite.config.ts）のあとに、同じ dist へ足して出す。
//   guide.html       … 外枠（LP と同じ見た目。場面の進行・名前の入力・ダウンロード）
//   guide/app.html   … 外枠の iframe の中（スマホの枠の中に出す、本物のアプリの部品）
// 作ったファイルは dist/guide/ の下に出す。Service Worker の先読みからは vite.config.ts の globIgnores（guide/**）で外れている。
//
// ⚠️ アプリの部品をそのまま使うが、ログイン・Supabase・API にはつながない。
//    src/lib/supabase.ts を、何を聞かれても空を返すダミー（src/guide/stubs/supabase.ts）に差し替える。
//    アプリのビルドとは別の設定なので、アプリの動きは変わらない。

const norm = (p: string) => p.split('\\').join('/').toLowerCase()
const SUPABASE = norm(fileURLToPath(new URL('./src/lib/supabase.ts', import.meta.url)))
const SUPABASE_STUB = fileURLToPath(new URL('./src/guide/stubs/supabase.ts', import.meta.url))

// './supabase' と '../lib/supabase' のどちらで読まれても捕まえるよう、解決した先のファイルで判断する
function guideStubs(): Plugin {
  return {
    name: 'fanhive-guide-stubs',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/(^|\/)supabase$/.test(source)) return null
      const r = await this.resolve(source, importer, { ...options, skipSelf: true })
      return r && norm(r.id) === SUPABASE ? SUPABASE_STUB : null
    },
  }
}

export default defineConfig(({ command }) => ({
  define: {
    __BUILD_TIME__: JSON.stringify('guide'),
  },
  plugins: [guideStubs(), react()],
  // 開発（npm run dev:guide）ではアイコンなどを出すため public を使う。ビルドではアプリのビルドが既に dist へ写している
  publicDir: command === 'build' ? false : 'public',
  resolve: {
    alias: {
      // vite.config.ts と同じ（firebase 本体を抱えない）
      'firebase/messaging': fileURLToPath(new URL('./src/lib/firebaseMessagingWebStub.ts', import.meta.url)),
    },
  },
  server: { port: 5174 },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    assetsDir: 'guide/assets',
    rollupOptions: {
      input: {
        guide: fileURLToPath(new URL('./guide.html', import.meta.url)),
        app: fileURLToPath(new URL('./guide/app.html', import.meta.url)),
      },
    },
  },
}))
