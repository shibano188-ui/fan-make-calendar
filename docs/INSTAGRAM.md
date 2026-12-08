# インスタの自動投稿（ハイキュー!! だけ）

毎朝 7:00、GitHub Actions（`.github/workflows/instagram.yml`）が FanHive のインスタに投稿する。
中身は `scripts/sns-schedule/instagram.mjs`。

- **毎日** … その日にハイキュー!! の節目（発売・予約締切・受注締切・誕生日など）がある予定を **1日1投稿**（複数あれば複数枚の投稿）。無い日は出さない
- **毎月1日** … 月のまとめ（今月の予定表 → 今月の誕生日 → アプリ紹介）。10枚を超えたら分けて出す
- 画像は X 用と同じもの（`spot.mjs`・`run.mjs`）。直前は「画像なし」の版
- 同じ日に2回動いても2回は出さない（R2 の `sns/instagram/posted/` に印を置く）
- 鍵が入るまでは何もしない（失敗にもならない）

## 最初に1回だけやること（柴野）

### 1. インスタをプロアカウントにする（済み・2026-12-08）

### 2. Meta のアプリを作り、鍵（アクセストークン）を出す
1. https://developers.facebook.com/apps で「アプリを作成」
   - ユースケースは「Instagram のメッセージとコンテンツを管理」（Instagram API）を選ぶ。ビジネスポートフォリオは無しでよい
2. アプリの画面の「Instagram」→「Instagram ログインによる API 設定」
3. 「アカウントを追加」で FanHive のインスタにログインしてつなぐ
   - 求められたら、インスタのアプリの「設定 → アプリとウェブサイト」でテスターの招待を承認する
4. 同じ画面の「トークンを生成」を押して出てきた長い文字列が **アクセストークン**（60日もつ）
   - 権限に `instagram_business_basic` と `instagram_business_content_publish` が入っていること
   - 自分のアカウントに投稿するだけなので、Meta の審査（App Review）は要らない。アプリは「開発モード」のままでよい

### 3. GitHub の Secrets に入れる
ターミナルで（値は貼り付けて Enter。画面やチャットには貼らない）:

```sh
gh secret set IG_ACCESS_TOKEN          # 2 のアクセストークン
gh secret set R2_ACCOUNT_ID            # ↓ R2 の5つは Vercel に入れてあるのと同じ値
gh secret set R2_ACCESS_KEY_ID
gh secret set R2_SECRET_ACCESS_KEY
gh secret set R2_BUCKET
gh secret set R2_PUBLIC_BASE
gh secret set GH_SECRETS_PAT           # 4 の鍵
```

### 4. 鍵を自動でのばすための GitHub の鍵（GH_SECRETS_PAT）
インスタの鍵は60日で切れる。毎朝の実行でのばし、新しい鍵で Secrets を書き換える。そのための GitHub の鍵:

1. https://github.com/settings/personal-access-tokens/new（Fine-grained token）
2. Repository access: このリポジトリだけ
3. Permissions → Repository permissions → **Secrets: Read and write**（ほかは要らない）
4. 期限は最長（1年）。切れる前に作り直す

入れなかった場合は、60日ごとに 2-4 で鍵を出し直して `gh secret set IG_ACCESS_TOKEN` する。

### 5. 試す
```sh
gh workflow run "インスタ投稿" -f mode=spot      # きょうの直前（節目が無ければ何もしない）
gh workflow run "インスタ投稿" -f mode=monthly   # 月のまとめ（すぐ出るので注意）
```

## 手元で確かめる（投稿しない）

```sh
node --experimental-strip-types scripts/sns-schedule/instagram.mjs spot --dry --date 2026-12-22
node --experimental-strip-types scripts/sns-schedule/instagram.mjs monthly --dry
```
`sns-out/instagram/<spot-日付 | monthly-月>/` に JPEG と `本文.txt` ができる。

## 変えたいとき
- 投稿の時刻 … `instagram.yml` の cron（UTC。`0 22` が日本時間 7:00）
- 本文・ハッシュタグ … `instagram.mjs` の `TAGS`・`FOOT`・`spotPost()`・`monthlyPost()`
- 作品を増やす … `instagram.mjs` の `WORK`（今は1作品だけの作り）
- 止める … GitHub の Actions 画面で「インスタ投稿」を Disable
