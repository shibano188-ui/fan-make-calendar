# インスタ（ハイキュー!! だけ）の投稿の素材

インスタの API には「下書きに保存」が無い（すぐ公開か予約投稿だけ）。選んで出したいので（柴野 2026-12-08）、
**毎朝6時に投稿の素材を Google ドライブに置き、スマホで選んで手で出す**。

- 作るのは `scripts/sns-schedule/instagram.mjs`、動かすのは毎朝の GitHub Actions「SNS 予定表」（`.github/workflows/sns-schedule.yml`）
- 置き場所: ドライブ「FanHive 予定表」の中

| フォルダ | いつ | 中身 |
|---|---|---|
| `インスタ 2026-12-22` | 毎朝（その日にハイキュー!! の節目がある日だけ） | `01_….jpg` から順に（複数枚の投稿の順番）・`本文.txt` |
| `インスタ まとめ 2027-01-01` | 毎月1日 | 今月の予定表 → 今月の誕生日 → アプリ紹介の JPEG・`本文.txt`・`リール_音なし.mp4`・`リール_本文.txt` |

- 画像は 4:5（1080x1350）にそろえてある。リールの動画は 1080x1920・1枚3秒・音なし（音はインスタで足す）
- 直前の誕生日は、公式の画像がある版（無ければ文字だけの版）
- 10枚を超える日は `1_…`・`2_…` に分かれ、本文も `1_本文.txt`・`2_本文.txt`
- 直前のフォルダは3日、月のまとめは40日で消える

## 出し方（スマホ）
1. ドライブのアプリで「FanHive 予定表 → インスタ <日付>」を開く
2. 画像を選んで「ダウンロード」（写真に保存される）。`本文.txt` を開いてコピー
3. インスタで ＋ → 保存した画像を番号の順に選ぶ → 本文を貼って投稿
4. 月のまとめのリールは、`リール_音なし.mp4` を保存 → インスタで リール → 音楽を足して投稿

## 手元で作ってみる
```sh
node --experimental-strip-types scripts/sns-schedule/instagram.mjs spot --date 2026-12-22
node --experimental-strip-types scripts/sns-schedule/instagram.mjs monthly      # ffmpeg が要る
```
`sns-out/instagram/<フォルダ名>/` にできる。

## 変えたいとき
- 本文・ハッシュタグ … `instagram.mjs` の `TAGS`・`FOOT`・`spotPost()`・`monthlyPost()`
- 作品を増やす … `instagram.mjs` の `WORK`（今は1作品だけの作り）

## 自動で投稿したくなったら（今は使っていない）
`instagram.mjs` に `--post` があり、インスタの API（Instagram ログイン版）で直接出せる。使うときは:
1. Meta for Developers でアプリを作り（ユースケース「Instagram のメッセージとコンテンツを管理」）、FanHive のインスタをつないで「トークンを生成」
   （権限 `instagram_business_basic`・`instagram_business_content_publish`。自分のアカウントに出すだけなら審査は要らない）
2. `gh secret set IG_ACCESS_TOKEN` と、R2 の5つ（`R2_ACCOUNT_ID`・`R2_ACCESS_KEY_ID`・`R2_SECRET_ACCESS_KEY`・`R2_BUCKET`・`R2_PUBLIC_BASE`。Vercel と同じ値）
3. 鍵は60日で切れる。`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=…` でのばせる
   （自動でのばすなら、Secrets: write の fine-grained PAT で `gh secret set` し直す段を workflow に足す。git の d1b0af8 に一度作った形がある）
