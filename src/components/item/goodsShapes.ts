// 画像の無い予定に出す、グッズの形のシルエット（2026-12-19 メンバーの意見「グッズの形をデフォルメしたシルエットがあるとよい」）。
// 64×64 のマスクとして描く。白＝塗る・黒＝抜く（切り抜きの線・穴）・灰＝半分だけ塗る（透明なカプセルの上半分など）。
// 塗る色は使う側の currentColor（作品の色）。FanHive が描いた絵なので、権利の心配はない。
// キャラの形は特定の作品に似せない（丸い頭と胴だけ）。

const W = '#fff', K = '#000', G = '#8a8a8a';

/** 丸い頭と胴だけの、だれでもない人形。gap を付けると、まわりに抜きの線を引く（アクスタの板と絵の境目） */
const doll = (x: number, y: number, s: number, gap = 0) => {
  const head = `<circle cx="${x}" cy="${y}" r="${10 * s}"/>`;
  const body = `<rect x="${x - 10 * s}" y="${y + 9 * s}" width="${20 * s}" height="${16 * s}" rx="${6 * s}"/>`;
  return (gap ? `<g fill="${K}" stroke="${K}" stroke-width="${gap}">${head}${body}</g>` : '') + `<g fill="${W}">${head}${body}</g>`;
};

const heart = (x: number, y: number, s: number, fill: string) =>
  `<path transform="translate(${x} ${y}) scale(${s})" fill="${fill}" d="M0 7C-9 1-9-7-4.5-7.7C-2.3-8-.8-6.8 0-5.2C.8-6.8 2.3-8 4.5-7.7C9-7 9 1 0 7Z"/>`;

export const GOODS_SHAPES: Record<string, string> = {
  // 板（絵のまわりに透明な縁）＋土台
  アクスタ: `<rect x="15" y="5" width="34" height="45" rx="7" fill="${W}"/>${doll(32, 19, 1, 3)}<rect x="10" y="52" width="44" height="7" rx="3.5" fill="${W}"/><rect x="27" y="48" width="10" height="5" fill="${W}"/>`,
  // ふち＋ツヤ
  缶バッジ: `<circle cx="32" cy="32" r="25" fill="${W}"/><circle cx="32" cy="32" r="20.5" fill="none" stroke="${K}" stroke-width="2"/><path d="M19 27a14 14 0 0 1 8-8" fill="none" stroke="${K}" stroke-width="3.5" stroke-linecap="round"/>`,
  // 金具の輪＋つなぎ＋アクリルの札（穴と絵の縁）
  キーホルダー: `<circle cx="32" cy="10" r="7" fill="${W}"/><circle cx="32" cy="10" r="4" fill="${K}"/><rect x="30" y="15" width="4" height="9" rx="2" fill="${W}"/><path d="M32 23C44 23 51 31 51 41C51 51 42 59 32 59C22 59 13 51 13 41C13 31 20 23 32 23Z" fill="${W}"/><circle cx="32" cy="28" r="2.2" fill="${K}"/><g fill="${K}" stroke="${K}" stroke-width="3"><circle cx="32" cy="43" r="10"/></g><circle cx="32" cy="43" r="10" fill="${W}"/>`,
  // 耳つきの大きい頭・小さい胴と手・目
  ぬい: `<circle cx="17" cy="13" r="7" fill="${W}"/><circle cx="47" cy="13" r="7" fill="${W}"/><circle cx="17" cy="13" r="3" fill="${G}"/><circle cx="47" cy="13" r="3" fill="${G}"/><ellipse cx="32" cy="27" rx="21" ry="17" fill="${W}"/><rect x="19" y="38" width="26" height="20" rx="9" fill="${W}"/><ellipse cx="16" cy="47" rx="5.5" ry="4.5" fill="${W}"/><ellipse cx="48" cy="47" rx="5.5" ry="4.5" fill="${W}"/><circle cx="25" cy="29" r="2.4" fill="${K}"/><circle cx="39" cy="29" r="2.4" fill="${K}"/><path d="M23 44h18" stroke="${K}" stroke-width="1.6" stroke-linecap="round"/>`,
  // 少し傾いた引き札（ミシン目と切り欠き）
  くじ: `<g transform="rotate(-8 32 32)"><rect x="8" y="18" width="48" height="28" rx="3" fill="${W}"/><circle cx="41" cy="18" r="3" fill="${K}"/><circle cx="41" cy="46" r="3" fill="${K}"/><path d="M41 24v16" stroke="${K}" stroke-width="2" stroke-dasharray="2.5 2.5"/><rect x="14" y="25" width="19" height="3.2" rx="1.6" fill="${K}"/><rect x="14" y="31.5" width="12" height="3.2" rx="1.6" fill="${K}"/><circle cx="48.5" cy="32" r="3.2" fill="${K}"/></g>`,
  // カプセル（上は透明）
  ガチャ: `<path d="M10 32a22 22 0 0 1 44 0z" fill="${G}"/><path d="M10 32a22 22 0 0 0 44 0z" fill="${W}"/><rect x="9" y="30.5" width="46" height="3" fill="${K}"/><path d="M18 25a15 15 0 0 1 9-9" fill="none" stroke="${W}" stroke-width="3" stroke-linecap="round"/>`,
  // 窓のある箱と、中の人形
  プライズ: `<rect x="13" y="8" width="38" height="50" rx="3" fill="${W}"/><rect x="19" y="14" width="26" height="30" rx="2" fill="${K}"/><circle cx="32" cy="24" r="6" fill="${W}"/><path d="M25 44L27 33Q32 30 37 33L39 44Z" fill="${W}"/><rect x="19" y="48.5" width="16" height="3" rx="1.5" fill="${K}"/>`,
  // ひねった包み
  食玩: `<path d="M18 22L7 13L10 26L4 32L10 38L7 51L18 42Z" fill="${W}"/><path d="M46 22L57 13L54 26L60 32L54 38L57 51L46 42Z" fill="${W}"/><rect x="16" y="18" width="32" height="28" rx="11" fill="${W}"/><rect x="15.5" y="21" width="2" height="22" fill="${K}"/><rect x="46.5" y="21" width="2" height="22" fill="${K}"/><path d="M24 25q4-3 9-3" fill="none" stroke="${K}" stroke-width="2.6" stroke-linecap="round"/>`,
  // 丸い台座に立つ人形
  フィギュア: `<circle cx="32" cy="16" r="12" fill="${W}"/><path d="M24 29h16l4 18H20Z" fill="${W}" stroke="${W}" stroke-width="3" stroke-linejoin="round"/><circle cx="19" cy="36" r="4" fill="${W}"/><circle cx="45" cy="36" r="4" fill="${W}"/><ellipse cx="32" cy="55" rx="20" ry="5.5" fill="${W}"/>`,
  // めくれた角と、絵（ハート）
  ステッカー: `<path d="M14 10H50A4 4 0 0 1 54 14V40L40 54H14A4 4 0 0 1 10 50V14A4 4 0 0 1 14 10Z" fill="${W}"/><path d="M54 40L40 54L42.5 42.5Z" fill="${G}"/>${heart(30, 31, 1.5, K)}`,
  アパレル: `<path d="M23 9L12 13L5 25L13 30L18 27V56H46V27L51 30L59 25L52 13L41 9C39 14 36 16 32 16C28 16 25 14 23 9Z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/>`,
  // クリアファイル（透明な面・上の切り欠き・刷ってある人形）
  文房具: `<rect x="12" y="8" width="40" height="48" rx="2" fill="${G}"/><circle cx="32" cy="8" r="5" fill="${K}"/>${doll(32, 28, 0.9)}`,
  // 2枚重ねたカード（前の札に絵の窓と文字の線）
  カード: `<g transform="rotate(10 32 32)"><rect x="19" y="8" width="30" height="44" rx="4" fill="${G}"/></g><g transform="rotate(-6 32 32)"><rect x="14" y="11" width="30" height="44" rx="4" fill="${W}"/><rect x="18" y="15" width="22" height="24" rx="2" fill="${K}"/><circle cx="29" cy="25" r="5" fill="${W}"/><path d="M21 39Q29 29 37 39Z" fill="${W}"/><rect x="18" y="43" width="16" height="3" rx="1.5" fill="${K}"/><rect x="18" y="48" width="10" height="3" rx="1.5" fill="${K}"/></g>`,
  // ケースからのぞく円盤
  円盤: `<circle cx="40" cy="32" r="20" fill="${W}"/><circle cx="40" cy="32" r="9" fill="none" stroke="${K}" stroke-width="1.6"/><circle cx="40" cy="32" r="4" fill="${K}"/><rect x="5" y="9" width="34" height="46" rx="4" fill="${K}"/><rect x="7" y="11" width="30" height="42" rx="3" fill="${W}"/><rect x="11" y="11" width="2" height="42" fill="${K}"/>`,
  // 口紅
  コスメ: `<path d="M26 24V14Q26 11 29 10L38 6V24Z" fill="${W}"/><rect x="24" y="26" width="16" height="9" rx="1.5" fill="${W}"/><rect x="21" y="37" width="22" height="21" rx="3" fill="${W}"/>`,
  // スマホの背面（カメラ）
  ガジェット: `<rect x="17" y="5" width="30" height="54" rx="8" fill="${W}"/><rect x="21" y="9" width="12" height="18" rx="5" fill="${K}"/><circle cx="27" cy="14" r="3" fill="${W}"/><circle cx="27" cy="22" r="3" fill="${W}"/>${heart(32, 43, 1, K)}`,
  // マグカップ
  雑貨: `<circle cx="45" cy="36" r="10" fill="${W}"/><circle cx="45" cy="36" r="5.5" fill="${K}"/><rect x="10" y="20" width="32" height="36" rx="6" fill="${W}"/><path d="M20 15c-3-3 3-5 0-9M31 15c-3-3 3-5 0-9" fill="none" stroke="${W}" stroke-width="2.6" stroke-linecap="round"/>`,
  // 紙袋（グッズ全般・分からないとき）
  グッズ: `<path d="M23 22V18a9 9 0 0 1 18 0V22" fill="none" stroke="${W}" stroke-width="3.5" stroke-linecap="round"/><path d="M12 22H52L49 56H15Z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/>${heart(32, 38, 1.1, K)}`,
  // 単行本（背の折り目と題名の札）
  書籍: `<rect x="15" y="7" width="34" height="50" rx="3" fill="${W}"/><rect x="20" y="7" width="2" height="50" fill="${K}"/><rect x="27" y="14" width="16" height="9" rx="1.5" fill="${K}"/>`,
  // ペンライト
  イベント: `<rect x="25" y="4" width="14" height="34" rx="7" fill="${W}"/><rect x="26" y="40" width="12" height="20" rx="3" fill="${W}"/><rect x="30" y="45" width="4" height="6" rx="2" fill="${K}"/><path d="M17 12l-5-3M15 23H9M47 12l5-3M49 23h6" fill="none" stroke="${W}" stroke-width="2.8" stroke-linecap="round"/>`,
  // カチンコ
  'アニメ・映画': `<g transform="rotate(-14 9 24)"><rect x="9" y="13" width="46" height="9" rx="2" fill="${W}"/><path d="M19 13l-5 9M29 13l-5 9M39 13l-5 9M49 13l-5 9" stroke="${K}" stroke-width="3.5"/></g><rect x="9" y="26" width="46" height="30" rx="3" fill="${W}"/><path d="M19 26l-5 8M29 26l-5 8M39 26l-5 8M49 26l-5 8" stroke="${K}" stroke-width="3.5"/><rect x="9" y="34" width="46" height="2" fill="${K}"/>`,
  // コラボカフェの飲み物
  グルメ: `<path d="M36 16L40 4" stroke="${W}" stroke-width="4" stroke-linecap="round"/><rect x="16" y="16" width="32" height="7" rx="3" fill="${W}"/><path d="M19 25H45L41.5 58H22.5Z" fill="${W}"/><path d="M20.2 36H43.8L42.8 46H21.2Z" fill="${G}"/>`,
  // メガホン
  キャンペーン: `<path d="M12 26H20L44 12V52L20 38H12A3 3 0 0 1 9 35V29A3 3 0 0 1 12 26Z" fill="${W}"/><path d="M18 39L22 53H28L25 39Z" fill="${W}"/><rect x="19.5" y="26" width="2" height="12" fill="${K}"/><path d="M50 22l6-4M51 32h7M50 42l6 4" fill="none" stroke="${W}" stroke-width="2.8" stroke-linecap="round"/>`,
  // ケーキとろうそく
  誕生日: `<rect x="10" y="30" width="44" height="26" rx="4" fill="${W}"/><path d="M10 38q4 5 8 0t8 0t8 0t8 0t8 0t4 0" fill="none" stroke="${K}" stroke-width="2"/><rect x="20" y="18" width="3" height="10" rx="1" fill="${W}"/><rect x="30.5" y="18" width="3" height="10" rx="1" fill="${W}"/><rect x="41" y="18" width="3" height="10" rx="1" fill="${W}"/><ellipse cx="21.5" cy="13.5" rx="2.2" ry="3.2" fill="${W}"/><ellipse cx="32" cy="13.5" rx="2.2" ry="3.2" fill="${W}"/><ellipse cx="42.5" cy="13.5" rx="2.2" ry="3.2" fill="${W}"/>`,
};
