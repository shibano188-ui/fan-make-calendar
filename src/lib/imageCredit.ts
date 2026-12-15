// 予定の画像の出典（どこの画像か）。詳細画面の画像の下に「画像: ムービック」と出し、元のページへ飛べるようにする。
// App Store のレビューで「権利が怪しい」と言われたため、取ってきた先を見えるようにした（2026-12-06 柴野）

// 画像の住所 → お店・サイトの名前と、そのお店の商品ページの住所（飛び先にするリンクを選ぶため）。
// 2026-12 時点の本番で多い順に並べてある
const IMAGE_HOSTS: { img: RegExp; name: string; link?: RegExp }[] = [
  { img: /(^|\.)movic\.jp$/, name: 'ムービック' },
  { img: /^tc-animate\.techorus-cdn\.com$|(^|\.)animate(-onlineshop)?\.(co\.)?jp$/, name: 'アニメイト', link: /(^|\.)animate-onlineshop\.jp$/ },
  // Yahoo! のリンクはバリューコマースの住所に包まれていることがある
  { img: /\.yimg\.jp$/, name: 'Yahoo!ショッピング', link: /(^|\.)shopping\.yahoo\.co\.jp$|valuecommerce\.com$/ },
  { img: /(^|\.)rakuten\.co\.jp$/, name: '楽天市場', link: /(^|\.)rakuten\.co\.jp$/ },
  { img: /(^|\.)kadokawa\.co\.jp$/, name: 'カドカワストア' },
  { img: /(^|\.)collabo-cafe\.com$/, name: 'コラボカフェ' },
  { img: /^prcdn\.freetls\.fastly\.net$/, name: 'PR TIMES', link: /(^|\.)prtimes\.jp$/ },
  { img: /(^|\.)eeo\.today$/, name: 'eeo Store' },
  { img: /^2xww3qjd\.user\.webaccel\.jp$/, name: 'METALBOX', link: /(^|\.)metal-box\.jp$/ },
  { img: /(^|\.)1999\.co\.jp$/, name: 'ホビーサーチ' },
];

// Shopify の画像は cdn.shopify.com から来るので、リンク先のお店の名前を使う
const SHOP_HOSTS: [RegExp, string][] = [
  [/(^|\.)chiikawamarket\.jp$/, 'ちいかわマーケット'],
  [/(^|\.)jumpshop-benelic\.com$/, 'ジャンプショップ'],
  [/(^|\.)bsofficialstore\.com$/, 'BLACK STAR 公式ストア'],
  [/(^|\.)anime-store\.jp$/, 'Anime Store.JP'],
];

// MakeShop の画像は makeshop-multi-images.akamaized.net/<店のID>/itemimages/ に置かれるので、店のIDで名前と商品ページを決める
const MAKESHOP_SHOPS: [string, string, RegExp, string][] = [
  ['pricafe', 'プリンセスカフェ', /(^|\.)pricafe\.shop$/, 'https://www.pricafe.shop/'],
  ['gokurakuyu', 'GK Store', /(^|\.)store-gk\.com$/, 'https://www.store-gk.com/'],
];

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return null; } };
// サイトの単位。movic.jp / kadokawa.co.jp（co.jp などは3つ）。同じサイトのリンクを飛び先にする
const site = (host: string) => {
  const p = host.split('.');
  return p.slice(/^(co|or|ne|ac|go)$/.test(p[p.length - 2] ?? '') ? -3 : -2).join('.');
};
const bare = (host: string) => host.replace(/^www\./, '');

/** 画像1枚目の出典。links は予定のリンクと購入リンク（offers）の住所。
 *  ユーザーが上げた画像（Supabase）や住所が読めないものは null（出さない） */
export function imageCredit(imageUrl: string | undefined, links: string[], sourceUrl?: string): { label: string; href: string | null } | null {
  if (!imageUrl) return null;
  const host = hostOf(imageUrl);
  if (!host || host.endsWith('supabase.co')) return null;

  if (host === 'cdn.shopify.com') {
    const link = links.find((l) => hostOf(l));
    const lh = link ? hostOf(link)! : null;
    return lh ? { label: SHOP_HOSTS.find(([re]) => re.test(lh))?.[1] ?? bare(lh), href: link! } : null;
  }
  if (host === 'makeshop-multi-images.akamaized.net') {
    const shop = MAKESHOP_SHOPS.find(([id]) => imageUrl.startsWith(`https://${host}/${id}/`));
    if (!shop) return null;
    const link = links.find((l) => { const h = hostOf(l); return !!h && shop[2].test(h); });
    return { label: shop[1], href: link ?? shop[3] };
  }
  // X の画像は元のポストへ
  if (host.endsWith('twimg.com')) return { label: 'X', href: sourceUrl ?? null };

  const known = IMAGE_HOSTS.find((h) => h.img.test(host));
  const label = known?.name ?? bare(host);
  const same = links.find((l) => {
    const h = hostOf(l);
    return h && (site(h) === site(host) || (known?.link?.test(h) ?? false));
  });
  if (same) return { label, href: same };
  if (known?.name === 'アニメイト') return { label, href: 'https://www.animate-onlineshop.jp/' };
  // 画像の置き場（CDN）の入口は開いても意味がないので、飛び先なしにする
  if (/yimg|rakuten|fastly/.test(host)) return { label, href: null };
  return { label, href: `https://${host}/` };
}
