// チーム用ダッシュボードの中身。api/metrics.ts が返す。
// 依存なし（外部のグラフ用ライブラリを読まない）。グラフはSVGを自前で描く。
//
// 画面側から通信しない作りにしてある。パスワードは普通のHTMLフォームでPOSTし、
// データはサーバーが埋め込んだ状態で返す。Service Worker や sessionStorage の
// 状態に左右されず、JavaScriptが動かなくてもログインだけは必ず反応する。

const HEAD = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ダッシュボード</title>
<style>
  :root{
    --bg:#0e0e10; --card:#17171b; --line:#26262c; --ink:#eceef1;
    --sub:#9aa0a8; --dim:#6b7178;
    --up:#4ea87a; --down:#c96a5b; --accent:#7fb6d9; --warn:#d0a24a;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
    font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Yu Gothic",system-ui,sans-serif;
    font-size:14px;line-height:1.7;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1180px;margin:0 auto;padding:0 20px 80px}

  /* パスワード */
  #gate{min-height:100vh;display:grid;place-items:center;padding:20px}
  #gate form{width:100%;max-width:320px;text-align:center}
  #gate h1{font-size:19px;margin:0 0 6px;font-weight:700}
  #gate p{color:var(--sub);font-size:13px;margin:0 0 22px}
  #gate input{width:100%;padding:12px 14px;border-radius:8px;border:1px solid var(--line);
    background:var(--card);color:var(--ink);font-size:15px;text-align:center}
  #gate input:focus{outline:2px solid var(--accent);outline-offset:-1px}
  #gate button{width:100%;margin-top:10px;padding:12px;border-radius:8px;border:0;
    background:var(--accent);color:#0e0e10;font-size:15px;font-weight:700;cursor:pointer}
  #gate .err{color:var(--down);font-size:13px;margin-top:12px;min-height:20px}

  /* 見出し */
  header{padding:34px 0 20px;display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;
    justify-content:space-between;border-bottom:1px solid var(--line);margin-bottom:26px}
  header h1{font-size:21px;margin:0;font-weight:700;letter-spacing:.01em}
  header .meta{color:var(--dim);font-size:12px;margin-top:3px}
  .range{display:flex;gap:6px}
  .range button{padding:7px 14px;border-radius:7px;border:1px solid var(--line);
    background:transparent;color:var(--sub);font-size:13px;cursor:pointer}
  .range button.on{background:var(--ink);color:var(--bg);border-color:var(--ink);font-weight:700}

  /* 数字のカード */
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(178px,1fr));gap:12px;margin-bottom:30px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:15px 17px}
  .card .k{color:var(--sub);font-size:12px}
  .card .v{font-size:26px;font-weight:700;margin-top:3px;letter-spacing:-.01em;
    font-variant-numeric:tabular-nums}
  .card .d{font-size:12px;color:var(--dim);margin-top:2px}
  .card .d b{font-weight:700}
  .card .d .u{color:var(--up)} .card .d .w{color:var(--down)}

  /* グラフ */
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(400px,100%),1fr));gap:14px}
  .box{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px 10px}
  .box h2{font-size:15px;margin:0;font-weight:700}
  .box .note{color:var(--dim);font-size:12px;margin:3px 0 4px;line-height:1.6}
  .box .read{color:var(--sub);font-size:12px;min-height:20px;font-variant-numeric:tabular-nums}
  .box .read b{color:var(--ink)}
  .keys{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--sub);margin-top:2px}
  .keys i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:middle}
  svg{display:block;width:100%;height:auto;touch-action:none}
  .full{grid-column:1/-1}
  table{width:100%;border-collapse:collapse;margin:8px 0 12px;font-variant-numeric:tabular-nums}
  th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:right;font-size:13px}
  th{color:var(--sub);font-weight:400;font-size:12px}
  th:first-child,td:first-child{text-align:left}
  .tables{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:0 24px}
  .tables h3{font-size:13px;margin:8px 0 0;font-weight:700}
  #err{color:var(--down);padding:20px 0}
  .fb{padding:10px 0;border-bottom:1px solid var(--line)}
  .fb-h{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;font-size:12px;color:var(--sub)}
  .fb-h b{color:var(--ink);font-variant-numeric:tabular-nums}
  .fb-m{color:var(--dim)}
  .fb-b{white-space:pre-wrap;word-break:break-word;margin-top:4px}
  .tag{padding:0 7px;border-radius:5px;border:1px solid var(--line);font-size:11px}
  .tag.bug{color:var(--down);border-color:var(--down)}
  details summary{cursor:pointer;color:var(--accent);font-size:13px;padding:10px 0}
  .sv h3{font-size:14px;margin:14px 0 2px;font-weight:700}
  .sv h4{font-size:13px;margin:14px 0 4px;font-weight:700}
  .sv h4 span{color:var(--dim);font-weight:400;font-size:12px;margin-left:6px}
  .sv-row{display:grid;grid-template-columns:minmax(140px,320px) minmax(60px,1fr) 80px;gap:10px;align-items:center;font-size:13px;padding:3px 0}
  .sv-track{height:8px;border-radius:4px;background:var(--line);overflow:hidden}
  .sv-bar{height:100%;border-radius:4px;background:var(--accent)}
  .sv-n{text-align:right;color:var(--sub);font-variant-numeric:tabular-nums}
  .sv-nps{display:flex;gap:18px;flex-wrap:wrap;font-size:13px;color:var(--sub);margin:2px 0 6px}
  .sv-nps b{color:var(--ink);font-size:16px}
</style>
</head>
`;

/** パスワード入力の画面。JavaScriptが動かなくても押せる普通のフォーム。 */
export function loginPage(error: string): string {
  return HEAD + `<body>
<div id="gate">
  <form method="post" action="/api/metrics">
    <h1>ダッシュボード</h1>
    <p>パスワードを入れてください</p>
    <input id="pw" name="pw" type="password" autocomplete="current-password" autofocus>
    <button type="submit">開く</button>
    <div class="err">${error}</div>
  </form>
</div>
</body>
</html>`;
}

/** データを埋め込んだダッシュボード本体。 */
export function dashboardPage(dataJson: string): string {
  return HEAD + `<body>
<div class="wrap" id="app">
  <header>
    <div>
      <h1>ダッシュボード</h1>
      <div class="meta" id="meta"></div>
      <!-- 手直しのページは住所を直に打たないと開けなかった（2026-12-06 柴野） -->
      <div class="meta"><a href="/api/metrics?enrich=1" style="color:inherit">投稿済みグッズの手直し →</a></div>
      <!-- 値下げ・再入荷の見張り（_pricewatch.ts）。止まっていたらここで気づけるように -->
      <div class="meta" id="pw"></div>
    </div>
    <div class="range">
      <button data-d="30">30日</button>
      <button data-d="90" class="on">90日</button>
      <button data-d="0">全期間</button>
    </div>
  </header>
  <div class="cards" id="cards"></div>
  <div class="grid" id="grid"></div>
  <div id="err"></div>
</div>
<script>window.__DATA__ = ${dataJson};</script>
<script>
// データはサーバーが埋め込み済み。画面側から通信はしない。
var DATA = window.__DATA__;
var RANGE = 90;

// 「アプリを入れた人」はストアの数字だけで出す（アプリ側の記録は通知許可やWebが混ざってずれる）。
//   iPhone … App Store の新規ダウンロードを初日から足し上げたもの
//   Android … Play Console のその日にインストールされている数
// 全期間で積み上げてから表示範囲を切るので、30日表示にしても累計は変わらない。
var ANDROID_INSTALLED = 'play_active_devices';
(function(){
  var dl = DATA.series.asc_downloads || [], an = DATA.series[ANDROID_INSTALLED] || [];
  var ios = [], total = [], acc = 0, seen = false;
  for(var i = 0; i < DATA.days.length; i++){
    if(dl[i] != null){ acc += dl[i]; seen = true; }
    ios.push(seen ? acc : null);
    total.push(seen && an[i] != null ? acc + an[i] : null);
  }
  DATA.series.installed_ios = ios;
  DATA.series.installed_android = an.slice();
  DATA.series.installed_total = total;

  // iPhone の新規ダウンロードは、分析レポート（App Analytics と同じ数え方）がある日はそちらを使い、
  // 無い日（2026-08-22 より前と、まだ届いていない直近）は売上レポートの数字で埋める
  var an1 = DATA.series.asc_an_first_downloads || [];
  DATA.series.ios_first = DATA.days.map(function(_, i){ return an1[i] != null ? an1[i] : (dl[i] != null ? dl[i] : null); });

  // どこから入れたか（分析レポート）を、初日からの累計にする
  ['search','browse','app','web','other'].forEach(function(k){
    var a = DATA.series['asc_an_first_from_' + k] || [], out = [], sum = 0, on = false;
    for(var i = 0; i < DATA.days.length; i++){ if(a[i] != null){ sum += a[i]; on = true; } out.push(on ? sum : null); }
    DATA.series['ios_from_' + k] = out;
  });
})();

/* ---------- 見せ方の設定 ---------- */

var YEN = function(v){ return '¥' + Math.round(v).toLocaleString('ja-JP'); };
var USD = function(v){ return '$' + v.toLocaleString('ja-JP', { maximumFractionDigits: 2 }); };
var RATE = 155; // api/_aiusage.ts と同じ。円の概算に使うだけ
var USDJPY = function(v){ return USD(v) + '（約' + YEN(v * RATE) + '）'; };
var NUM = function(v){ return Math.round(v).toLocaleString('ja-JP'); };

var BOXES = [
  { title:'ストアの順位',
    note:'毎日0時半ごろに記録（2026-12-20から）。数字＝上から何番目か、圏外＝読んだ範囲に無かった、—＝記録が無い日。' +
         'iPhoneの検索は iTunes Search API の並び（App Store アプリの並びとは少し違う目安・200位まで）、' +
         'Androidの検索は Google Play の検索ページの並び（ページに出る25件ほどまで）、カテゴリは App Store の無料ランキング（100位まで）。' +
         '一番良い＝表示している期間で一番上だった順位。言葉の一覧は api/_stores.ts の RANK_TERMS。',
    kind:'table', render:rankTables },

  { title:'問い合わせ（バグ・改善の報告）',
    note:'マイページの「バグ・改善の報告」から届いたもの。新しい順に最大100件（期間の切り替えに関係なく出す）。' +
         'contact@fanhive.jp へのメールはここには出ない。',
    kind:'table', render:fbList },

  { title:'アンケート',
    note:'アプリの中のアンケートの集計（期間の切り替えに関係なく全部）。同じ人が2回答えていたら新しい方だけ数える。' +
         '割合＝その質問に答えた人のうち、それを選んだ人の割合（いくつでも選べる質問は合計が100%を超える）。' +
         'すすめたい（0〜10）のNPS＝9〜10を付けた人の割合 − 0〜6を付けた人の割合。',
    kind:'table', render:surveyBox },

  { title:'どこから来たか',
    note:'表示している期間に新しく来た人の内訳。来た人＝アプリかWebで初めて開かれたアカウント（テスト・ボットは除く）。' +
         'テスト・ボット＝チームの動作確認のスクリプト・クローラーと、それと同じ回線から作られたもの、ストアの審査の端末。' +
         'ストアの経路はストアの公式の数字（Androidは内訳が取れない）。Webの来た元は 2026-10-08 から記録している。',
    kind:'table', render:acqTables },

  { title:'新しく来た人（テスト・ボットを除く）',
    note:'縦軸＝その日に初めて開かれたアカウントの数。横軸＝日付。アプリとWebに分けている。',
    kind:'bar', keys:[{k:'acq_new_ios_app',     name:'iPhoneアプリ', c:'#4ea87a'},
                      {k:'acq_new_android_app', name:'Androidアプリ', c:'#d0a24a'},
                      {k:'acq_new_web_phone',   name:'スマホのWeb', c:'#7fb6d9'},
                      {k:'acq_new_web_pc',      name:'PCのWeb', c:'#b58ad0'}], fmt:NUM },

  { title:'アプリを入れた人',
    note:'縦軸＝人数。横軸＝日付。ストアの数字だけで数えている。' +
         'iPhone＝App Storeの新規ダウンロードの累計、Android＝Play Consoleのその日にインストールされている数。' +
         '合計はAndroidの数字がある日だけ出る。',
    kind:'line', keys:[{k:'installed_total',   name:'合計', c:'#7fb6d9'},
                       {k:'installed_ios',     name:'iPhone', c:'#4ea87a'},
                       {k:'installed_android', name:'Android', c:'#d0a24a'}], fmt:NUM, zero:false },

  { title:'ストアからの新規ダウンロード',
    note:'縦軸＝その日に初めてアプリを入れた数。横軸＝日付。ストアの公式の数字で、' +
         'iPhoneはApp Store Connect の App Analytics の「初回ダウンロード」（8/22より前は売上レポートの新規ダウンロード）、' +
         'AndroidはPlay Console（アカウント単位）。入れ直し・アップデートは含まない。1〜2日遅れで入る。',
    kind:'bar', keys:[{k:'ios_first', name:'iPhone', c:'#4ea87a'},
                      {k:'play_installs', name:'Android', c:'#d0a24a'}], fmt:NUM },

  { title:'LPを見た人とダウンロードボタン',
    note:'縦軸＝その日1日の回数。横軸＝日付。fanhive.jp/lp.html の閲覧（同じタブで開き直しても1回）と、' +
         'App Store・Google Play のボタンが押された回数。動作確認の分（src=test）は除いている。',
    kind:'bar', keys:[{k:'lp_page_views', name:'閲覧', c:'#7fb6d9'},
                      {k:'lp_download_clicks', name:'ボタンを押した', c:'#d0a24a'}], fmt:NUM },

  { title:'LPはどこから来たか・どのボタンが押されたか',
    note:'表示している期間の合計。経路＝LPのURLに付けた ?src= の値（付いていなければ direct）。' +
         '押された率＝ボタンを押した回数 ÷ 閲覧。',
    kind:'table', render:lpTables },

  { title:'体験ゲームはどこまで進んだか',
    note:'表示している期間の合計。fanhive.jp/guide.html の「締切、拾えるかな？」。場面は同じタブで1回だけ、' +
         'シェア・ポスト・ストアのボタンは押すたびに数える。上の LP の数字には入っていない。',
    kind:'table', render:guideTables },

  { title:'iPhoneはどこから入れたか',
    note:'縦軸＝初回ダウンロードの累計（App Store Connect の App Analytics）。横軸＝日付。' +
         '検索＝App Storeの検索から、ブラウズ＝App Storeのおすすめ・ランキングなどから、' +
         '他のアプリ＝XなどのアプリのリンクからApp Storeへ来た、Web＝ブラウザのリンクから。2026-08-22以降のみ。',
    kind:'line', keys:[{k:'ios_from_search', name:'検索', c:'#4ea87a'},
                       {k:'ios_from_browse', name:'ブラウズ', c:'#7fb6d9'},
                       {k:'ios_from_app',    name:'他のアプリ', c:'#d0a24a'},
                       {k:'ios_from_web',    name:'Web', c:'#b58ad0'}], fmt:NUM },

  { title:'Androidで入っている端末',
    note:'縦軸＝その日にアプリが入っていた端末の数（Play Console）。横軸＝日付。' +
         '消した人は減るので、「残っている人」の目安になる。',
    kind:'line', keys:[{k:'play_active_devices', name:'入っている端末', c:'#d0a24a'}], fmt:NUM, zero:false },

  { title:'実際に使った人',
    note:'縦軸＝投稿・いいね・保存のどれかを1回でもした人の数（累計）。横軸＝日付。' +
         'ふらっと開いただけの訪問者は入らない。',
    kind:'line', keys:[{k:'users_engaged', name:'使った人', c:'#4ea87a'},
                       {k:'users_registered', name:'登録した人', c:'#7fb6d9'}], fmt:NUM, zero:false },

  { title:'のべ訪問端末（Web含む）',
    note:'縦軸＝これまでに開かれた端末・ブラウザの延べ数。横軸＝日付。' +
         '⚠️ 利用者数ではない。同じ人でもブラウザを変えれば別に数えられ、Webのふらっと訪問も全部入る。',
    kind:'line', keys:[{k:'users_total', name:'のべ訪問端末', c:'#5b7f96'}], fmt:NUM, zero:false },

  { title:'新しく開かれた数',
    note:'縦軸＝その日に新しく開かれた端末・ブラウザの数。横軸＝日付。' +
         '⚠️ テスト・ボット・ストアの審査も入っている。人の数は上の「新しく来た人」を見る。',
    kind:'bar', keys:[{k:'signups', name:'新しく開かれた数', c:'#5b7f96'}], fmt:NUM },

  { title:'動いた人',
    note:'縦軸＝その日に投稿・いいね・保存・閲覧・検索のどれかをした人の数。横軸＝日付。',
    kind:'line', keys:[{k:'active_users', name:'動いた人', c:'#4ea87a'}], fmt:NUM },

  { title:'有料会員',
    note:'縦軸＝その日時点で課金中の人数（累計）。横軸＝日付。薄い線は無料お試し中の人。',
    kind:'line', keys:[{k:'paid_active', name:'課金中', c:'#d0a24a'},
                       {k:'paid_trial',  name:'お試し中', c:'#8a7a4e'}], fmt:NUM, zero:false },

  { title:'投稿といいね',
    note:'縦軸＝その日1日の件数。横軸＝日付。中身が増え続けているかを見る。',
    kind:'bar', keys:[{k:'events_created', name:'投稿', c:'#7fb6d9'},
                      {k:'likes',          name:'いいね', c:'#4ea87a'}], fmt:NUM },

  { title:'買う気配',
    note:'縦軸＝その日1日の回数。横軸＝日付。購入リンクが押された回数と、作品を検索された回数。',
    kind:'bar', keys:[{k:'buy_clicks', name:'購入リンクを押した', c:'#d0a24a'},
                      {k:'searches',   name:'検索した', c:'#5b7f96'}], fmt:NUM },

  { title:'購入リンクの内訳',
    note:'表示している期間の合計。運営が押した分は除いている（上の「買う気配」は運営も入っている）。' +
         '成果なし＝アフィリエイトの付いていないリンク。',
    kind:'table', render:clickTables },

  { title:'アフィリエイトの金額',
    note:'ASP の管理画面の数字を月1回入れている（期間の切り替えに関係なく出す）。月＝成果が出た月。',
    kind:'table', render:amountTable },

  { title:'課金の人数（RevenueCat）',
    note:'縦軸＝その日時点の人数。横軸＝日付。iPhoneとAndroidを合わせた数。' +
         '過去にさかのぼれないので、記録を始めた日から伸びる。',
    kind:'line', keys:[{k:'rc_active_subscriptions', name:'課金中', c:'#d0a24a'},
                       {k:'rc_active_trials', name:'無料お試し中', c:'#8a7a4e'}], fmt:NUM, zero:false },

  { title:'入ってくるお金（RevenueCat）',
    note:'縦軸＝ドル。横軸＝日付。継続収入は「いまの契約が続いた場合の月あたり」、' +
         '売上は「直近28日の実績」。どちらもRevenueCatの集計で、iPhoneとAndroidの合計。',
    kind:'line', keys:[{k:'rc_mrr', name:'継続収入（月）', c:'#4ea87a'},
                       {k:'rc_revenue', name:'売上（28日）', c:'#7fb6d9'}], fmt:USD, zero:false },

  { title:'AIにかかったお金',
    note:'縦軸＝その日1日にAIへ払った金額（円）。横軸＝日付。出ていく側の数字。',
    kind:'bar', keys:[{k:'ai_cost_jpy', name:'AI費用', c:'#c96a5b'}], fmt:YEN },

  { title:'たまっている中身',
    note:'縦軸＝その日までに投稿された予定の合計（累計）。横軸＝日付。',
    kind:'line', keys:[{k:'events_total', name:'総投稿数', c:'#4ea87a'}], fmt:NUM, zero:false }
];

/* ---------- 描画 ---------- */

var LP_PLACE = { hero:'上', mid:'中（料金の後）', footer:'下', get:'get.html（そのままストアへ）' };
var LP_STORE = { app_store:'App Store', google_play:'Google Play' };
function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]; }); }
function pct(a, b){ return b ? (a / b * 100).toFixed(1) + '%' : '—'; }

// 体験ゲーム（guide.html）の分。lp_daily に同居しているので placement で見分ける
function isGuide(r){ return /^(g_|guide)/.test(r.placement); }
var GUIDE_STEPS = [['g_start','はじめ'], ['g_play','あそんだ'], ['g_result','結果'], ['g_fanhive','FanHive なら'], ['g_notify','通知'], ['g_end','おわり']];
function guideTables(days){
  var from = days[0], n = {};
  (DATA.lp || []).filter(function(r){ return r.day >= from && isGuide(r); }).forEach(function(r){
    var k = r.metric === 'download_clicks' ? 'dl_' + r.store : r.placement;
    n[k] = (n[k] || 0) + r.value;
  });
  if(!Object.keys(n).length) return '<div class="note">この期間の記録はまだありません。</div>';
  var t1 = table(['場面', '回数', 'はじめからの割合'], GUIDE_STEPS.map(function(s){
    return [s[1], NUM(n[s[0]] || 0), pct(n[s[0]] || 0, n.g_start)];
  }));
  var t2 = table(['ボタン', '押された回数'], [['結果をシェア（画像）', NUM(n.g_share || 0)], ['結果をポスト（文字だけ）', NUM(n.g_post || 0)],
    ['App Store', NUM(n.dl_app_store || 0)], ['Google Play', NUM(n.dl_google_play || 0)]]);
  return '<div class="tables"><div><h3>場面別</h3>' + t1 + '</div><div><h3>ボタン別</h3>' + t2 + '</div></div>';
}

function lpTables(days){
  var from = days[0];
  var rows = (DATA.lp || []).filter(function(r){ return r.day >= from && !isGuide(r); });
  if(!rows.length) return '<div class="note">この期間の記録はまだありません。</div>';

  var bySrc = {}, byBtn = {};
  rows.forEach(function(r){
    var s = bySrc[r.src] || (bySrc[r.src] = { v:0, c:0 });
    if(r.metric === 'page_views') s.v += r.value;
    if(r.metric === 'download_clicks'){
      s.c += r.value;
      var k = (LP_PLACE[r.placement] || r.placement || '—') + 'の ' + (LP_STORE[r.store] || r.store || '—');
      byBtn[k] = (byBtn[k] || 0) + r.value;
    }
  });

  var srcs = Object.keys(bySrc).sort(function(a, b){ return bySrc[b].v - bySrc[a].v; });
  var tv = 0, tc = 0;
  srcs.forEach(function(k){ tv += bySrc[k].v; tc += bySrc[k].c; });
  var t1 = '<table><tr><th>経路</th><th>閲覧</th><th>ボタン</th><th>押された率</th></tr>' +
    srcs.map(function(k){
      var s = bySrc[k];
      return '<tr><td>' + esc(k) + '</td><td>' + NUM(s.v) + '</td><td>' + NUM(s.c) + '</td><td>' + pct(s.c, s.v) + '</td></tr>';
    }).join('') +
    '<tr><td><b>合計</b></td><td><b>' + NUM(tv) + '</b></td><td><b>' + NUM(tc) + '</b></td><td><b>' + pct(tc, tv) + '</b></td></tr></table>';

  var btns = Object.keys(byBtn).sort(function(a, b){ return byBtn[b] - byBtn[a]; });
  var t2 = '<table><tr><th>ボタン</th><th>押された回数</th></tr>' +
    (btns.length ? btns.map(function(k){ return '<tr><td>' + esc(k) + '</td><td>' + NUM(byBtn[k]) + '</td></tr>'; }).join('')
                 : '<tr><td>—</td><td>0</td></tr>') + '</table>';

  return '<div class="tables"><div><h3>経路別</h3>' + t1 + '</div><div><h3>ボタン別</h3>' + t2 + '</div></div>';
}

// 表示している期間の合計（days は画面で選んだ期間の日付）
function rangeSum(k, days){
  var a = DATA.series[k] || [], i0 = DATA.days.indexOf(days[0]), t = 0;
  for(var i = Math.max(0, i0); i < a.length; i++){ if(a[i] != null) t += a[i]; }
  return t;
}
function table(head, rows){
  return '<table><tr>' + head.map(function(h){ return '<th>' + h + '</th>'; }).join('') + '</tr>' +
    rows.map(function(r){ return '<tr>' + r.map(function(c){ return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
}

// よく来る元はホスト名ではなく名前で出す
var REF_NAMES = [[/^t\\.co$|(^|\\.)x\\.com$|(^|\\.)twitter\\.com$/, 'X'], [/facebook\\.com$/, 'Facebook'], [/instagram\\.com$/, 'Instagram'],
                 [/^com\\.google\\.android\\.googlequicksearchbox$|(^|\\.)google\\./, 'Google検索'], [/(^|\\.)yahoo\\.co\\.jp$/, 'Yahoo!検索'],
                 [/(^|\\.)bing\\.com$/, 'Bing検索'], [/pr-free\\.jp$/, 'PR-FREE'], [/prtimes\\.jp$/, 'PR TIMES'], [/(^|\\.)line\\.me$/, 'LINE']];
function refName(host){
  for(var i = 0; i < REF_NAMES.length; i++){ if(REF_NAMES[i][0].test(host)) return REF_NAMES[i][1]; }
  return host;
}

var ACQ_KINDS = [['ios_app','iPhoneアプリ'], ['android_app','Androidアプリ'], ['web_phone','スマホのWeb'], ['web_pc','PCのWeb'], ['unknown','分からない']];
function acqTables(days){
  var human = 0;
  ACQ_KINDS.forEach(function(k){ human += rangeSum('acq_new_' + k[0], days); });
  var test = rangeSum('acq_new_test', days);
  var t1 = table(['経路', '人数', '割合'],
    ACQ_KINDS.filter(function(k){ return k[0] !== 'unknown' || rangeSum('acq_new_unknown', days) > 0; }).map(function(k){
      var v = rangeSum('acq_new_' + k[0], days);
      return [k[1], NUM(v), pct(v, human)];
    }).concat([['<b>合計</b>', '<b>' + NUM(human) + '</b>', ''], ['<span class="note">（除外）テスト・ボット</span>', NUM(test), '']]));

  var stores = [['App Storeの検索', 'asc_an_first_from_search'], ['App Storeのおすすめ・ランキング', 'asc_an_first_from_browse'],
                ['XなどのアプリのリンクからApp Storeへ', 'asc_an_first_from_app'], ['ブラウザのリンクからApp Storeへ', 'asc_an_first_from_web'],
                ['Google Play（内訳なし）', 'play_installs']];
  var t2 = table(['ストア', '新規ダウンロード'], stores.map(function(r){ return [r[1] === 'play_installs' ? r[0] : 'iPhone: ' + r[0], NUM(rangeSum(r[1], days))]; }));

  var from = days[0], byRef = {};
  (DATA.ref || []).forEach(function(r){
    if(r.day < from || r.platform !== 'web') return;
    var k = !r.referrer ? '直接・ブックマーク・アプリ内のリンク' : r.referrer.indexOf('utm:') === 0 ? 'リンクの印: ' + r.referrer.slice(4) : refName(r.referrer);
    byRef[k] = (byRef[k] || 0) + r.value;
  });
  var refs = Object.keys(byRef).sort(function(a, b){ return byRef[b] - byRef[a]; });
  var t3 = refs.length ? table(['来た元', '人数'], refs.map(function(k){ return [esc(k), NUM(byRef[k])]; }))
                       : '<div class="note">この期間の記録はまだありません。</div>';

  // 案内の最後の「FanHiveをどこで知りましたか？」（OnboardingTour の SOURCES と同じ値）
  var FOUND = { x:'X', friend:'友だちの共有・リンク', tiktok:'TikTok', instagram:'Instagram', search:'検索', event:'LLP・イベント', other:'その他', skipped:'スキップ' };
  var byFound = {}, found = 0, skipped = 0;
  (DATA.howFound || []).forEach(function(r){
    if(r.day < from) return;
    if(r.value === 'skipped') { skipped++; return; }
    byFound[r.value] = (byFound[r.value] || 0) + 1; found++;
  });
  var fk = Object.keys(byFound).sort(function(a, b){ return byFound[b] - byFound[a]; });
  var t4 = (fk.length || skipped) ? table(['答え', '人数', '割合'], fk.map(function(k){ return [esc(FOUND[k] || k), NUM(byFound[k]), pct(byFound[k], found)]; })
             .concat([['<b>合計</b>', '<b>' + NUM(found) + '</b>', ''], ['<span class="note">（除外）スキップ</span>', NUM(skipped), '']]))
                       : '<div class="note">この期間の答えはまだありません。</div>';

  return '<div class="tables"><div><h3>新しく来た人</h3>' + t1 + '</div><div><h3>どこで知ったか（アプリの案内の最後の質問）</h3>' + t4 +
         '</div><div><h3>アプリはストアのどこから入れたか</h3>' + t2 +
         '</div><div><h3>Webはどこから来たか</h3>' + t3 + '</div></div>';
}

// 購入リンクの内訳（api/_clicks.ts）。店の名前と押した場所は利用者の側から好きな字を入れられる列なので、
// 必ず esc() を通し、数える入れ物は Object.create(null) にする
var CLICK_ASP = [['rakuten','楽天'], ['vc','バリューコマース'], ['a8','A8'], ['other','その他'], ['none','成果なし']];
var CLICK_FROM = Object.assign(Object.create(null), { item:'購入する', links:'購入リンクの一覧', home:'ホームのカード', explore:'探す', saved:'カレンダー' });
var CLICK_SHOPS = 15;
function clickTables(days){
  if(!DATA.clicks) return '<div class="note">データの読み込みに失敗しました</div>';
  var from = days[0], total = 0, asp = Object.create(null), src = Object.create(null), shop = Object.create(null), tap = Object.create(null);
  DATA.clicks.clicks.forEach(function(r){
    if(r.day < from) return;
    // 商品検索から入れた店と、リンクから判定した店で名前が違う
    var name = r.shop === 'Yahoo!' ? 'Yahoo!ショッピング' : r.shop;
    var s = shop[name] || (shop[name] = { n:0, none:0 });
    total += r.value; s.n += r.value;
    if(r.asp === 'none') s.none += r.value;
    asp[r.asp] = (asp[r.asp] || 0) + r.value;
    src[r.source] = (src[r.source] || 0) + r.value;
  });
  DATA.clicks.taps.forEach(function(r){ if(r.day >= from) tap[r.path] = (tap[r.path] || 0) + r.value; });
  var taps = [['/item/stay','宿'], ['/board/shop','お店を見る']].filter(function(t){ return tap[t[0]]; });
  if(!total && !taps.length) return '<div class="note">この期間の記録はまだありません。</div>';

  var sumRow = ['<b>合計</b>', '<b>' + NUM(total) + '</b>', ''];
  var t1 = table(['ASP', '回数', '割合'], CLICK_ASP.filter(function(a){ return a[0] !== 'other' || asp.other; }).map(function(a){
    return [a[1], NUM(asp[a[0]] || 0), pct(asp[a[0]] || 0, total)];
  }).concat([sumRow]));
  var t2 = table(['場所', '回数', '割合'], Object.keys(src).sort(function(a, b){ return src[b] - src[a]; }).map(function(k){
    return [esc(CLICK_FROM[k] || k), NUM(src[k]), pct(src[k], total)];
  }).concat([sumRow], taps.map(function(t){ return ['<span class="note">（合計に入れない）' + t[1] + '</span>', NUM(tap[t[0]]), '']; })));

  var names = Object.keys(shop).sort(function(a, b){ return shop[b].n - shop[a].n; });
  var rows = names.slice(0, CLICK_SHOPS).map(function(k){ return [esc(k), NUM(shop[k].n), NUM(shop[k].none)]; });
  var rest = names.slice(CLICK_SHOPS);
  if(rest.length){
    var n = 0, none = 0;
    rest.forEach(function(k){ n += shop[k].n; none += shop[k].none; });
    rows.push(['ほか' + rest.length + '店', NUM(n), NUM(none)]);
  }
  return '<div class="tables"><div><h3>ASP別</h3>' + t1 + '</div><div><h3>押した場所別</h3>' + t2 + '</div>' +
         (rows.length ? '<div><h3>店別</h3>' + table(['店', '回数', '<span style="white-space:nowrap">成果なし</span>'], rows) + '</div>' : '') + '</div>';
}

// 月ごとの金額（metrics_daily の source = 'affiliate'）。1行も無ければ空を返し、箱ごと出さない
var AMOUNT_ASP = [['rakuten','楽天'], ['vc','バリュー<wbr>コマース'], ['a8','A8']];
function amountTable(){
  var byMonth = Object.create(null), cols = AMOUNT_ASP.slice();
  (DATA.affiliate || []).forEach(function(r){
    var m = /^(.+)_(confirmed|pending)$/.exec(r.metric);
    if(!m) return;
    if(!cols.some(function(c){ return c[0] === m[1]; })) cols.push([m[1], esc(m[1])]);
    var month = r.day.slice(0, 7).replace('-', '/');
    var row = byMonth[month] || (byMonth[month] = { confirmed:Object.create(null), pending:Object.create(null) });
    row[m[2]][m[1]] = r.value;
  });
  var months = Object.keys(byMonth).sort().reverse();
  if(!months.length) return '';
  // 入れていない月の「—」と 0円は分けて見せる
  var cell = function(done, wait){
    return (done == null ? '—' : YEN(done)) + (wait ? '<br><span class="note">未確定 ' + YEN(wait) + '</span>' : '');
  };
  // スマホの幅では「未確定」と金額の間だけで折る。それでも入らない桁は、表の中で横に送る
  // 合計は、その時も見えているよう左に置く
  return '<div style="overflow-x:auto;word-break:keep-all">' + table(['月', '合計'].concat(cols.map(function(c){ return c[1]; })), months.map(function(k){
    var row = byMonth[k], done = null, wait = 0;
    var cells = cols.map(function(c){
      var d = row.confirmed[c[0]], w = row.pending[c[0]];
      if(d != null) done = (done || 0) + d;
      if(w != null) wait += w;
      return cell(d, w);
    });
    return [k, cell(done, wait)].concat(cells);
  })) + '</div>';
}

// ストアの順位（metrics_daily の source = 'rank'。0 は圏外）
function rankTables(days){
  var keys = Object.keys(DATA.series).filter(function(k){ return k.indexOf('rank_') === 0; });
  if(!keys.length) return '<div class="note">まだ記録がありません（次の0時半から）。</div>';
  var n = DATA.days.length;
  var at = function(k, back){ var v = (DATA.series[k] || [])[n - 1 - back]; return v == null ? null : v; };
  var show = function(v){ return v == null ? '—' : v === 0 ? '圏外' : v + '位'; };
  var move = function(now, before){
    if(!now || !before) return '';
    var d = before - now;
    return d > 0 ? ' <span style="color:#4ea87a">↑' + d + '</span>' : d < 0 ? ' <span style="color:#d06a6a">↓' + (-d) + '</span>' : '';
  };
  var i0 = Math.max(0, DATA.days.indexOf(days[0]));
  var best = function(k){
    var a = DATA.series[k] || [], b = null;
    for(var i = i0; i < a.length; i++){
      if(a[i] === 0 && b == null) b = 0;
      else if(a[i] && (!b || a[i] < b)) b = a[i];
    }
    return b;
  };
  var GROUPS = [['ios:', 'iPhone（App Storeの検索）'], ['play:', 'Android（Google Playの検索）'], ['ios_cat:', 'iPhone（カテゴリの無料ランキング）']];
  // 列が多いので、横に2つ並べず1つずつ全幅で出す
  return '<div class="tables" style="grid-template-columns:1fr">' + GROUPS.map(function(g){
    var ks = keys.filter(function(k){ return k.indexOf('rank_' + g[0]) === 0; });
    if(!ks.length) return '';
    return '<div><h3>' + g[1] + '</h3>' + table(['言葉', '今日', '前の日', '7日前', '30日前', '一番良い'], ks.map(function(k){
      var now = at(k, 0);
      var nw = function(t){ return '<span style="white-space:nowrap">' + t + '</span>'; };
      return [esc(k.slice(('rank_' + g[0]).length)), nw('<b>' + show(now) + '</b>' + move(now, at(k, 1))),
              nw(show(at(k, 1))), nw(show(at(k, 7)) + move(now, at(k, 7))), nw(show(at(k, 30))), nw(show(best(k)))];
    })) + '</div>';
  }).join('') + '</div>';
}

var FB_KIND = { bug:'バグ', improve:'改善してほしい', feature:'ほしい機能', other:'その他' };
var FB_SHOW = 5;
function fbList(){
  var rows = DATA.feedbacks || [];
  if(!rows.length) return '<div class="note">まだ届いていません。</div>';
  var item = function(r){
    var t = new Date(r.at);
    var when = (t.getMonth() + 1) + '/' + t.getDate() + ' ' + t.getHours() + ':' + ('0' + t.getMinutes()).slice(-2);
    var tags = r.kinds.map(function(k){ return '<span class="tag' + (k === 'bug' ? ' bug' : '') + '">' + esc(FB_KIND[k] || k) + '</span>'; }).join('');
    var meta = [r.name || '名前なし', r.platform, r.build && 'build ' + r.build, r.page].filter(Boolean).map(esc).join(' · ');
    return '<div class="fb"><div class="fb-h"><b>' + when + '</b>' + tags + '<span class="fb-m">' + meta + '</span></div>' +
           '<div class="fb-b">' + esc(r.body) + '</div></div>';
  };
  var head = rows.slice(0, FB_SHOW).map(item).join('');
  var rest = rows.slice(FB_SHOW);
  return head + (rest.length ? '<details><summary>残り' + rest.length + '件を見る</summary>' + rest.map(item).join('') + '</details>' : '');
}

function surveyBox(){
  var list = DATA.surveys || [];
  if(!list.length) return '<div class="note">まだ届いていません。</div>';
  var pct = function(n, d){ return d ? Math.round(n * 100 / d) + '%' : '-'; };
  var one = function(sv){
    var html = '<h3>' + esc(sv.id) + '（' + NUM(sv.n) + '人）</h3>';
    sv.questions.forEach(function(q){
      html += '<h4>' + esc(q.title) + '<span>答えた人 ' + NUM(q.answered) + '</span></h4>';
      if(q.nums && q.nums.length){
        var n = q.nums.length, pro = 0, det = 0, total = 0, dist = [0,0,0,0,0,0,0,0,0,0,0];
        q.nums.forEach(function(v){ total += v; if(v >= 9) pro++; else if(v <= 6) det++; if(v >= 0 && v <= 10) dist[v]++; });
        var nps = Math.round((pro - det) * 100 / n);
        html += '<div class="sv-nps"><span>NPS <b>' + (nps > 0 ? '+' : '') + nps + '</b></span><span>平均 <b>' + (total / n).toFixed(1) + '</b></span>' +
                '<span>9〜10 ' + pct(pro, n) + '・7〜8 ' + pct(n - pro - det, n) + '・0〜6 ' + pct(det, n) + '</span></div>';
        html += table(['点'].concat(dist.map(function(_, i){ return String(i); })), [['人数'].concat(dist.map(NUM))]);
      }
      var max = q.counts.length ? q.counts[0][1] : 1;
      q.counts.forEach(function(c){
        html += '<div class="sv-row"><span>' + esc(c[0]) + '</span><div class="sv-track"><div class="sv-bar" style="width:' + (c[1] * 100 / max) + '%"></div></div>' +
                '<span class="sv-n">' + NUM(c[1]) + '・' + pct(c[1], q.answered) + '</span></div>';
      });
    });
    if(sv.comments.length){
      html += '<details><summary>ひとこと（' + sv.comments.length + '件）</summary>' + sv.comments.map(function(c){
        var t = new Date(c.at);
        return '<div class="fb"><div class="fb-h"><b>' + (t.getMonth() + 1) + '/' + t.getDate() + '</b><span class="fb-m">' + esc(c.platform || '') + '</span></div>' +
               '<div class="fb-b">' + esc(c.text) + '</div></div>';
      }).join('') + '</details>';
    }
    return html;
  };
  var head = one(list[0]);
  var rest = list.slice(1);
  return '<div class="sv">' + head + (rest.length ? '<details><summary>前のアンケート（' + rest.length + '回）</summary>' + rest.map(one).join('') + '</details>' : '') + '</div>';
}

function slice(arr, n){ return n > 0 ? arr.slice(Math.max(0, arr.length - n)) : arr.slice(); }
function sum(a){ var t = 0; for(var i=0;i<a.length;i++){ if(a[i]!=null) t += a[i]; } return t; }
function last(a){ for(var i=a.length-1;i>=0;i--){ if(a[i]!=null) return a[i]; } return null; }
function mmdd(d){ return d.slice(5).replace('-','/'); }

function priceWatch(){
  var P = DATA.priceWatch, el = document.getElementById('pw');
  if(!P || !el) return;
  var w = P.watch, a = P.alerts, t = function(s){ if(!s) return '—'; var d = new Date(s); return (d.getMonth()+1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); };
  var parts = [];
  if(w){
    var shops = Object.keys(w.shops || {}).map(function(h){ var x = w.shops[h]; return h.replace(/^www\\./, '') + ' ' + x.ok + '/' + (x.ok + x.fail); }).join('・');
    parts.push('値段の見張り: プレミアムの♡ ' + (w.premium || 0) + '件（一番前に見たもの ' + (w.premiumOldestMin == null ? '—' : w.premiumOldestMin + '分前') + (w.premiumNever ? '・未確認 ' + w.premiumNever : '') + '）・ほか ' + (w.others || 0) + '件');
    parts.push('今日 ' + (w.events || 0) + '件見た・変化 ' + (w.changes || 0) + (shops ? '・取れた/見た ' + shops : '') + '・最後に取れた ' + t(w.lastSuccessAt) + (w.error ? '・エラー ' + w.error : ''));
  }
  if(a) parts.push('通知: 今日 ' + (a.alerts || 0) + '件・送った ' + (a.sent || 0) + '・失敗 ' + (a.failed || 0) + '・送り直し待ち ' + (P.pendingRetry || 0) + '・最後に送った ' + t(a.lastSentAt));
  el.textContent = parts.join('　');
}

function render(){
  priceWatch();
  var days = slice(DATA.days, RANGE);
  var S = {};
  for(var k in DATA.series){ S[k] = slice(DATA.series[k], RANGE); }

  var u = new Date(DATA.updatedAt);
  document.getElementById('meta').textContent =
    DATA.days[0] + ' 〜 ' + DATA.days[DATA.days.length-1] +
    '（全' + DATA.days.length + '日）　読み込み ' +
    u.getHours() + ':' + ('0' + u.getMinutes()).slice(-2);

  cards(S);

  var g = document.getElementById('grid');
  g.innerHTML = '';
  BOXES.forEach(function(b){
    var el = document.createElement('div');
    if(b.kind === 'table'){
      var inner = b.render(days);
      if(!inner) return;
      el.className = 'box full';
      el.innerHTML = '<h2>' + b.title + '</h2><div class="note">' + b.note + '</div>' + inner;
      g.appendChild(el);
      return;
    }
    el.className = 'box' + (b.keys.length > 1 ? ' full' : '');
    var keys = b.keys.map(function(s){
      return '<span><i style="background:' + s.c + '"></i>' + s.name + '</span>';
    }).join('');
    el.innerHTML = '<h2>' + b.title + '</h2><div class="note">' + b.note + '</div>' +
                   '<div class="keys">' + keys + '</div>' +
                   '<div class="read"></div><div class="svg"></div>';
    g.appendChild(el);
    draw(el, days, b, S);
  });
}

function cards(S){
  var d7  = function(k){ return sum(slice(S[k] || [], 7)); };
  var d30 = function(k){ return sum(slice(S[k] || [], 30)); };
  var ut  = S.users_total, pa = S.paid_active;

  function delta(arr, back){
    var now = last(arr);
    var before = arr.length > back ? arr[arr.length - 1 - back] : null;
    if(now == null || before == null) return '';
    var d = now - before;
    if(d === 0) return '<span>7日前と同じ</span>';
    var cls = d > 0 ? 'u' : 'w';
    return '<span class="' + cls + '">' + (d > 0 ? '+' : '') + NUM(d) + '</span> 7日前から';
  }

  var ue = S.users_engaged;
  var ni = last(DATA.series.installed_ios), nd = last(DATA.series.installed_android);
  var mrr = last(S.rc_mrr || []), rev = last(S.rc_revenue || []);
  var items = [
    ['アプリを入れた人', ni == null ? '—' : NUM((ni || 0) + (nd || 0)),
      'iPhone ' + (ni == null ? '—' : NUM(ni)) + ' / Android ' + (nd == null ? '取り込み待ち' : NUM(nd))],
    ['新規ダウンロード（直近7日）', NUM(d7('ios_first') + d7('play_installs')),
      'iPhone ' + NUM(d7('ios_first')) + ' / Android ' + NUM(d7('play_installs'))],
    ['LPの閲覧（直近7日）', NUM(d7('lp_page_views')),
      'ボタンを押した ' + NUM(d7('lp_download_clicks')) + '（' + pct(d7('lp_download_clicks'), d7('lp_page_views')) + '）'],
    ['実際に使った人', NUM(last(ue) || 0), delta(ue, 7)],
    ['有料会員', NUM(last(pa) || 0), delta(pa, 7)],
    ['動いた人（1日平均・7日）', NUM(d7('active_users') / 7), ''],
    ['AI費用（直近30日）', YEN(d30('ai_cost_jpy')), '1日あたり ' + YEN(d30('ai_cost_jpy') / 30)],
    ['継続収入（月あたり）', mrr == null ? '—' : USD(mrr),
      mrr == null ? '記録はこれから' : '約' + YEN(mrr * RATE) + '（1ドル' + RATE + '円で計算）'],
    ['売上（直近28日）', rev == null ? '—' : USD(rev),
      rev == null ? '記録はこれから' : '約' + YEN(rev * RATE)],
    ['新しく来た人（直近7日）', NUM(d7('acq_new_ios_app') + d7('acq_new_android_app') + d7('acq_new_web_phone') + d7('acq_new_web_pc') + d7('acq_new_unknown')),
      'アプリ ' + NUM(d7('acq_new_ios_app') + d7('acq_new_android_app')) + ' / Web ' + NUM(d7('acq_new_web_phone') + d7('acq_new_web_pc')) +
      '（テスト・ボット ' + NUM(d7('acq_new_test')) + ' は除く）'],
    ['のべ訪問端末', NUM(last(ut) || 0), 'Web・テスト・ボット含む・利用者数ではない']
  ];

  document.getElementById('cards').innerHTML = items.map(function(it){
    return '<div class="card"><div class="k">' + it[0] + '</div>' +
           '<div class="v">' + it[1] + '</div>' +
           '<div class="d">' + it[2] + '</div></div>';
  }).join('');
}

function draw(el, days, b, S){
  var W = 720, H = 190, PL = 58, PR = 12, PT = 12, PB = 26;
  var n = days.length;
  if(n === 0) return;

  var vals = [];
  b.keys.forEach(function(s){
    (S[s.k] || []).forEach(function(v){ if(v != null) vals.push(v); });
  });
  var hi = vals.length ? Math.max.apply(null, vals) : 1;
  var lo = 0;
  if(b.zero === false && vals.length){
    lo = Math.min.apply(null, vals);
    var pad = (hi - lo) * 0.12 || 1;
    lo = Math.max(0, lo - pad);
  }
  if(hi <= lo) hi = lo + 1;

  var iw = W - PL - PR, ih = H - PT - PB;
  var X = function(i){ return PL + (n <= 1 ? iw / 2 : iw * i / (n - 1)); };
  var Y = function(v){ return PT + ih * (1 - (v - lo) / (hi - lo)); };

  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img">';

  // 横の目盛り
  for(var t = 0; t <= 3; t++){
    var v = lo + (hi - lo) * t / 3, y = Y(v);
    svg += '<line x1="' + PL + '" y1="' + y + '" x2="' + (W - PR) + '" y2="' + y +
           '" stroke="#26262c" stroke-width="1" vector-effect="non-scaling-stroke"/>';
    svg += '<text x="' + (PL - 8) + '" y="' + (y + 4) + '" fill="#6b7178" font-size="11" ' +
           'text-anchor="end">' + b.fmt(v) + '</text>';
  }

  // 日付
  [0, Math.floor((n - 1) / 2), n - 1].forEach(function(i, k){
    if(i < 0 || (k === 1 && n < 4)) return;
    svg += '<text x="' + X(i) + '" y="' + (H - 8) + '" fill="#6b7178" font-size="11" ' +
           'text-anchor="' + (k === 0 ? 'start' : k === 2 ? 'end' : 'middle') + '">' +
           mmdd(days[i]) + '</text>';
  });

  b.keys.forEach(function(s, si){
    var a = S[s.k] || [];
    if(b.kind === 'bar'){
      var bw = Math.max(1, (iw / n) * 0.68 / b.keys.length);
      for(var i = 0; i < n; i++){
        if(a[i] == null || a[i] <= lo) continue;
        var h = Math.max(0.5, Y(lo) - Y(a[i]));
        var x = X(i) - (bw * b.keys.length) / 2 + bw * si;
        svg += '<rect x="' + x + '" y="' + Y(a[i]) + '" width="' + bw + '" height="' + h +
               '" fill="' + s.c + '" opacity="' + (si ? 0.6 : 0.85) + '"/>';
      }
    } else {
      var pts = [];
      for(var j = 0; j < n; j++){ if(a[j] != null) pts.push(X(j) + ',' + Y(a[j])); }
      if(!pts.length) return;
      if(si === 0){
        svg += '<polygon points="' + PL + ',' + Y(lo) + ' ' + pts.join(' ') + ' ' +
               X(n - 1) + ',' + Y(lo) + '" fill="' + s.c + '" opacity="0.10"/>';
      }
      svg += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + s.c +
             '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ' +
             'vector-effect="non-scaling-stroke"/>';
      var lv = last(a);
      if(lv != null){
        svg += '<circle cx="' + X(n - 1) + '" cy="' + Y(lv) + '" r="3" fill="' + s.c + '"/>';
      }
    }
  });

  svg += '<line class="cur" x1="0" y1="' + PT + '" x2="0" y2="' + (H - PB) +
         '" stroke="#eceef1" stroke-width="1" opacity="0" vector-effect="non-scaling-stroke"/>';
  svg += '<rect x="' + PL + '" y="0" width="' + iw + '" height="' + H +
         '" fill="transparent" class="hit"/></svg>';

  el.querySelector('.svg').innerHTML = svg;

  // なぞると日付と数字を出す
  var node = el.querySelector('svg');
  var read = el.querySelector('.read');
  var cur = node.querySelector('.cur');
  function show(ev){
    var r = node.getBoundingClientRect();
    var px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    var i = Math.round(((px / r.width) * W - PL) / (iw / Math.max(1, n - 1)));
    i = Math.min(n - 1, Math.max(0, i));
    cur.setAttribute('x1', X(i)); cur.setAttribute('x2', X(i));
    cur.setAttribute('opacity', '0.35');
    read.innerHTML = days[i] + '　' + b.keys.map(function(s){
      var v = (S[s.k] || [])[i];
      return s.name + ' <b>' + (v == null ? '—' : b.fmt(v)) + '</b>';
    }).join('　');
  }
  function hide(){ cur.setAttribute('opacity', '0'); read.innerHTML = ''; }
  node.addEventListener('mousemove', show);
  node.addEventListener('mouseleave', hide);
  node.addEventListener('touchmove', show, { passive: true });
  node.addEventListener('touchend', hide);
}

document.querySelectorAll('.range button').forEach(function(btn){
  btn.addEventListener('click', function(){
    document.querySelectorAll('.range button').forEach(function(b){ b.classList.remove('on'); });
    btn.classList.add('on');
    RANGE = Number(btn.dataset.d);
    render();
  });
});

render();
</script>
</body>
</html>`;
}

/** 投稿済みのグッズの手直し（/api/metrics?enrich=1）。下見 → 選ぶ → 書き込む。
 *  このページだけは画面から通信する（下見は1回で全件回すと時間切れになるので、12件ずつ呼ぶ）。
 *  予定のタイトルは利用者が書いたものなので、必ず textContent で入れる（HTMLとして解釈させない）。 */
export function enrichPage(): string {
  return HEAD + `<body>
<div class="wrap">
  <header>
    <div>
      <h1>投稿済みグッズの手直し</h1>
      <div class="meta">値段・在庫の取り直し／販売先・検索結果リンクの追加／リンクの名前／発売日・予約期間／画像を楽天・Yahoo! の商品画像に差し替え。下見では書き込みません</div>
      <div class="meta"><a href="/api/metrics" style="color:inherit">← ダッシュボード</a></div>
    </div>
    <div class="range">
      <button id="plan">下見を作る</button>
      <button id="nodate">日付の変更を外す</button>
      <button id="apply" disabled>書き込む</button>
    </div>
  </header>
  <div class="read" id="status"></div>
  <div id="list"></div>
  <div id="err"></div>
</div>
<style>
  .row{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:0 0 10px;display:flex;gap:12px}
  .row input{margin-top:5px;width:18px;height:18px;flex-shrink:0}
  .row .t{font-weight:700} .row .w{color:var(--dim);font-size:12px}
  .row ul{margin:6px 0 0;padding-left:18px;color:var(--sub);font-size:13px}
  .row .date{color:var(--warn)}
  .tag{display:inline-block;font-size:11px;padding:0 6px;border-radius:4px;background:var(--warn);color:#0e0e10;margin-left:6px}
  a{color:var(--accent)}
</style>
<script>
(function(){
  var proposals = [];
  var $ = function(id){ return document.getElementById(id); };
  function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function download(name, data){
    var a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  function render(){
    var list = $('list'); list.textContent = '';
    proposals.forEach(function(p, i){
      var row = el('label', 'row');
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = p.on; cb.onchange = function(){ p.on = cb.checked; count(); };
      var body = el('div');
      var t = el('div', 't', p.title); if (p.dateChange) t.appendChild(el('span', 'tag', '日付'));
      var w = el('div', 'w', p.work + ' ・ '); var link = el('a', null, '予定を開く'); link.href = 'https://fanhive.jp/item/' + encodeURIComponent(p.id); link.target = '_blank'; w.appendChild(link);
      var ul = el('ul'); p.notes.forEach(function(n){ ul.appendChild(el('li', /^(発売日|予約)/.test(n) ? 'date' : null, n)); });
      body.appendChild(t); body.appendChild(w); body.appendChild(ul);
      row.appendChild(cb); row.appendChild(body); list.appendChild(row);
    });
    count();
  }
  function count(){
    var n = proposals.filter(function(p){ return p.on; }).length;
    $('apply').disabled = !n; $('apply').textContent = n ? '選んだ' + n + '件を書き込む' : '書き込む';
  }
  $('plan').onclick = async function(){
    $('plan').disabled = true; proposals = []; render();
    var offset = 0, total = '?';
    try {
      while (offset != null) {
        $('status').textContent = '下見中… ' + offset + ' / ' + total + ' 件（1件あたり数秒かかります）';
        var r = await fetch('/api/metrics?enrich=plan&limit=12&offset=' + offset, {credentials:'same-origin'});
        if (!r.ok) throw new Error('下見に失敗しました (' + r.status + ')');
        var d = await r.json(); total = d.total;
        d.proposals.forEach(function(p){ p.on = true; proposals.push(p); });
        render(); offset = d.next;
      }
      $('status').textContent = '下見が終わりました。変更案 ' + proposals.length + ' 件（グッズ ' + total + ' 件中）。外したいものはチェックを外してください';
      download('enrich-plan-' + new Date().toISOString().slice(0,10) + '.json', proposals);
    } catch (e) { $('err').textContent = String(e && e.message || e); }
    $('plan').disabled = false;
  };
  $('nodate').onclick = function(){ proposals.forEach(function(p){ if (p.dateChange) p.on = false; }); render(); };
  $('apply').onclick = async function(){
    var chosen = proposals.filter(function(p){ return p.on; });
    if (!chosen.length || !confirm(chosen.length + '件の予定を書き換えます。よいですか？')) return;
    $('apply').disabled = true;
    var applied = 0, skipped = [], backup = [];
    try {
      for (var i = 0; i < chosen.length; i += 20) {
        $('status').textContent = '書き込み中… ' + i + ' / ' + chosen.length;
        var body = { changes: chosen.slice(i, i + 20).map(function(p){ return { id: p.id, hash: p.hash, set: p.set }; }) };
        var r = await fetch('/api/metrics?enrich=apply', {method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)});
        if (!r.ok) throw new Error('書き込みに失敗しました (' + r.status + ')');
        var d = await r.json(); applied += d.applied; skipped = skipped.concat(d.skipped); backup = backup.concat(d.backup);
      }
    } catch (e) { $('err').textContent = String(e && e.message || e); }
    // 書く前の値は必ず手元に残す（戻すとき用）
    download('enrich-backup-' + new Date().toISOString().slice(0,19).replace(/:/g,'') + '.json', backup);
    $('status').textContent = applied + '件を書き込みました。飛ばした ' + skipped.length + ' 件' + (skipped.length ? '：' + skipped.map(function(s){ return s.reason; }).filter(function(v, i, a){ return a.indexOf(v) === i; }).join('／') : '') + '。書く前の値は enrich-backup の JSON に保存しました';
    var done = {}; backup.forEach(function(b){ done[b.id] = true; });
    proposals = proposals.filter(function(p){ return !done[p.id]; }); render();
  };
})();
</script>
</body>
</html>`;
}
