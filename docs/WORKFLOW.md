# 作業の流れ

4人とも本番に出せる。そのぶん「main に入れる前にプレビューで確かめる」を守る。

## 1. やることを決める — GitHub Issues

- やりたいこと・直したいことは Issue にする
- 自分が手を付けるときは **Assignees に自分を入れる**（＝「触るな」の合図。同じところを二人で直すのを防ぐ）
- 小さく切る。1つの Issue は1〜2日で終わる大きさ

## 2. 直す — ブランチ

```sh
git switch main && git pull
git switch -c fix/投稿画面の文言    # feat/… fix/… chore/… docs/…
# 直す
npm run build                       # 通ることを確かめる
git add -A && git commit -m "fix(post): 投稿画面の文言を直す"
git push -u origin HEAD
```

コミットメッセージは `種類(場所): 何をしたか` を日本語で（`git log` を見ると例がたくさんある）。

## 3. 確かめる — プレビュー

push すると数分で Vercel がプレビューを作る。
`https://fan-make-calendar-git-<ブランチ名>-shibano-s-projects.vercel.app`（PR を作ると URL が自動で付く。ブランチ名が長いと URL が短縮されるので、PR の URL を使うのが確実）。
**スマホで触って確かめる。** プレビューは開発用の DB につながっているので、投稿・いいねを試してよい。

## 4. 本番に出す — main に入れる

**基本は自分でマージしてよい。** `npm run build` が通り、プレビューをスマホで触って確かめたら、誰かの承認を待たずに入れる。
新しい機能・画面の作り直しも、ここに当てはまる。

**次のどれかに当たるときだけ**、PR にして誰か1人に見てもらってからマージする。

- 本番の DB の**データや構造を消す・書き換える**（表や列を消す、既存の行をまとめて更新する、RLS を緩める）。
  表や列を足すだけなら当たらない（ただし「DB を変えるとき」の手順は守る）
- `api/` の**引数を消す・意味を変える**（古い iOS から呼ばれて壊れる。足すのは当たらない）
- **お金・ログイン・アカウント削除・通知の配信**に触る（課金・RevenueCat・会員状態、Supabase の認証、`api/delete-account.ts`、プッシュの送り先）
- **環境変数・外部サービスの設定**が要る（下の `needs:env`）

迷ったら自分でマージしてよい。壊しても下の「壊したら」で数分で戻せる。
- マージした時点で本番に出て、Android にもすぐ届く。**出したら本番（`https://fanhive.jp`）をスマホで開いて確かめる**
- iOS には次のアプリ更新（審査）で届く。アプリのビルドと提出は柴野

### DB を変えるとき
1. `sql/YYYY-MM-DD-内容.sql` を書く
2. 開発用（`fanhive-dev`）の SQL Editor で流して、プレビューで動きを確かめる
3. 本番の SQL Editor で流す → **コミットか PR に「本番に流した」と書く**
4. コードをマージする（列を足すなら、SQL が先・コードが後）

### 環境変数が要るとき
Vercel は柴野しか触れない。PR に `needs:env` を付けて頼む。

## 壊したら

```sh
git switch main && git pull
git revert <壊したコミット>   # マージを戻すときは: git revert -m 1 <マージコミット>
git push
```
数分で本番が元に戻る。慌てず、チャットで一言知らせる。

## LP（ランディングページ）

LP は `public/lp.html`（`https://fanhive.jp/lp.html`）。アプリと同じリポジトリ・同じデプロイで出ている。

- **デザインツールの書き出し（バンドル形式）**。画面の文字・計測・アニメは、末尾の `<script type="__bundler/template">` の JSON 文字列の中にある
- 画像・フォントは `public/lp/`（Service Worker の先読みから外してある）
- 書き出し直したら `node scripts/lp-og-tags.mjs` → `npm run build` の順に流してからコミットする。
  文字だけ直したときも `lp-og-tags.mjs` は流す（`<head>` の `lp-og-tags` の間＝X のカードはここを見る。手で直さない）
  書き出しにフォントが埋め込まれていたら（lp.html が数MBになる）、先に `python scripts/lp-fonts.py` で外す
- **フォントは Zen Maru Gothic の 500 と 900 を、LP で使っている字だけにして自分で配る**（`public/lp/fonts/zen-maru-gothic-*.woff2`）。
  **文言を変えたら `python scripts/lp-fonts-zen.py <元のフォントのフォルダ>` を流し**、表示された `?v=` をテンプレートの `@font-face` に書く
  （流さないと、新しく使った字だけ端末の書体で出る）。Google Fonts には取りに行かない（測ったら約665KB・49本で重かった）。
  `noto-sans-jp-*.woff2` は `press.html` が使っている
- **動き**: 最初の画面は CSS のアニメ（ずっと続くものは、最初の画面が見えていないとき・タブが裏のときは止める）。
  「困りごと」「共有するだけ」はスクロールに合わせて動く。JS は進み具合を場面の `--p` に入れるだけで、動きは CSS で transform と opacity だけを計算する。
  1つの要素に transform の動きを2つ付けない（Chrome が合成で動かせず、毎フレーム計算し直す）。「動きを減らす」設定では止まった形を出す
- **色は `--bg` #ECECEC・`--honey` #EF8F00・`--ink` #5A1F3D の3つだけ**。グラデーション・白・半透明・影は使わない。
  文字は `--ink`、はちみつ色の上の文字は太字12px以上。最初の画面の動きの元は `docs/design/lp-hero-flower.html`
- 見た目の確認は `node scripts/lp-shots/page.mjs --out=<フォルダ>`（390px と 1280px で画面1枚ずつ撮る。`--reduce` で「動きを減らす」設定）
- **計測を壊さない**: `sendEvent`・`track`・`storeClick`・`trackPageViewOnce`・`applyMeta` は残す。ストアのボタンは必ず `storeClick(store, placement)` を通す。
  placement（`hero`/`mid`/`footer`）の意味は変えない。ボタンを足すなら新しい placement にして、ダッシュボードの `LP_PLACE`（`api/_dashboard-html.ts`）にも足す。
  `/lp.html` の名前は変えない（配った `?src=` 付きのリンクが切れる）。仕組みは `sql/2026-09-30-lp-daily.sql`
- 料金欄の「プレミアムでできること」の7枚は、アプリの `src/components/premium/PremiumSlides.tsx` の `base` の写し（並び・一言・補足・絵。色は LP の3色に置き換え、薄かった所は細い墨の線）。アプリの7枚を変えたら LP も直す
- 料金・通知の説明は `src/lib/premium.ts` の実装に合わせる。料金欄の表は、アプリの `src/pages/Premium.tsx` の「無料と比べる」と同じ8行・同じ言い回しにしてある（アプリを変えたら LP も）

## 体験ページ（/guide.html）

アプリを入れていない人（SNS から来る人）が、ブラウザで「入れると推し活がどう楽になるか」を1〜2分で体験するページ。
URL は `https://fanhive.jp/guide.html`（LP のフッターからリンクしている。名前は変えない）。前の「使い方ガイド」（`public/guide.html`）を置き換えた。

- **2つに分かれている**: 外枠の `guide.html`（LP と同じ3色・場面の進行・名前の入力・ダウンロード）と、
  その中の iframe の `guide/app.html`（スマホの枠の中。**本物のアプリの部品**に見本のデータを渡して描く）。
  iframe にしているのは、アプリの部品の `position: fixed` と `createPortal(…, document.body)`（シート・トースト・ストーリー）を
  スマホの枠の中に収めるため。普通の div の枠だとページ全体を覆ってしまう
- **ビルドは別の設定**（`vite.guide.config.ts`）。`npm run build` の最後に足してある。作ったファイルは `dist/guide/` の下に出る
  （Service Worker の先読みからは `globIgnores` の `guide/**` で外れている）
- **ログイン・Supabase・API にはつながない**。体験ページのビルドでだけ `src/lib/supabase.ts` を
  何も通信しないダミー（`src/guide/stubs/supabase.ts`）に差し替える。アプリのビルドには影響しない。
  例外は計測（`lp_track`）と推しの名前（`guide_oshi_submit`）だけで、どちらも外枠から素の fetch で送る
- iframe の中の localStorage・sessionStorage はメモリだけのものに置き換えてある（`src/guide/memoryStorage.ts`。`main.tsx` の1行目）。
  同じ fanhive.jp なので、置き換えないと Web 版を使っている人の印（見た・非表示・フォローなど）を汚す
- **手元で見るときは `npm run dev:guide`**（http://localhost:5174/guide.html）。`npm run dev` で /guide.html を開くと、
  ダミーに差し替わらないまま本物の Supabase につながる
- `?debug=1` を付けると、置き換えが効いているか・外への通信が無いかを画面に出す（試作の確認用）
- **計測**: LP と同じ表（`lp_daily`）に送る。閲覧は placement `guide`、ストアのボタンは `guide`（下の帯）と `guide_end`（おわりの画面）、
  どの場面まで進んだかは指標 `guide_steps`（`sql/2026-12-04-guide-steps.sql`）。ダッシュボードはページごと（LP・共有ページ・体験ページ）に分けて出す。
  場面を足したら、ダッシュボードの `GUIDE_STEPS`（`api/_dashboard-html.ts`）にも足す
- **推しの名前**: 場面1で入れた名前を `guide_oshi_names` に送る（`sql/2026-12-04-guide-oshi-names.sql`）。
  残すのは名前・日時・src だけで、誰が入れたかは記録しない。1回の体験で1回だけ・空欄や飛ばしたときは送らない。
  1年より古い行は pg_cron が毎日消す。**残すものを変えたら `public/privacy.html` と場面1の説明文も直す**
- おわりの画面の「無料とプレミアムの違い」の表は、前の使い方ガイドから持ってきたもの。`src/lib/premium.ts`・`src/pages/Premium.tsx` を変えたらここも直す
- 色・書体の決まりは LP と同じ（上の「LP」の項目）。見本の予定の日付は開いた日から数える（`ItemCard` は本当の今日で「あと○日」を出すため）
- 場面4の通知は、フォロー中の作品の「明日が予約締切」（締切の前日・朝9時。無料でもベルなしで届く）。文言は `api/_deadlines.ts` の `digestMessage` に合わせてある。変えたら体験ページも直す

## 困ったら

- 仕組みのハマりどころ → `docs/GOTCHAS.md`
- 分からないことは Issue にコメントするか、チャットで聞く
