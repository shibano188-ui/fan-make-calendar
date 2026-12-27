import { parseImageUrls } from './constants';
// 外部サイトの原寸画像を Vercel Image Optimization(/_vercel/image)経由で
// リサイズ・WebP変換・CDNキャッシュして配信する。転送量を大幅に減らし表示を速くする。
// 幅は vercel.json の images.sizes と一致させること。
export const OPT_WIDTHS = [192, 384, 640, 828] as const;
export type OptWidth = (typeof OPT_WIDTHS)[number];

export function optimizedImage(url: string, w: OptWidth): string {
  // 開発環境(vite dev)には /_vercel/image が無い。http画像は remotePatterns 対象外。
  if (import.meta.env.DEV || !url.startsWith('https://')) return url;
  return `/_vercel/image?url=${encodeURIComponent(url)}&w=${w}&q=75`;
}

// アニメイトの画像の square=1（正方形に引き伸ばす指定）を外す。A8 の規約で縦横比を変えられないため（2026-10-20）。
// 保存済みの image_url（1枚なら文字列、複数なら JSON 配列の文字列）にそのまま掛けられる。
export function unstretchImage<T extends string | null | undefined>(v: T): T {
  return (v ? v.replace(/&square=1(?=&|"|$)/g, '') : v) as T;
}

// ── 画面に出してよい画像（2026-12-09 柴野）─────────────────────────────
// App Store で「権利が怪しい」というレビューが続いたため、取ってきた画像は
// アフィリエイトで提携していて、規約で商品画像を使ってよい先のものだけを出す。
// それ以外（ムービック・カドカワ・X・Shopify のお店など）は「画像なし」として扱う。
// DB の image_url は消さない（提携が増えたらここに足せば、また出る）。
//   - Yahoo!ショッピング（バリューコマース・提携済み）
//   - 楽天市場（楽天アフィリエイト）
//   - アニメイト（A8・2026-10-20 承認。縦横比は変えない → unstretchImage。加工は不可 → まとめのステッカーには使わない）
//   - Anime Store.JP（バリューコマース・2026-12-12 提携。画像の使用は可）。画像は cdn.shopify.com なので、店の番号の付いた住所だけ
//   - eeo Store（バリューコマース・2026-12-12 提携。画像の使用・縮小は可、加工は不可 → まとめのステッカーには使わない）
//   - METALBOX（バリューコマース・2026-12-12 提携。MyLink の画像の使用・縮小は可）
//   - ホビーサーチ（A8・2026-12-14 提携。商品画像は可、アダルトフィギュアの画像は不可）。商品画像の置き場 /itbig…/ だけ
//   - プリンセスカフェ・GK Store（A8・2026-12-14 提携。問い合わせて 2026-12-15 に可。縦横比を変えずに縮小・店名を出して商品ページへリンク
//     → 加工はしない。まとめのステッカーには使わない）。MakeShop の商品画像の置き場 /<店>/itemimages/ だけ
//   - FanHive の置き場（Supabase。利用者が自分で上げた写真・誕生日のみんなの画像）
// 編集の画面（StaffEditPanel・PostNew）は parseImageUrls のまま。ここで絞ると、保存したときに画像が消える
const LICENSED_IMAGE_HOSTS: RegExp[] = [
  /\.yimg\.jp$/,
  /(^|\.)rakuten\.co\.jp$/, /(^|\.)r10s\.jp$/,
  /^tc-animate\.techorus-cdn\.com$/, /(^|\.)animate-onlineshop\.jp$/,
  /\.supabase\.co$/,
];

// 住所の頭で見る先（cdn.shopify.com はどの Shopify の店も同じなので、店ごとの置き場の番号で絞る）
const LICENSED_IMAGE_PREFIXES: string[] = [
  'https://cdn.shopify.com/s/files/1/0543/9605/9823/', // Anime Store.JP
  'https://eeo.today/store/101/html/upload/save_image/', // eeo Store
  'https://2xww3qjd.user.webaccel.jp/upload/save_image/', // METALBOX
  'https://www.1999.co.jp/itbig', // ホビーサーチ（itbig152/<番号>.jpg など）
  'https://makeshop-multi-images.akamaized.net/pricafe/itemimages/', // プリンセスカフェ
  'https://makeshop-multi-images.akamaized.net/gokurakuyu/itemimages/', // GK Store
];

// 規約で加工（切り抜き・飾り）が禁止の画像。縮小して並べるのはよいが、今月のまとめのステッカーにはしない
const NO_EDIT_IMAGE_PREFIXES: string[] = [
  'https://eeo.today/store/101/html/upload/save_image/', // eeo Store
  'https://makeshop-multi-images.akamaized.net/pricafe/itemimages/', // プリンセスカフェ（縮小だけの約束）
  'https://makeshop-multi-images.akamaized.net/gokurakuyu/itemimages/', // GK Store（同上）
];
// 同じ約束の先のうち、置き場がその店だけのもの（ホストで見る）
const NO_EDIT_IMAGE_HOSTS: RegExp[] = [
  /^tc-animate\.techorus-cdn\.com$/, /(^|\.)animate-onlineshop\.jp$/, // アニメイト（A8。縦横比を変えない縮小のみの約束）
];
export function isNoEditImage(url: string): boolean {
  if (NO_EDIT_IMAGE_PREFIXES.some((p) => url.startsWith(p))) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return NO_EDIT_IMAGE_HOSTS.some((re) => re.test(host));
  } catch { return false; }
}

/** 画面に出してよい画像か。http(s) で上のどれでもない画像は出さない（アプリの中の画像・data: はそのまま） */
export function isLicensedImage(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return LICENSED_IMAGE_HOSTS.some((re) => re.test(host)) || LICENSED_IMAGE_PREFIXES.some((p) => url.startsWith(p));
  } catch { return false; }
}

// 今使っている人（AuthContext が入れる）。自分が投稿した予定の画像は、提携先でなくても本人にだけ出す（2026-12-15 柴野）
let viewerId: string | null = null;
export const setImageViewer = (id: string | null) => { viewerId = id; };

/** 予定の画像のうち、画面に出してよいものだけ（表示用。編集には使わない）。
 *  authorId を渡すと、その予定を投稿した本人には投稿した画像（Xの画像など）もそのまま出す */
export function displayImageUrls(raw?: string | null, authorId?: string | null): string[] {
  const all = parseImageUrls(raw ?? undefined);
  return authorId && viewerId && authorId === viewerId ? all : all.filter(isLicensedImage);
}
