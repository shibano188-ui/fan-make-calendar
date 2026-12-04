# ハマりどころ

過去に実際に踏んだものだけを書く。増えたら足す。

## 配信の仕組み

- **Android はリモート、iOS は同梱**（`capacitor.config.ts`）。「Web を直したから全員に届いた」は Android だけの話
- `npx cap sync` はプラットフォームを省かない。`npm run sync:ios` / `npm run sync:android` を使う
  （省くと Android が「本番の Web を開かないアプリ」になり、更新が届かなくなる）
- Capacitor のプラグインを足したときだけ Android も作り直しが要る。古いアプリで呼ばれても落ちないよう
  `Capacitor.isPluginAvailable('X')` で確かめてから使う

## Vercel

- 無料プランは**関数12個まで**（今12個）。`api/_xxx.ts` のように `_` で始めれば数えられない
- 定期実行（Cron）も2本まで（`refresh-offers` と `metrics`）で空きがない。毎日動かしたいものは `api/metrics.ts` の Cron に相乗りする
- コミットの作者メールが GitHub アカウントに紐づいていないと、デプロイが「Blocked」になる。
  `git config user.email` を GitHub に登録したメール（または `<id>+<user>@users.noreply.github.com`）にする

## Supabase

- REST（`supabase.from(...)`）は**1回に最大1000行**しか返さない。全件が要るときは `.range()` でページ送りする
- `revoke ... from public` は service_role の権限も落とす。権限を絞るときはロールを名指しする
- SQL Editor は `$$` が2組ある SQL を壊すことがある。関数の本体は `$fn$` のように名前付きの区切りにする
- 表の列を増やしたら、**古い iOS アプリがその列を知らなくても動くか**を考える（必須にしない・既定値を持たせる）

## 画面（iOS Safari / WebView）

- 下から出るパネルの中をスクロールさせるときは `flex: 1` に頼らない。
  `position: absolute; top: Xpx; bottom: 0; overflow-y: scroll;` で高さを決める
- `lucide-react` の `Map` アイコンは JS の `Map` を上書きする。`import { Map as MapIcon }` と別名にする

## 体験ページ（/guide.html・2026-12-04）

- **fanhive.jp の中のページは、アプリの Web 版と localStorage・sessionStorage を共有する**。アプリの部品を別のページで動かすと、
  Web 版を使っている人の印を書き換えてしまう。体験ページは iframe の中をメモリだけのものに置き換えている（`src/guide/memoryStorage.ts`）。
  置き換えは**ほかの import より先に**読まないと効かない（部品が読み込み時に localStorage を読むため）
- アプリの部品は奥のほうで Supabase を呼ぶ（例: `ItemCard` → `ReactionButton` → `stampStore` がスタンプの数を取りに行く）。
  props だけ渡せば通信しない、とは限らない。体験ページはビルドで `src/lib/supabase.ts` ごとダミーに差し替えて止めている
- `AuthProvider` を包むと匿名ログインが走る。体験ページでは使わない（`useAuth()` はプロバイダーが無くても `{ user: null }` で動く）
- 体験ページは `npm run dev:guide` で見る。`npm run dev` で /guide.html を開くと、ダミーに差し替わらず本物の Supabase につながる

## 共有ページからアプリを開く（2026-10-11）

- Service Worker の `navigateFallbackDenylist` は**パス＋クエリ**に当たる。`/\.html$/` だと `/get.html?src=…` が外れず SPA の 404 になる（`/\.html($|\?)/` にしてある）
- 同じドメイン（fanhive.jp）の中のリンクや X のアプリ内ブラウザでは App Links / Universal Links が働かない。行き先は `GetAppSheet.tsx` の `openAppHref`
  - iOS … 別ドメイン `open.fanhive.jp` の Universal Link（1.17〜）。入っていなければ vercel.json で get.html → App Store
  - Android … Chrome などは `intent://`。X などの WebView（UA に `; wv)`）は intent:// を開けないので get.html → Play
- `open.fanhive.jp` の `/.well-known/` は転送しない（AASA をそのまま返す）。`www` はドメイン設定で apex へ 308 転送なので使えない

## 公式ストアを巡回に足す前に利用規約を読む

- Colorful Palette Store（プロセカ公式）は、利用規約でクローリング・スクレイピングを禁止している。`robots.txt` は止めていないが、読み取りは作らない（2026-11-01）
- 足す前に `robots.txt` と利用規約の両方を確かめる。ブラスタの公式ストア（Shopify）はどちらにも禁止が無かったので巡回している
- サーバーから読めるかは手元と別に確かめる。2026-11-01 の東京のサーバーからの結果: eeo Store・AMNIBUS・COSPA・Aniplex+・ムービックは 200、ホビーサーチとアニメイトは 403
- AMNIBUS は `/products/list?pageno=N` に `Accept: application/json` を付けると、作品名と締切の入った JSON が返る。`page=` は効かない。HTML の検索結果は商品名だけなので使わない
- アニメイト通販はボットからは 403。代わりに海外版の animate.shop（Shopify）の `/products.json` で新着の JAN コードと発売時期を取り、JAN で楽天・Yahoo! を引いて日本語名とリンクにしている（2026-11-22）。利用規約に巡回の禁止は無いが、文章・画像の転載は禁止（第4条）なので、名前・画像は日本の店から取る。海外版の予約締切は日本と違うので使わない。日本に送らない店なのでリンクにもしない
