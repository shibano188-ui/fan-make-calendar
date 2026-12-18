// 販路（events.offers の1件）の判定と代表価格。毎日の更新（refresh-offers）と、
// 投稿済みの予定の手直し（_enrich.ts）で共有する。_ で始まるので Vercel の関数には数えられない。

const AFFILIATE_HOSTS = ['px.a8.net', 'ck.jp.ap.valuecommerce.com', 'hb.afl.rakuten.co.jp'];
// 今も提携している A8 の a8mat（src/lib/affiliate.ts の A8.mat と同じ）。あみあみは 2026-12-08 に提携解除
const A8_MATS = [
  '4BEET3+3MDY9E+4ADS+60OXD', // アニメイト
  // 2026-12-14 提携: ゲーマーズ・プリンセスカフェ・ペンパレ・コレイズ・ホビーストック・AMNIBUS・ホビーサーチ・GK Store
  '4BIQIF+9IXP82+4AHY+60H7M', '4BIQIF+9N3QGI+4ZT2+5YJRM', '4BIQIF+ACPDGY+5ERO+5YJRM', '4BIQIF+DML78Y+4RNG+5YJRM',
  '4BIQIF+DZ3AYA+2ULW+60WN6', '4BIQIF+9Z0EK2+41ZK+60WN6', '4BIQIF+AXJJN6+24JA+5YJRM', '4BIQIF+D9HNXU+5T6U+5YJRM',
];
// 保存は素のURLのまま、表示時に src/lib/affiliate.ts が A8 で包む店（アニメイト以外は商品ページならどこでも包む）
const A8_WRAPPED_HOSTS = /(^|\.)(gamers\.co\.jp|pricafe\.shop|penguinparade\.jp|colleize\.com|hobbystock\.jp|amnibus\.com|1999\.co\.jp|store-gk\.com)$/;
export function hostOf(u: string): string { try { return new URL(u).host.toLowerCase(); } catch { return ''; } }
// src/lib/affiliate.ts の isAffiliateUrl と同じ判定（実際に成果識別子が乗ったURLか）。
export function isAffiliateUrl(u: string): boolean {
  const h = hostOf(u);
  if (!h) return false;
  // a8mat は「+」を含むので URLSearchParams（「+」を空白にする）を通さず生の文字列で比べる
  if (h === 'px.a8.net') return A8_MATS.includes(u.match(/[?&]a8mat=([^&#]+)/)?.[1] ?? '');
  if (AFFILIATE_HOSTS.includes(h)) return true;
  if (/(^|\.)amazon\.co\.jp$/.test(h)) { try { return new URL(u).searchParams.has('tag'); } catch { return false; } }
  return false;
}

// ECの検索・一覧ページ（商品が特定できないURL）。src/lib/affiliate.ts の isSearchPageUrl と同期を保つこと。
const SEARCH_PAGE_PATTERNS = [
  /animate-onlineshop\.jp\/(?:[^?]*\/)?(animetitle|products\/list)/i,
  /(^|\/\/)search\.rakuten\.co\.jp\//i,
  /shopping\.yahoo\.co\.jp\/search/i,
  /amazon\.co\.jp\/s\?/i,
  /amiami\.jp\/[^?]*\/search/i,
  /suruga-ya\.jp\/search/i,
];
export const isSearchPage = (u: string) => !!u && SEARCH_PAGE_PATTERNS.some((re) => re.test(u));

// fetchedAt は値段・在庫が取れた時刻。checkedAt は取りに行ったが取れなかった時刻（節目の取り直しが同じ窓で何度も叩かないための印。_boundary.ts）。
// stockAt は在庫だけを見た時刻（公式ストアの全商品の一覧から在庫を合わせたとき。_crawl.ts の syncShopStock）。値段は見ていないので fetchedAt は進めない
export interface OfferRow { retailer?: string; shop?: string; url: string; affiliateUrl?: string; hasAffiliate?: boolean; price?: number; fetchedAt?: string; checkedAt?: string; stockAt?: string; official?: boolean; isSet?: boolean; inStock?: boolean; stockLabel?: string; pinned?: boolean; label?: string; jan?: string; }
// 保存は素のURLでも、表示時に src/lib/affiliate.ts がA8に包む販路（アニメイトの商品ページ）。
// あみあみ（www.amiami.jp）も包んでいたが、2026-12-08 に提携解除。再提携したら戻す
// クライアントの primaryOffer は包んだ後のURLで判定するので、代表価格の選び方だけはこれも数えて揃える。
// isAff には入れない（楽天・Yahoo! を足して値段を比べる判定〈_enrich・バックフィル〉はそのまま）。
function wrapsToA8(u: string): boolean {
  try {
    const x = new URL(u);
    const h = x.host.toLowerCase();
    if (/(^|\.)animate(-onlineshop)?\.(co\.)?jp$/.test(h)) return /\/pd\/\d+/.test(x.pathname) || /^\d+$/.test(x.searchParams.get('product_id') ?? '');
    return A8_WRAPPED_HOSTS.test(h);
  } catch { return false; }
}
export const isAff = (o: OfferRow) => isAffiliateUrl(o.affiliateUrl || o.url) || isAffiliateUrl(o.url);
// src/lib/affiliate.ts の isOfficialOffer と同じ（公式店/公式通販か）。代表選びを揃える。
const OFFICIAL_BRANDS = ['あみあみ', '駿河屋', 'アニメイト', '楽天ブックス'];
export const isOfficial = (o: OfferRow) => !!o.official || OFFICIAL_BRANDS.some((b) => `${o.retailer ?? ''} ${o.shop ?? ''}`.includes(b));

/** 代表価格 = 在庫あり→単品→公式店→最安（クライアントの primaryOffer と揃える）。
 *  アフィ販路が無ければ全販路から選ぶ（アニメイト本店だけのグッズでも価格を出す）。
 *  検索・一覧ページは商品が特定できないので代表にしない（クライアントの primaryOffer と揃える）。
 *  リンクが取り消された予定では、代表に値段が無ければ null（値段なし）にする。今の events.price は
 *  取り消したリンクの値段のことがあり、残すと「リンクを直したのに間違った値段が出続ける」。 */
export function representativePrice(live: OfferRow[], current: number | null, hadRemoval: boolean): number | null {
  const products = live.filter((o) => !isSearchPage(o.url));
  const base = products.length ? products : live;
  const affOffers = base.filter((o) => isAff(o) || wrapsToA8(o.url));
  const rep = [...(affOffers.length ? affOffers : base)].sort((a, b) =>
    (Number(b.inStock !== false) - Number(a.inStock !== false)) ||
    (Number(!!a.isSet) - Number(!!b.isSet)) ||
    (Number(isOfficial(b)) - Number(isOfficial(a))) ||
    ((a.price ?? Infinity) - (b.price ?? Infinity)),
  )[0];
  return rep?.price ?? (hadRemoval ? null : current);
}
