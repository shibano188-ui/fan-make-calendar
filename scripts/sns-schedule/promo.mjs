// SNS 画像のアプリの案内（予定表・直前ポストで共通の下の帯）と、「アプリ紹介」の1枚。
//
// 2026-12-02 柴野「X で反応が良い。キャッチコピー・機能の宣伝・アプリの画面・無料で iOS / Android で配信中を入れたい」:
//   - 下の帯は、キャッチコピー1行＋1行の説明＋「無料・iPhone・Android で配信中」にしぼる（前は機能を6つ並べていて読まれなかった）
//   - 帯は黒くしない（黒だと強すぎる・柴野）。作品の色をうすく敷く
//   - QR はやめた。X はスマホで見る人が多く、自分の画面の QR は読めない。代わりに「FanHive」で検索！
//   - キャッチコピーはインスタの動画（scripts/video）で考えたものを使う
//   - アプリの画面は予定の画像には入れず、別の1枚（アプリ紹介）にする。X は1つの投稿に4枚まで載るので、最後の1枚に付ける
//   - 動画の冒頭は画面が小さく、枠もつぶれて見えたので真似しない。画面は大きく、比率は撮ったまま
import fs from 'node:fs';

export const ICON = 'data:image/png;base64,' + fs.readFileSync('public/icon-512.png').toString('base64');
const ASSETS = 'scripts/sns-schedule/assets';
const YELLOW = '#ffc400';
/** アプリの色（作品の無いアプリ紹介はこれ） */
const APP = { name: '', color: '#e0a800' };

// 動画のキャッチコピー（scripts/video/opening.mjs・compose.mjs）
const LEAD = '予定、締切の通知、購入先';
/** アプリ紹介の大きな見出し。作品ごとに3つ作って、投稿する人が選ぶ（柴野 2026-12-02「別のキャッチコピーを使ってもいいかも」）。
 *  lead: 上の小さな1行（作品名の後ろに続く）。改行は自分で入れる（自動の折り返しだと「没頭し／てみない」で切れる） */
export const COPIES = {
  // 柴野 2026-12-02 これを本命に
  A: { lead: 'の予定、締切の通知、購入先、', catch: 'このアプリにまとめて、<br><em>好き</em>に没頭してみない？' },
  B: { lead: 'の予定、ぜんぶここに。', catch: '推しグッズの締切、<br>もう<em>見逃さない</em>。' },
  C: { lead: 'の新しい予定が、ホームに届く。', catch: '気になる予定は、<br><em>いいね</em>するだけ。' },
};
/** 下の帯の見出し。上の見出しが「〜みない？」なので、問いかけを重ねない（柴野 2026-12-02「？が上と下にあるとくどい」） */
const ASK = '推しの予定、見逃しゼロに。';
const SEARCH = 'App Store・Google Play で <b>「FanHive」</b> と検索！';

// ── 下の帯（予定表・直前ポストで共通。--work は呼ぶ側の画像が決める）──────────────
export const FOOT_CSS = `
    .foot { margin-top: 24px; background: color-mix(in srgb, var(--work) 9%, #fff); border: 2px solid color-mix(in srgb, var(--work) 30%, #fff);
      border-radius: 24px; padding: 18px 24px; display: grid; grid-template-columns: auto minmax(0, 1fr) 176px; column-gap: 20px; align-items: center; }
    .foot .fi { width: 76px; height: 76px; border-radius: 18px; }
    .foot .fc { font-size: 34px; font-weight: 900; line-height: 1.25; }
    .foot .fs { font-size: 20px; font-weight: 700; color: #3a3a3c; margin-top: 4px; line-height: 1.45; }
    .foot .fb { text-align: center; }
    .foot .free { display: inline-block; background: ${YELLOW}; color: #1d1d1f; font-size: 30px; font-weight: 900; line-height: 1; padding: 9px 18px 10px; border-radius: 999px; }
    .foot .os { font-size: 17px; font-weight: 800; margin-top: 7px; line-height: 1.3; white-space: nowrap; }
    .fd { margin-top: 10px; font-size: 21px; font-weight: 700; color: #3a3a3c; }
    .fd b { font-weight: 900; color: #1d1d1f; }
    .note { font-size: 14px; color: #8e8e93; margin-top: 4px; }`;

/** credit: 画像の出どころ（画像なしの版は null） */
export const footHtml = (credit = null) => `<div class="foot">
      <img class="fi" src="${ICON}">
      <div><div class="fc">${ASK}</div><div class="fs">${LEAD}を、ぜんぶ1つのアプリに。</div></div>
      <div class="fb"><div class="free">無料</div><div class="os">iPhone・Android<br>で配信中</div></div>
    </div>
    <div class="fd">${SEARCH}</div>
    <div class="note">発売日・価格は変わることがあります。購入前に公式の情報をご確認ください</div>${credit ? `<div class="note">画像：${credit}より</div>` : ''}`;

// ── アプリ紹介の1枚（1080x1350）──────────────────────────────
/** 撮った画面。作品ごとの画面（assets/<作品名>/）があればそれ、無ければ共通（assets/） */
function shot(work, name) {
  const own = work?.name && `${ASSETS}/${work.name}/app-${name}.jpg`;
  const file = own && fs.existsSync(own) ? own : `${ASSETS}/app-${name}.jpg`;
  return 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64');
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** work: works.mjs の1作品（省くとアプリ全体の紹介）。予定の数は載せない（柴野 2026-12-02）
 *  画面は2つを大きく並べ、下を帯で切る（全体を入れると小さくなるので、上の大事なところだけ見せる）。
 *  枠は幅だけ決めて、高さは画像の比率のまま（押しつぶさない） */
export function promoHtml(work = APP, copy = COPIES.A) {
  const phone = (name, label) => `<div class="ph">
      <div class="pl">${label}</div>
      <div class="frame"><img src="${shot(work, name)}"></div>
    </div>`;
  const head = work.name
    ? `<div class="wk" style="${work.title}">${esc(work.name)}</div><div class="lead">${copy.lead}</div>`
    : `<div class="lead">${copy.lead.replace(/^の/, '')}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;600;700;800;900&display=block">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    :root { --work: ${work.color}; }
    body { width: 1080px; height: 1350px; overflow: hidden; background: #fffdf7; color: #1d1d1f; border-top: 18px solid var(--work);
      font-family: "Noto Sans JP", sans-serif; display: flex; flex-direction: column; }
    .top { padding: 34px 64px 0; }
    .head { display: flex; align-items: baseline; flex-wrap: wrap; column-gap: 4px; }
    .wk { font-size: 50px; font-weight: 900; line-height: 1.25; padding: 2px 6px 2px 0; }
    .lead { font-size: 34px; font-weight: 800; color: #3a3a3c; }
    .catch { margin-top: 8px; font-size: 72px; font-weight: 900; line-height: 1.22; letter-spacing: -.01em; }
    .catch em { font-style: normal; color: var(--work); }
    .phones { flex: 1; min-height: 0; margin-top: 28px; padding: 0 64px; display: flex; gap: 40px; justify-content: center; overflow: hidden; }
    .ph { width: 416px; }
    .pl { font-size: 27px; font-weight: 900; text-align: center; margin-bottom: 14px; }
    .frame { background: #2c2c2e; border-radius: 52px 52px 0 0; padding: 12px 12px 0; }
    .frame img { display: block; width: 100%; height: auto; border-radius: 40px 40px 0 0; }
    .bottom { background: color-mix(in srgb, var(--work) 10%, #fff); border-top: 3px solid color-mix(in srgb, var(--work) 35%, #fff);
      padding: 24px 64px 28px; display: grid; grid-template-columns: auto 1fr auto; align-items: center; column-gap: 22px; }
    .bottom .fi { width: 92px; height: 92px; border-radius: 21px; }
    .ask { font-size: 38px; font-weight: 900; }
    .dl { font-size: 22px; font-weight: 700; color: #3a3a3c; margin-top: 4px; }
    .dl b { color: #1d1d1f; font-weight: 900; }
    .fb { text-align: center; }
    .free { display: inline-block; background: ${YELLOW}; color: #1d1d1f; font-size: 42px; font-weight: 900; line-height: 1; padding: 11px 26px 13px; border-radius: 999px; }
    .os { font-size: 21px; font-weight: 800; margin-top: 9px; line-height: 1.3; white-space: nowrap; }
  </style></head><body>
    <div class="top">
      <div class="head">${head}</div>
      <div class="catch">${copy.catch}</div>
    </div>
    <div class="phones">
      ${phone('home', '新しい予定は、ホームに届く')}
      ${phone('board', 'いいねした予定が、ぜんぶここに')}
    </div>
    <div class="bottom">
      <img class="fi" src="${ICON}">
      <div><div class="ask">${ASK}</div><div class="dl">${SEARCH}</div></div>
      <div class="fb"><div class="free">無料</div><div class="os">iPhone・Android<br>で配信中</div></div>
    </div>
  </body></html>`;
}
