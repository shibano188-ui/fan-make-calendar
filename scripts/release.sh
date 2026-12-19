#!/usr/bin/env bash
# ストアに出すまでを1本で流す（2026-12-19）。Terminal.app で柴野が走らせる。
#
#   npm run release                 続きから（済んだ段は飛ばす）
#   npm run release -- check        読むだけ。何も送らない
#   npm run release -- --from <段>  その段からやり直す
#   npm run release -- --only <段>  その段だけ
#   npm run release -- rollback-web 本番の Web（= Android の画面）をマージの前に戻す
#
# 段: check → merge → web → workspace → android → ios-build → ios-upload → ios-meta → ios-hold → ios-submit
#
# 止まって聞く所（y/N）: マージ・スマホでの確かめ・TestFlight での確かめ・審査への提出。
# 端末から読めないとき（遠隔など）は聞けないので止まる。--yes のような飛ばす口は作らない。
#
# 状態はリポジトリの外 ~/.fanhive/release/<版>-<ビルド>/ に置く（steps/*.done・logs/・控えの AAB）。
# 秘密の値は表示しない。鍵は置き場所があるかだけを見る。
set -euo pipefail

REPO=shibano188-ui/fan-make-calendar
PR=${PR:-154}
MAIN=/Users/shisoh/Desktop/LLP/fan-make-calender
WT=$MAIN/.claude/worktrees/ship
STORE=${STORE:-/Users/shisoh/Documents/Brain/Projects/fanhive-store-shots-v6}
ASC_KEY=$HOME/.appstoreconnect/fanhive-asc-key.json
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
STEPS=(check merge web workspace android ios-build ios-upload ios-meta ios-hold ios-submit)

SRC=$(cd "$(dirname "$0")/.." && pwd)
VER=$(grep -m1 'MARKETING_VERSION = ' "$SRC/ios/App/App.xcodeproj/project.pbxproj" | sed 's/.*= \(.*\);/\1/')
BUILD=$(grep -m1 'CURRENT_PROJECT_VERSION = ' "$SRC/ios/App/App.xcodeproj/project.pbxproj" | sed 's/.*= \(.*\);/\1/')
AVC=$(grep -m1 'versionCode ' "$SRC/android/app/build.gradle" | awk '{print $2}')
AVN=$(grep -m1 'versionName ' "$SRC/android/app/build.gradle" | sed 's/.*"\(.*\)".*/\1/')
STATE=$HOME/.fanhive/release/$VER-$BUILD
mkdir -p "$STATE/steps" "$STATE/logs"
touch "$STATE/state.env"
# shellcheck disable=SC1091
source "$STATE/state.env"

say()  { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
ng()   { printf '  ✗ %s\n' "$*"; NG=$((NG+1)); }
die()  { printf '\n\033[31m止めました: %s\033[0m\n' "$*"; exit 1; }
keep() { echo "$1=$2" >> "$STATE/state.env"; eval "$1=\"$2\""; }
ask()  {
  # Claude Code の `!` などは端末が無く、/dev/tty が開けない（-r では見分けられない）。開いてみて確かめる
  local a=""
  { : < /dev/tty; } 2>/dev/null || die "y/N を聞ける端末がありません。Terminal.app で npm run release -- --from ${CUR:-check} を走らせてください"
  printf '\n\033[33m%s [y/N] \033[0m' "$1"; read -r a < /dev/tty || true; [ "$a" = y ] || [ "$a" = Y ]
}
trap 'printf "\n\033[31m%s の段で失敗しました。ログ: %s\n続きから: npm run release -- --from %s\033[0m\n" "${CUR:-?}" "$STATE/logs/${CUR:-?}.log" "${CUR:-check}"' ERR

# ── 0. 読むだけの確かめ ─────────────────────────────────────────
step_check() {
  NG=0
  say "版: iOS ${VER}（ビルド ${BUILD}）／ Android ${AVN}（${AVC}）"
  [ "$(grep -c "MARKETING_VERSION = $VER;" "$SRC/ios/App/App.xcodeproj/project.pbxproj")" -ge 3 ] && ok "iOS の版が本体・ウィジェット・共有でそろっている" || ng "pbxproj の MARKETING_VERSION がそろっていない"
  for t in gh node npm ruby fastlane java; do command -v $t >/dev/null && ok "$t" || ng "$t が無い"; done
  [ -f "$ASC_KEY" ] && ok "App Store Connect の鍵" || ng "鍵が無い: $ASC_KEY"
  [ -f "$MAIN/.env.local" ] && ok ".env.local（iOS のビルドに要る）" || ng "$MAIN/.env.local が無い"
  [ -f "$MAIN/android/keystore.properties" ] && ok "Android の署名の設定" || ng "android/keystore.properties が無い"
  [ -d "$ANDROID_HOME" ] && ok "ANDROID_HOME" || ng "Android SDK が無い: $ANDROID_HOME"
  local free; free=$(df -g "$HOME" | awk 'NR==2{print $4}')
  [ "$free" -ge 15 ] && ok "空き容量 ${free}GB" || ng "空き容量が ${free}GB（15GB 以上ほしい）"
  for f in whats-new.txt description.txt description-play.txt keywords.txt review-notes.txt; do
    [ -s "$STORE/store-text/$f" ] && ok "store-text/$f" || ng "store-text/$f が無い"
  done
  local n; n=$(ls "$STORE"/out/[1-8]-*.png 2>/dev/null | wc -l | tr -d ' ')
  [ "$n" = 8 ] && ok "App Store のスクショ 8枚" || ng "out/ のスクショが ${n}枚"
  for p in "$STORE"/out/[1-8]-*.png; do
    [ "$(sips -g pixelWidth -g pixelHeight "$p" | awk '/pixel/{print $2}' | paste -sd x -)" = 1290x2796 ] || ng "大きさが違う: $(basename "$p")"
  done
  say "App Store Connect（読むだけ）"
  ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD" | tee "$STATE/asc.env" | sed 's/^/  /'
  say "GitHub"
  gh pr view "$PR" -R $REPO --json state,isDraft,mergeable,reviewDecision,headRefOid --jq '"  PR #\(.number // "'"$PR"'"): \(.state) draft=\(.isDraft) mergeable=\(.mergeable) review=\(.reviewDecision) head=\(.headRefOid[0:7])"'
  [ "$NG" = 0 ] || die "足りない物が ${NG}つあります（上の ✗）"
  ok "そろっています"
}

# ── 1. PR を main に入れる（= Web と Android に出る） ───────────────
step_merge() {
  local st; st=$(gh pr view "$PR" -R $REPO --json state --jq .state)
  if [ "$st" != MERGED ]; then
    keep PRE_ASSET "$(curl -s https://fanhive.jp/saved | grep -o '/assets/index-[A-Za-z0-9_-]*\.js' | head -1)"
    gh pr view "$PR" -R $REPO --json title,headRefOid,reviewDecision --jq '"  \(.title)\n  head \(.headRefOid[0:7])  レビュー: \(.reviewDecision)"'
    ask "PR #$PR を main にマージします。Android と Web にすぐ出ます。進めますか？" || die "マージしませんでした"
    local head; head=$(gh pr view "$PR" -R $REPO --json headRefOid --jq .headRefOid)
    gh pr ready "$PR" -R $REPO >/dev/null 2>&1 || true
    gh pr merge "$PR" -R $REPO --merge --match-head-commit "$head"
  fi
  keep MERGE_SHA "$(gh pr view "$PR" -R $REPO --json mergeCommit --jq .mergeCommit.oid)"
  ok "main に入りました: ${MERGE_SHA:0:7}"
}

# ── 2. Vercel の本番を待って、スマホで確かめる ─────────────────────
step_web() {
  [ -n "${MERGE_SHA:-}" ] || die "MERGE_SHA がありません（merge の段から）"
  say "Vercel の本番を待っています（最長20分）"
  local s=""
  for _ in $(seq 80); do
    s=$(gh api "repos/$REPO/commits/$MERGE_SHA/status" --jq '[.statuses[]|select(.context|test("Vercel"))][0].state' 2>/dev/null || true)
    [ "$s" = success ] || [ "$s" = failure ] || [ "$s" = error ] && break
    sleep 15
  done
  [ "$s" = success ] || die "Vercel が ${s}（本番は前の版のまま）。直す PR を入れてから --from web"
  for p in / /saved /explore /post /lp.html; do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "https://fanhive.jp$p")" = 200 ] && ok "$p" || die "$p が 200 ではありません"
  done
  local now; now=$(curl -s https://fanhive.jp/saved | grep -o '/assets/index-[A-Za-z0-9_-]*\.js' | head -1)
  [ "$now" != "${PRE_ASSET:-}" ] && ok "新しい画面に入れ替わりました" || die "画面がまだ前のままです。少し待って --from web"
  ask "スマホで https://fanhive.jp のホーム・探す・カレンダー・投稿を開いて確かめましたか？" \
    || die "確かめてから --from web。戻すなら npm run release -- rollback-web"
}

# ── 3. 出す専用の作業場所（main のマージの時点） ──────────────────
step_workspace() {
  [ -n "${MERGE_SHA:-}" ] || die "MERGE_SHA がありません"
  git -C "$MAIN" fetch -q origin
  if [ -d "$WT" ]; then git -C "$WT" checkout -q --detach --force "$MERGE_SHA"
  else git -C "$MAIN" worktree add -q --detach "$WT" "$MERGE_SHA"; fi
  ln -sf "$MAIN/.env.local" "$WT/.env.local"
  ln -sf "$MAIN/android/keystore.properties" "$WT/android/keystore.properties"
  [ -f "$MAIN/android/local.properties" ] && ln -sf "$MAIN/android/local.properties" "$WT/android/local.properties"
  (cd "$WT" && npm ci --no-audit --no-fund)
  ok "作業場所: ${WT}（${MERGE_SHA:0:7}）"
}

# ── 4. Android: AAB を作る（Play への送信は今は手で） ──────────────
step_android() {
  cd "$WT"
  npm run sync:android
  (cd android && ./gradlew -q clean bundleRelease)
  local aab=android/app/build/outputs/bundle/release/app-release.aab
  [ -f "$aab" ] || die "AAB ができていません"
  cp "$aab" "$STATE/fanhive-android-$AVN-$AVC.aab"
  ok "AAB: $STATE/fanhive-android-$AVN-$AVC.aab"
  cat <<EOT

  Play Console でやること（API の鍵が無いので手で）:
    1. 内部テストに上の AAB を上げ、実機で手順書の 8〜12 を確かめる
    2. 製品版に昇格（段階的公開）。新機能の文: $STORE/store-text/whats-new.txt
    3. 掲載情報の説明: $STORE/store-text/description-play.txt ／ スクショ: $STORE/out-play/
EOT
}

# ── 5. iOS: 画面を同梱してアーカイブ ─────────────────────────────
step_ios-build() {
  if ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD" | grep -q '^BUILD=\(VALID\|PROCESSING\)'; then ok "ビルド $BUILD は送信済み"; return; fi
  cd "$WT"
  npm run sync:ios
  # 同梱した画面の宛先を確かめる（値は出さない）
  local js; js=$(cat ios/App/App/public/assets/*.js)
  # プロジェクトの宛先（20文字）だけを見る。supabase-js の中の "*.supabase.co" は数えない
  [ "$(grep -oE '[a-z0-9]{20}\.supabase\.co' <<<"$js" | sort -u)" = jsgidtwxhueqgtvshdku.supabase.co ] && ok "Supabase は本番" || die "Supabase の宛先が本番だけではありません"
  grep -q 'appl_' <<<"$js" && ok "RevenueCat の iOS の鍵がある" || die "RevenueCat の iOS の鍵が入っていません（.env.local）"
  grep -q 'https://fanhive.jp' <<<"$js" && ok "API の宛先 https://fanhive.jp がある" || die "API の宛先が入っていません（VITE_API_BASE）"
  rm -rf ios/App/build
  (cd ios/App && FASTLANE_XCODEBUILD_SETTINGS_TIMEOUT=120 fastlane archive)
  [ -f ios/App/build/App.ipa ] || die "IPA ができていません"
  ok "IPA: $WT/ios/App/build/App.ipa"
}

# ── 6. TestFlight に送る（Apple の処理が終わるまで待つ） ────────────
step_ios-upload() {
  if ! ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD" | grep -q '^BUILD=\(VALID\|PROCESSING\)'; then
    (cd "$WT/ios/App" && fastlane upload)
  fi
  for _ in $(seq 60); do
    ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD" | grep -q '^BUILD=VALID' && { ok "ビルド $BUILD は VALID"; return; }
    ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD" | grep -q '^BUILD=\(INVALID\|FAILED\)' && die "ビルド $BUILD が INVALID（Apple のメールを見る）。ビルド番号を上げて --from workspace"
    sleep 30
  done
  die "30分たっても VALID になりません。あとで --from ios-upload"
}

# ── 7. 版・文・審査メモ・スクショ ─────────────────────────────────
step_ios-meta() {
  cd "$SRC"
  ruby scripts/asc-new-version.rb "$VER" "$(cat "$STORE/store-text/whats-new.txt")"
  ruby scripts/asc-description.rb "$VER" "$STORE/store-text/description.txt"
  ruby scripts/asc-store-text.rb "$VER"
  ruby scripts/asc-review-notes.rb "$VER" "$STORE/store-text/review-notes.txt"
  # deliver は ja を丸ごと入れ替える。out/ の8枚だけを置いて送る
  local d="$WT/ios/App/fastlane/screenshots"
  rm -rf "$d" && mkdir -p "$d/ja"
  cp "$STORE"/out/[1-8]-*.png "$d/ja/"
  (cd "$WT/ios/App" && fastlane screenshots_upload)
  ok "版 $VER の文・審査メモ・スクショ 8枚を入れました"
}

# ── 8. 人の確かめ ─────────────────────────────────────────────
step_ios-hold() {
  cat <<EOT

  審査に出す前に:
    - TestFlight の ${VER}（${BUILD}）を実機で（手順書の 1〜7）
    - App のプライバシーの申告（写真・検索履歴・カスタマーサポート など。管理画面でしか直せない）
    - Apple から ITMS の警告メールが来ていない
EOT
  ask "全部済みましたか？" || die "済んだら npm run release で続きから"
}

# ── 9. 審査に出す ─────────────────────────────────────────────
step_ios-submit() {
  local st; st=$(ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD")
  grep -q '^VERSION=\(WAITING_FOR_REVIEW\|IN_REVIEW\)' <<<"$st" && { ok "提出済み"; return; }
  grep -q '^BUILD=VALID' <<<"$st" || die "ビルド $BUILD が VALID ではありません"
  local ahead; ahead=$(git -C "$MAIN" rev-list --count "$MERGE_SHA..origin/main" -- src 2>/dev/null || echo 0)
  [ "$ahead" = 0 ] || printf '  ※ main はビルドより先に進んでいます（src の変更 %s コミットは iOS に入っていません）\n' "$ahead"
  ask "審査に出します: FanHive（jp.llp.fanhive）iOS ${VER}（ビルド ${BUILD}）／ 承認後すぐ公開。進めますか？" || die "出しませんでした"
  (cd "$WT/ios/App" && fastlane submit build:"$BUILD")
  ruby "$SRC/scripts/asc-status.rb" "$VER" "$BUILD" | sed 's/^/  /'
  ok "審査に出しました。docs/STATUS.md に1行足してください"
}

# ── 本番の Web を戻す ─────────────────────────────────────────
rollback_web() {
  [ -n "${MERGE_SHA:-}" ] || die "MERGE_SHA がありません"
  ask "main で ${MERGE_SHA:0:7} を revert して push します（数分で前の画面に戻る）。進めますか？" || exit 0
  local tmp; tmp=$(mktemp -d)
  git -C "$MAIN" fetch -q origin
  git -C "$MAIN" worktree add -q --detach "$tmp" origin/main
  git -C "$tmp" revert -m 1 "$MERGE_SHA" --no-edit
  git -C "$tmp" push origin HEAD:main
  git -C "$MAIN" worktree remove --force "$tmp"
  ok "revert を push しました。iOS の段は進めないでください"
}

# ── 流れ ──────────────────────────────────────────────────────
FROM=""; ONLY=""
case "${1:-}" in
  check) CUR=check; step_check; exit 0 ;;
  rollback-web) rollback_web; exit 0 ;;
  --from) FROM=$2 ;;
  --only) ONLY=$2 ;;
esac
started=""
for s in "${STEPS[@]}"; do
  if [ -n "$ONLY" ] && [ "$s" != "$ONLY" ]; then continue; fi
  if [ -n "$FROM" ] && [ -z "$started" ] && [ "$s" != "$FROM" ]; then continue; fi
  started=1
  if [ -z "$FROM$ONLY" ] && [ -f "$STATE/steps/$s.done" ] && [ "$s" != check ]; then continue; fi
  CUR=$s; say "── $s"
  # shellcheck disable=SC1091
  source "$STATE/state.env"
  "step_$s" 2>&1 | tee "$STATE/logs/$s.log"
  [ "${PIPESTATUS[0]}" = 0 ] || exit 1
  touch "$STATE/steps/$s.done"
done
say "おわり（状態: ${STATE}）"
