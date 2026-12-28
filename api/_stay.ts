// イベントの近くの宿（楽天トラベル）の行き先。search-product の ?stay= が使う。
// 画面から渡すのは都道府県と泊まる日だけ。行き先はここで組み立てる（好きなURLへ飛ばせる入口にしない・古い iOS にもサーバー側の直しが届く）。
// `_` で始まるので Vercel の関数には数えられない。

// 楽天トラベルの都道府県の記号（travel.rakuten.co.jp の検索欄の f_chu。2026-12-28 に確かめた）。
// ローマ字の書き方が独特なので（tiba・hukuoka・gihu など）、綴りを直さないこと
const PREF_CODES: Record<string, string> = {
  北海道: 'hokkaido', 青森: 'aomori', 岩手: 'iwate', 宮城: 'miyagi', 秋田: 'akita', 山形: 'yamagata', 福島: 'hukushima',
  茨城: 'ibaragi', 栃木: 'tochigi', 群馬: 'gunma', 埼玉: 'saitama', 千葉: 'tiba', 東京: 'tokyo', 神奈川: 'kanagawa',
  新潟: 'niigata', 富山: 'toyama', 石川: 'ishikawa', 福井: 'hukui', 山梨: 'yamanasi', 長野: 'nagano', 岐阜: 'gihu', 静岡: 'shizuoka', 愛知: 'aichi',
  三重: 'mie', 滋賀: 'shiga', 京都: 'kyoto', 大阪: 'osaka', 兵庫: 'hyogo', 奈良: 'nara', 和歌山: 'wakayama',
  鳥取: 'tottori', 島根: 'simane', 岡山: 'okayama', 広島: 'hiroshima', 山口: 'yamaguchi',
  徳島: 'tokushima', 香川: 'kagawa', 愛媛: 'ehime', 高知: 'kouchi',
  福岡: 'hukuoka', 佐賀: 'saga', 長崎: 'nagasaki', 熊本: 'kumamoto', 大分: 'ooita', 宮崎: 'miyazaki', 鹿児島: 'kagoshima', 沖縄: 'okinawa',
};

const DAY = 86400_000;
/** これより先の日は宿がまだ部屋を出していないことが多いので、日付を付けない */
const MAX_AHEAD_DAYS = 180;

/** 楽天トラベルの、その都道府県の宿の一覧。泊まる日（YYYY-MM-DD）が分かれば、その日から1泊で絞る。
 *  日付が無い・過ぎている・先すぎるときは都道府県だけ。都道府県が分からなければ楽天トラベルの入口 */
export function stayPage(prefecture: string, checkIn?: string, now = Date.now()): string {
  const code = Object.hasOwn(PREF_CODES, prefecture) ? PREF_CODES[prefecture] : undefined;
  if (!code) return 'https://travel.rakuten.co.jp/';
  const inMs = /^\d{4}-\d{2}-\d{2}$/.test(checkIn ?? '') ? Date.parse(`${checkIn}T00:00:00Z`) : NaN;
  const today = Date.parse(`${new Date(now + 9 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`); // 日本の今日
  const valid = !Number.isNaN(inMs) && new Date(inMs).toISOString().slice(0, 10) === checkIn && inMs >= today && inMs - today <= MAX_AHEAD_DAYS * DAY;
  if (!valid) return `https://travel.rakuten.co.jp/yado/${code}/`;
  const a = new Date(inMs), b = new Date(inMs + DAY);
  const q = new URLSearchParams({
    f_dai: 'japan', f_chu: code, f_shou: '', f_sai: '',
    f_nen1: String(a.getUTCFullYear()), f_tuki1: String(a.getUTCMonth() + 1), f_hi1: String(a.getUTCDate()),
    f_nen2: String(b.getUTCFullYear()), f_tuki2: String(b.getUTCMonth() + 1), f_hi2: String(b.getUTCDate()),
    f_otona_su: '1', f_heya_su: '1',
  });
  return `https://search.travel.rakuten.co.jp/ds/vacant/searchVacant?${q.toString()}`;
}
