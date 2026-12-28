// ドメイン別アフィリンク変換器（ピボットの収益コア）。
// 役割: 購入URLの販路を判定し、(1)アフィ対応なら自分のアフィリンク化、(2)非対応はB2B送客対象として扱う。
// ASPアカウント取得後、AFFILIATE_TAGS にIDを入れるだけで本物のアフィリンクになる（config駆動）。
import type { CalendarEvent, Offer } from '../types';

// 取得後に値を入れる。空のうちは「販路は判定するがタグ未付与」（リンク自体は機能する）。
export const AFFILIATE_TAGS = {
  amazon: '',        // Amazonアソシエイト: ?tag=xxxx-22
  rakutenId: '',     // 楽天アフィリエイトID（本来はAPIで生成、暫定でID付与）
} as const;

// バリューコマース。sid=サイトID / pid=広告素材ID。どちらも公開リンクに現れる値なので秘匿不要。
// LinkSwitch(index.html)は <a> クリックしか変換しないため、window.open や ics 書き出しの導線は
// ここで明示的に変換する。既にVC経由のURL（Yahoo!商品検索APIの返り値等）は二重変換しない。
const VC_HOST = 'ck.jp.ap.valuecommerce.com';
export const VC = {
  sid: '3776607',
  pid: {
    yahoo: '892664375',   // Yahoo!ショッピング（提携済み）
    animestore: '892773194', // Anime Store.JP（コラボカフェ・2026-12-12 提携。MyLink の pid）
    eeo: '892773503',        // eeo Store（A3・2026-12-12 提携。MyLink の pid）
    metalbox: '892773505',   // METALBOX（2026-12-12 提携。MyLink の pid）
    // SuperGroupies（2026-12-18 提携）。pid はまだ取っていない。バリューコマースの MyLink で出る pid を入れると包み始める
    // （空の間は素のURLのまま）
    supergroupies: '' as string,
  },
} as const;

function vcLink(url: string, pid: string): string {
  if (!pid || hostOf(url) === VC_HOST) return url;
  return `https://${VC_HOST}/servlet/referral?sid=${VC.sid}&pid=${pid}&vc_url=${encodeURIComponent(url)}`;
}

// A8.net。a8mat=広告主ごとのマテリアルID（公開リンクに現れる値なので秘匿不要）。
// 商品ページへのディープリンクは a8ejpredirect に遷移先を渡す（広告主が「リンク先URL変更」を
// 許可している場合のみ成果計測される）。mat が空のうちは素のURLのまま（リンクは機能する）。
const A8_HOST = 'px.a8.net';
export const A8 = {
  mat: {
    // あみあみ: 2026-07-24 承認 → 2026-12-08 提携解除（PR表記・広告掲載URLの提出が確認できなかったため）。
    // 再提携したら '4B86H3+BBTY5U+NA2+614CY' に戻す（素材を作り直して値が変わっていないか A8 で確かめる）
    amiami: '' as string,
    animate: '4BEET3+3MDY9E+4ADS+60OXD', // アニメイト: 2026-10-20 承認
    // 2026-12-14 提携（どれも「商品リンクの飛び先は店のサイト内」＝商品ページに飛ばしてよい）。値はテキスト素材の a8mat
    gamers: '4BIQIF+9IXP82+4AHY+60H7M',      // ゲーマーズ
    pricafe: '4BIQIF+9N3QGI+4ZT2+5YJRM',     // プリンセスカフェショップ
    penpare: '4BIQIF+ACPDGY+5ERO+5YJRM',     // ペンパレ
    colleize: '4BIQIF+DML78Y+4RNG+5YJRM',    // コレイズ
    hobbystock: '4BIQIF+DZ3AYA+2ULW+60WN6',  // ホビーストック（アダルト商品へのリンクは不可）
    amnibus: '4BIQIF+9Z0EK2+41ZK+60WN6',     // AMNIBUS
    hobbysearch: '4BIQIF+AXJJN6+24JA+5YJRM', // ホビーサーチ
    gkstore: '4BIQIF+D9HNXU+5T6U+5YJRM',     // GK Store
  },
} as const;

/** 今も提携している A8 の a8mat か。提携が切れたプログラムのリンクは、成果が付かないうえ
 *  A8 の「終了しました」のページに飛ぶことがあるので、包みを外して元の商品ページにする */
const activeA8Mat = (mat: string | null) => !!mat && Object.values(A8.mat).includes(mat);
/** リンクの a8mat。URLSearchParams は「+」を空白にしてしまうので、生の文字列から読む */
const a8matOf = (url: string) => url.match(/[?&]a8mat=([^&#]+)/)?.[1] ?? null;

/** 提携が切れた A8 のリンク（保存済みの affiliateUrl など）なら、中の商品ページのURLを返す。あみあみの affid=fc も外す */
function unwrapEndedA8(url: string): string {
  try {
    const u = new URL(url);
    if (u.host.toLowerCase() !== A8_HOST || activeA8Mat(a8matOf(url))) return url;
    const to = new URL(u.searchParams.get('a8ejpredirect') ?? '');
    to.searchParams.delete('affid');
    return to.toString();
  } catch { return url; }
}

// アニメイトは A8 の指定で、商品番号を affland.php に渡す形でしか成果が付かない（lurl はエンコードしない）。
// 商品番号が取れない検索・一覧ページはトップへ飛ばされるので変換しない。
function animateLink(url: string, u: URL): string {
  const id = u.pathname.match(/\/pd\/(\d+)/)?.[1] ?? u.searchParams.get('product_id');
  if (!id || !/^\d+$/.test(id)) return url;
  const land = `https://www.animate-onlineshop.jp/affiliate/affland.php?company_id=30000&lurl=https://www.animate-onlineshop.jp/products/detail.php?product_id=${id}&lstid=AMAUTOTRACK`;
  return a8Link(land, A8.mat.animate);
}

// あみあみは A8 の指定で、www.amiami.jp 内のURLに affid=fc を付けたときだけ成果が付く。
function amiamiLink(url: string, u: URL): string {
  if (!A8.mat.amiami || u.host.toLowerCase() !== 'www.amiami.jp') return url;
  u.searchParams.set('affid', 'fc');
  return a8Link(u.toString(), A8.mat.amiami);
}

function a8Link(url: string, mat: string): string {
  if (!mat || hostOf(url) === A8_HOST) return url;
  return `https://${A8_HOST}/svt/ejp?a8mat=${mat}&a8ejpredirect=${encodeURIComponent(url)}`;
}

type RetailerKind = 'affiliate' | 'b2b' | 'none';

interface Rule {
  name: string;
  kind: RetailerKind;
  test: (host: string) => boolean;
  wrap?: (url: string, u: URL) => string;
}

// アフィ対応の店（既存ASPに乗るだけ・LinkSwitch/タグで成果計測）
const RULES: Rule[] = [
  {
    name: 'Amazon', kind: 'affiliate',
    test: (h) => /(^|\.)amazon\.co\.jp$/.test(h) || /(^|\.)amzn\.(to|asia)$/.test(h),
    wrap: (url, u) => {
      if (!AFFILIATE_TAGS.amazon) return url;
      u.searchParams.set('tag', AFFILIATE_TAGS.amazon);
      return u.toString();
    },
  },
  // 楽天: 正式にはAPIでアフィURL生成。暫定はそのまま（LinkSwitch相当は後段）
  { name: '楽天', kind: 'affiliate', test: (h) => /(^|\.)rakuten\.co\.jp$/.test(h) || /(^|\.)r10\.to$/.test(h) },
  // アニメイト: A8（2026-10-20 承認）。商品ページだけ変換する
  { name: 'アニメイト', kind: 'affiliate', test: (h) => /(^|\.)animate(-onlineshop)?\.(co\.)?jp$/.test(h), wrap: animateLink },
  { name: 'あみあみ', kind: 'affiliate', test: (h) => /(^|\.)amiami\.(com|jp)$/.test(h), wrap: amiamiLink },
  { name: 'ゲーマーズ', kind: 'affiliate', test: (h) => /(^|\.)gamers\.co\.jp$/.test(h), wrap: (url) => a8Link(url, A8.mat.gamers) },
  { name: 'プリンセスカフェ', kind: 'affiliate', test: (h) => /(^|\.)pricafe\.shop$/.test(h), wrap: (url) => a8Link(url, A8.mat.pricafe) },
  { name: 'ペンパレ', kind: 'affiliate', test: (h) => /(^|\.)penguinparade\.jp$/.test(h), wrap: (url) => a8Link(url, A8.mat.penpare) },
  { name: 'コレイズ', kind: 'affiliate', test: (h) => /(^|\.)colleize\.com$/.test(h), wrap: (url) => a8Link(url, A8.mat.colleize) },
  { name: 'ホビーストック', kind: 'affiliate', test: (h) => /(^|\.)hobbystock\.jp$/.test(h), wrap: (url) => a8Link(url, A8.mat.hobbystock) },
  { name: 'AMNIBUS', kind: 'affiliate', test: (h) => /(^|\.)amnibus\.com$/.test(h), wrap: (url) => a8Link(url, A8.mat.amnibus) },
  { name: 'ホビーサーチ', kind: 'affiliate', test: (h) => /(^|\.)1999\.co\.jp$/.test(h), wrap: (url) => a8Link(url, A8.mat.hobbysearch) },
  { name: 'GK Store', kind: 'affiliate', test: (h) => /(^|\.)store-gk\.com$/.test(h), wrap: (url) => a8Link(url, A8.mat.gkstore) },
  { name: 'Anime Store.JP', kind: 'affiliate', test: (h) => /(^|\.)anime-store\.jp$/.test(h), wrap: (url) => vcLink(url, VC.pid.animestore) },
  { name: 'eeo Store', kind: 'affiliate', test: (h) => /(^|\.)eeo\.today$/.test(h), wrap: (url) => vcLink(url, VC.pid.eeo) },
  { name: 'METALBOX', kind: 'affiliate', test: (h) => /(^|\.)metal-box\.jp$/.test(h), wrap: (url) => vcLink(url, VC.pid.metalbox) },
  { name: 'SuperGroupies', kind: 'affiliate', test: (h) => /(^|\.)super-groupies\.com$/.test(h), wrap: (url) => vcLink(url, VC.pid.supergroupies) },
  { name: 'Yahoo!ショッピング', kind: 'affiliate', test: (h) => /(^|\.)shopping\.yahoo\.co\.jp$/.test(h) || /(^|\.)store\.shopping\.yahoo\.co\.jp$/.test(h), wrap: (url) => vcLink(url, VC.pid.yahoo) },
  // 駿河屋: 直リンク(suruga-ya.jp)はASP案件が無く成果なし。楽天/Yahoo!の駿河屋公式店経由(別ホスト)なら計上される。
  { name: '駿河屋', kind: 'affiliate', test: (h) => /(^|\.)suruga-ya\.jp$/.test(h) },

  // アフィ非対応＝B2B送客対象（メーカー直販・くじ・公式通販・チケット等）。
  // チケット系(ぴあ/イープラス/ローチケ)はアフィリエイトプログラムが無いため b2b に統一。
  { name: 'チケットぴあ', kind: 'b2b', test: (h) => /(^|\.)t\.pia\.jp$/.test(h) || /(^|\.)pia\.jp$/.test(h) },
  { name: 'ムービック', kind: 'b2b', test: (h) => /(^|\.)movic\.jp$/.test(h) },
  { name: 'プレミアムバンダイ', kind: 'b2b', test: (h) => /(^|\.)p-bandai\.jp$/.test(h) || /(^|\.)premiumbandai/.test(h) },
  { name: 'イープラス', kind: 'b2b', test: (h) => /(^|\.)eplus\.jp$/.test(h) },
  { name: 'ローチケ', kind: 'b2b', test: (h) => /(^|\.)l-tike\.com$/.test(h) },
];

function hostOf(url: string): string {
  try { return new URL(url).host.toLowerCase(); } catch { return ''; }
}

// 「実際に自分のアフィリエイト識別子が乗っているURLか」を判定する。
// hasAffiliate をこれで導出することで、未提携/タグ未設定の販路（アニメイト・駿河屋直・Amazonタグ空・
// チケット系）を primaryOffer が誤って代表に選ばない＝稼げない販路を優先しない。
const AFFILIATE_HOSTS = [A8_HOST, VC_HOST, 'hb.afl.rakuten.co.jp'];
export function isAffiliateUrl(url: string): boolean {
  const h = hostOf(url);
  if (!h) return false;
  // A8 は今も提携しているプログラムのリンクだけ（提携が切れたあみあみのリンクは成果が付かない）
  if (h === A8_HOST) return activeA8Mat(a8matOf(url));
  if (AFFILIATE_HOSTS.includes(h)) return true;
  // Amazon はアソシエイトタグ(AFFILIATE_TAGS.amazon)が付いていれば成果が付く
  if (/(^|\.)amazon\.co\.jp$/.test(h)) {
    try { return new URL(url).searchParams.has('tag'); } catch { return false; }
  }
  return false;
}

// 「購入リンクとして扱ってはいけない」ドメイン。
// Xのまとめアカウントが貼るリンクはまとめ記事・ニュース記事・SNSで、購入導線ではないのに
// AIが link として拾ってしまう。販路として保存すると詳細ページの購入リンクがノイズだらけになるため弾く。
// api/parse-event.ts の NOISE_LINK_HOSTS と同期を保つこと。
const NOISE_LINK_PATTERNS: RegExp[] = [
  // まとめ・キュレーション
  /(^|\.)togetter\.com$/, /(^|\.)matomedane\.jp$/, /(^|\.)matomame\.jp$/, /(^|\.)curazy\.com$/,
  /(^|\.)blog\.jp$/, /(^|\.)livedoor\.(jp|biz)$/, /(^|\.)blog\.fc2\.com$/, /(^|\.)seesaa\.net$/,
  /(^|\.)(alfalfalfa|hamusoku|jin115|yaraon-blog|esuteru|otakomu|anihatsu|animanch|nijimen)\.(com|jp|net)$/,
  /(^|\.)(open2ch|5ch)\.net$/,
  // ニュース・情報サイト（情報源ではあるが購入先ではない）
  /(^|\.)natalie\.mu$/, /(^|\.)prtimes\.jp$/, /(^|\.)animeanime\.jp$/, /(^|\.)moca-news\.net$/,
  /(^|\.)akiba-souken\.com$/, /(^|\.)itmedia\.co\.jp$/, /(^|\.)famitsu\.com$/, /(^|\.)4gamer\.net$/,
  /(^|\.)dengekionline\.com$/, /(^|\.)impress\.co\.jp$/, /(^|\.)news\.yahoo\.co\.jp$/,
  // SNS・リンクまとめ
  /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|threads\.net)$/,
  /(^|\.)(lit\.link|linktr\.ee|lnky\.jp|potofu\.me)$/,
];

/** 購入リンクにすべきでない（まとめ・ニュース・SNS）URLか。 */
export function isNoiseLink(url: string): boolean {
  const h = hostOf(url);
  if (!h) return false;
  return NOISE_LINK_PATTERNS.some((re) => re.test(h));
}

// 購入リンクではなく「ソース（どこで知ったか）」として受け取るURL。
// まとめ・ニュース・SNS に加えて X のポストを含む。ユーザーが同じ入力欄に貼るリンクは
// 買えるページとソースが混ざるので、明らかに買えないものだけをソースに回す
// （知らない店＝公式通販のこともあるので、従来どおり購入リンクとして扱う）。
// 本式のソースの持ち方（1予定に何件もぶら下げる）は E1 で作る。
export function isSourceOnlyLink(url: string): boolean {
  const h = hostOf(url);
  if (!h) return false;
  if (/(^|\.)(x\.com|twitter\.com|t\.co)$/.test(h)) return true;
  return isNoiseLink(url);
}

// ECサイトの「検索結果・作品一覧」ページ。ドメインは正しい販路なのに商品が特定できないURL。
// Xのまとめアカウントがアニメイトの検索リンクを貼ることがあり、AIが link として拾って保存されている
// （2026-07-25 実測5件・いずれも価格も在庫も取れない）。商品ページではないので:
//   - 代表販路(primaryOffer)に選ばない＝この価格・在庫でアイテムを代表させない
//   - 毎日Cronの更新対象に数えない（何度検索しても商品が特定できず、予算を無駄に使う）
//   - 表示では「（検索）」と明示して商品ページと区別する
// 対象URLは searchProduct.ts の retailerSearchUrls（＝「各店で探す」で開く検索ページ）と同じ形。
// api/refresh-offers.ts の isSearchPage と同期を保つこと。
const SEARCH_PAGE_PATTERNS: RegExp[] = [
  // 作品内検索 /sphone/animetitle/?kw= と検索結果 /products/list.php?smt=（sphone有無どちらも）
  /animate-onlineshop\.jp\/(?:[^?]*\/)?(animetitle|products\/list)/i,
  /(^|\/\/)search\.rakuten\.co\.jp\//i,
  /shopping\.yahoo\.co\.jp\/search/i,
  /amazon\.co\.jp\/s\?/i,
  /amiami\.jp\/[^?]*\/search/i,
  /suruga-ya\.jp\/search/i,
];

/** 商品ページではなく検索・一覧ページのURLか（販路としては不完全）。 */
/** 値段の比べ（本人要望・2026-09-27）。同じ商品を2つ以上の店で売っているとき、一番安い購入リンクのURL。
 *  種類違いが並ぶ予定（名前付きのリンク）は商品ごとに値段が違うだけなので比べない。
 *  売り切れ・セット・検索ページ・値段の無いリンクは除く。比べる相手が無ければ null */
export function cheapestOfferUrl(offers: Offer[]): string | null {
  if (offers.some((o) => o.label && o.label !== '検索結果')) return null;
  const priced = offers.filter((o) => !isSearchPageUrl(o.url) && !o.isSet && o.inStock !== false && typeof o.price === 'number' && o.price > 0);
  if (new Set(priced.map((o) => o.retailer ?? o.url)).size < 2) return null;
  const min = Math.min(...priced.map((o) => o.price!));
  const top = priced.filter((o) => o.price === min);
  return top.length === priced.length ? null : top[0].url; // 全部同じ値段なら出さない
}

/** 詳細ページの在庫の札。在庫あり・予約受付中・受付前・在庫なしの4つだけ（販路ごとに粒度が違うので生の表記は出さない）。
 *  「受付前」はまだ売り出していない商品（Shopify の「販売開始前」、アニメイトの「予約受付前」など）。
 *  売り切れと区別しないと「11時予約開始」の商品が在庫なしに見える（本人指摘・2026-09-27）。未取得は null */
export function stockBadge(o: Pick<Offer, 'inStock' | 'stockLabel'>): { text: string; tone: 'ok' | 'wait' | 'out' } | null {
  const label = o.stockLabel ?? '';
  if (/受付前|開始前|発売前/.test(label)) return { text: '受付前', tone: 'wait' };
  if (o.inStock === false) return { text: '在庫なし', tone: 'out' };
  if (o.inStock === true) return { text: /予約/.test(label) ? '予約受付中' : '在庫あり', tone: 'ok' };
  return null;
}

/** 在庫の表示が古いか。予約開始・予約終了・発売の節目を過ぎたのに、節目より前に取った在庫しか無いときは
 *  出さない（「予約受付中なのに在庫なし」のような食い違いでユーザーが混乱する。本人要望・2026-09-26）。
 *  節目のあとはサーバーがこまめに取り直すので（api/_boundary.ts）、取り直せばまた出る。時刻はJST。 */
export function isStockStale(e: Pick<CalendarEvent, 'date' | 'time' | 'dateLabel' | 'preorderStart' | 'preorderStartTime' | 'preorderEnd' | 'preorderEndTime'>, o: Pick<Offer, 'fetchedAt'>, now = Date.now()): boolean {
  if (!o.fetchedAt) return false;
  const fetched = Date.parse(o.fetchedAt);
  const at = (d?: string | null, t?: string | null, fb = '00:00') => (d ? Date.parse(`${d}T${(t || fb).slice(0, 5)}:00+09:00`) : NaN);
  const passed = [
    at(e.preorderStart, e.preorderStartTime, '09:00'),
    at(e.preorderEnd, e.preorderEndTime, '23:59'),
    e.dateLabel ? NaN : at(e.date, e.time, '00:00'),
  ].filter((b) => !Number.isNaN(b) && b <= now);
  return passed.some((b) => fetched < b);
}

/** 店がはっきり書いている在庫の表記から、今の段階を読む（本人指摘・2026-09-28）。
 *  「在庫あり」＝発売済みの在庫がある／「予約受付中」＝予約の受付中／「受付前」＝まだ売り出していない。
 *  楽天・Yahoo!・公式通販は予約品も「在庫あり」になり区別できないので、表記の無いリンクは使わない（null）。
 *  売り切れのリンクと、節目より前に取ったきりの古い在庫（isStockStale）も使わない。 */
export type StockHint = 'instock' | 'preorder' | 'before';
const IN_STOCK_LABEL = /在庫あり|残りわずか|取り寄せ|日以内/;
const PREORDER_LABEL = /予約受付中|予約商品|予約販売/;
const BEFORE_LABEL = /受付前|開始前|発売前/;
export function stockHint(e: Pick<CalendarEvent, 'date' | 'time' | 'dateLabel' | 'preorderStart' | 'preorderStartTime' | 'preorderEnd' | 'preorderEndTime'> & { offers?: Offer[] }): StockHint | null {
  const fresh = (e.offers ?? []).filter((o) => o.inStock !== false && o.stockLabel && !isStockStale(e, o));
  if (fresh.some((o) => IN_STOCK_LABEL.test(o.stockLabel!))) return 'instock';
  if (fresh.some((o) => PREORDER_LABEL.test(o.stockLabel!))) return 'preorder';
  if (fresh.some((o) => BEFORE_LABEL.test(o.stockLabel!))) return 'before';
  return null;
}

/** 種類違いが並ぶ予定（名前付きのリンクが2つ以上）の値段の幅。同じ商品を店違いで売っているだけの予定は
 *  幅にしない（「商品によって値段が違う」ように見えてしまう）。一番安い値段だけ出すと、シリーズ全部が
 *  その値段に見えて紛らわしい（本人指摘・2026-09-26）。全部同じ値段なら null（普通の1つの値段）。 */
export function priceRange(offers: Offer[]): { min: number; max: number } | null {
  const ps = offers
    .filter((o) => o.label && !isSearchPageUrl(o.url) && typeof o.price === 'number' && o.price > 0)
    .map((o) => o.price as number);
  if (ps.length < 2) return null;
  const min = Math.min(...ps);
  const max = Math.max(...ps);
  return min === max ? null : { min, max };
}

/** 予定の値段（幅があれば min〜max）。＋αで人が直した値段（幅で入れたものも）を一番に、
 *  次に種類違いのリンクの幅、無ければ fallback（ふつうは代表の値段）。値段が無ければ null */
export function priceSpan(e: BuyFields & Pick<CalendarEvent, 'priceEdited' | 'priceMax'>, fallback = e.price): { min: number; max: number } | null {
  if (e.priceEdited && typeof e.price === 'number') {
    const max = typeof e.priceMax === 'number' && e.priceMax > e.price ? e.priceMax : e.price;
    return { min: e.price, max };
  }
  const r = priceRange(getOffers(e));
  if (r) return r;
  return typeof fallback === 'number' ? { min: fallback, max: fallback } : null;
}

export function isSearchPageUrl(url: string): boolean {
  return !!url && SEARCH_PAGE_PATTERNS.some((re) => re.test(url));
}

export interface AffiliateInfo {
  retailer: string;       // 販路名（不明ならホスト名）
  hasAffiliate: boolean;  // アフィ対応か（false=B2B送客 or 単なるリンク）
  url: string;            // 遷移先（アフィ対応はタグ付与後）
}

/** 単一URLを販路判定してアフィ化情報を返す。 */
export function affiliatize(raw: string): AffiliateInfo {
  const rawUrl = unwrapEndedA8(raw);
  const host = hostOf(rawUrl);
  if (!host) return { retailer: '', hasAffiliate: false, url: rawUrl };
  const rule = RULES.find((r) => r.test(host));
  if (!rule) return { retailer: host.replace(/^www\./, ''), hasAffiliate: false, url: rawUrl };
  let url = rawUrl;
  if (rule.wrap) { try { url = rule.wrap(rawUrl, new URL(rawUrl)); } catch { /* keep raw */ } }
  // kind='affiliate' は「アフィ提携の意図がある店」。実際に成果が付くかは変換後URLで判定する。
  return { retailer: rule.name, hasAffiliate: rule.kind === 'affiliate' && isAffiliateUrl(url), url };
}

export type BuyMode = 'cart' | 'link' | 'none';

/** URL（＋価格）から販路(Offer)を作る。ドメイン判定でアフィ化。 */
export function buildOffer(rawUrl: string, price?: number): Offer {
  const info = affiliatize(rawUrl);
  return { retailer: info.retailer, url: rawUrl, affiliateUrl: info.url, hasAffiliate: info.hasAffiliate, price };
}

type BuyFields = Pick<CalendarEvent, 'offers' | 'link' | 'affiliateUrl' | 'hasAffiliate' | 'retailer' | 'price'>;

/** アイテムの販路リストを返す。offers が無ければ旧 link を1販路として後方互換。 */
export function getOffers(e: BuyFields): Offer[] {
  if (e.offers && e.offers.length) return e.offers;
  if (e.link || e.affiliateUrl) {
    return [{ retailer: e.retailer ?? '', url: e.link ?? e.affiliateUrl ?? '', affiliateUrl: e.affiliateUrl, hasAffiliate: e.hasAffiliate, price: e.price }];
  }
  return [];
}

// 公式出店店舗・公式通販（あみあみ/駿河屋/アニメイト/楽天ブックス）か。
// 転売/中古の混じる一般ショップより信頼できるため、代表販路で優先する（本人方針）。
const OFFICIAL_BRANDS = ['あみあみ', '駿河屋', 'アニメイト', '楽天ブックス'];
export function isOfficialOffer(o: Pick<Offer, 'official' | 'retailer' | 'shop'>): boolean {
  if (o.official) return true;
  const name = `${o.retailer ?? ''} ${o.shop ?? ''}`;
  return OFFICIAL_BRANDS.some((b) => name.includes(b));
}

/** 代表の販路を選ぶ：アフィ対応を最優先 → 在庫あり → 単品(非セット) → 公式店 → 価格が安い → 先頭。
 * 売切れを代表にしない（買えない販路の価格を代表価格として出さない）。
 * セットを代表にしない（単品より高く「高すぎ」と誤解されるのを防ぐ。セットはラベル付きで併記）。
 * アフィ対応の判定は保存済み hasAffiliate ではなく変換後の実URLで行う。 */
export function primaryOffer(offers: Offer[]): Offer | null {
  if (!offers.length) return null;
  // 検索・一覧ページは商品が特定できない＝価格も在庫も名乗れないので、商品ページがある限り代表にしない
  const products = offers.filter((o) => !isSearchPageUrl(o.url));
  const base = products.length ? products : offers;
  const aff = base.filter((o) => isAffiliateUrl(offerUrl(o)));
  const pool = aff.length ? aff : base;
  return [...pool].sort((a, b) =>
    (Number(b.inStock !== false) - Number(a.inStock !== false)) ||
    (Number(!!a.isSet) - Number(!!b.isSet)) ||
    (Number(isOfficialOffer(b)) - Number(isOfficialOffer(a))) ||
    ((a.price ?? Infinity) - (b.price ?? Infinity)),
  )[0];
}

/** 販路の遷移先URL。保存済みの affiliateUrl が素のURLでも、この時点でアフィ変換する。 */
export function offerUrl(o: Pick<Offer, 'url' | 'affiliateUrl'>): string {
  return affiliatize(o.affiliateUrl || o.url).url;
}

/** アイテムの購入導線を解決（代表販路から）。 */
export function resolveBuy(e: BuyFields): { mode: BuyMode; url: string; retailer: string } {
  const p = primaryOffer(getOffers(e));
  if (!p || !p.url) return { mode: 'none', url: '', retailer: '' };
  const url = offerUrl(p);
  return { mode: isAffiliateUrl(url) ? 'cart' : 'link', url, retailer: p.retailer };
}
