// 商品候補検索の共有ロジック。search-product（投稿時の手動/自動検索）と
// refresh-offers（毎日Cronの価格更新・リンクバックフィル）の両方から使う。
// 楽天: 2026新API（RAKUTEN_APP_ID＋accessKey）。Yahoo!: 商品検索v3（YAHOO_APP_ID。未設定ならスキップ）。
// あみあみ・駿河屋・アニメイトは楽天/Yahoo!の公式出店店舗経由で価格が取れる → 公式店を優先表示。
import { lookupShopifyProduct } from './_shopify.js';
import { botMayFetch, botCanFetch } from './_pace.js';
import { isPlaceholderImage } from './_image.js';

export interface Candidate {
  title: string; price: number; url: string; image: string; shop: string; retailer: string; hasAffiliate: boolean;
  shopCode?: string; official?: boolean;
  inStock?: boolean;    // 楽天 availability / Yahoo! inStock / アニメイト「販売状況」。false=売切れ
  stockLabel?: string;  // アニメイトの生の表記（予約受付中・取り寄せ等）。表示用
  label?: string;       // 種類違いの名前（キャラ名・番号など）。labelVariants が付ける
}

// 楽天/Yahoo!に公式出店しているホビー系ショップ（優先表示・「公式店」表示の対象）。
// 全体検索だと転売系ショップが上位を埋めて公式店が圏外に沈むため、公式店は shopCode 指定で別途検索する。
const RAKUTEN_OFFICIAL_SHOPS: Record<string, string> = {
  'amiami': 'あみあみ',
  'surugaya-a-too': '駿河屋',
  'acosbyanimate': 'アニメイト',
  'book': '楽天ブックス', // 楽天直営
};
const YAHOO_OFFICIAL_SELLERS: Record<string, string> = {
  'suruga-ya': '駿河屋',
  'amiami': 'あみあみ',
};

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rakutenRequest(keyword: string, hits: number, shopCode?: string): Promise<Candidate[]> {
  const appId = process.env.RAKUTEN_APP_ID?.trim();
  const accessKey = process.env.RAKUTEN_ACCESS_KEY?.trim();
  if (!appId || !accessKey) return [];
  const affiliateId = (process.env.RAKUTEN_AFFILIATE_ID || '').trim();
  const params = new URLSearchParams({
    applicationId: appId, keyword, hits: String(hits), format: 'json', formatVersion: '2',
    ...(affiliateId ? { affiliateId } : {}),
    ...(shopCode ? { shopCode } : {}),
  });
  // ⚠️ ここを fanhive.jp に変えると楽天APIが0件を返す（2026-07-28 実測: 5件→0件）。
  // 楽天ウェブサービスの「アプリID」に登録したサイトURLと一致していないとリクエストが弾かれるため。
  // 変えるときは先に楽天ウェブサービスの管理画面でアプリの登録URLを fanhive.jp に変更すること。
  const referer = process.env.RAKUTEN_REFERER || 'https://fan-make-calendar.vercel.app/';
  const r = await fetch(`https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260401?${params.toString()}`, {
    headers: { accessKey, Referer: referer, Origin: referer.replace(/\/$/, '') },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await r.json()) as { Items?: any[] };
  return (data.Items ?? []).map((it) => ({
    title: it.itemName as string,
    price: it.itemPrice as number,
    url: (it.affiliateUrl || it.itemUrl) as string,
    image: ((it.mediumImageUrls && it.mediumImageUrls[0]) || (it.smallImageUrls && it.smallImageUrls[0]) || '') as string,
    shop: it.shopName as string,
    retailer: '楽天',
    hasAffiliate: !!affiliateId,
    shopCode: it.shopCode as string | undefined,
    official: !!RAKUTEN_OFFICIAL_SHOPS[(it.shopCode as string) ?? ''],
    inStock: it.availability !== 0, // 1=在庫あり / 0=在庫なし
  }));
}

async function searchRakuten(keyword: string): Promise<Candidate[]> {
  // 全体検索＋公式店ごとのshopCode検索を少しずらして並列実行（レート制限429回避のためスタガー）
  const shopCodes = Object.keys(RAKUTEN_OFFICIAL_SHOPS);
  const jobs = [
    rakutenRequest(keyword, 8),
    // 楽天APIは概ね1req/秒。詰めると429が返り items が空になる＝「掲載終了」と誤認されるので広めに割る
    ...shopCodes.map((sc, i) => delay(450 * (i + 1)).then(() => rakutenRequest(keyword, 3, sc))),
  ];
  const results = await Promise.all(jobs.map((p) => p.catch(() => [] as Candidate[])));
  // 公式店の結果を優先し、実商品URL基準で重複除去
  // 注意: 楽天アフィリエイトURLのパスはショップ単位（商品単位でない）なので、pcパラメータ内の実商品URLをキーにする
  const seen = new Set<string>();
  const merged: Candidate[] = [];
  for (const c of [...results.slice(1).flat(), ...results[0]]) {
    const key = dedupeKey(c.url);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(c);
  }
  return merged;
}

function dedupeKey(u: string): string {
  try {
    const url = new URL(u);
    const pc = url.searchParams.get('pc');
    if (pc) return decodeURIComponent(pc).split('?')[0];
    return url.origin + url.pathname;
  } catch { return u; }
}

/** big=true のときは大きい画像（600px）も頼み、JANコードも返す（searchByJan 用） */
async function searchYahoo(keyword: string, big = false, page?: { start: number; results: number }): Promise<(Candidate & { jan?: string })[]> {
  const appId = process.env.YAHOO_APP_ID?.trim();
  if (!appId) return [];
  // バリューコマース連携時: ck.jp.ap.valuecommerce.com/servlet/referral?sid=…&pid=…&vc_url= 形式をそのまま入れる
  const vcAffiliateId = process.env.YAHOO_VC_AFFILIATE_ID?.trim();
  const params = new URLSearchParams({ appid: appId, query: keyword, results: page ? String(page.results) : big ? '10' : '8', ...(page ? { start: String(page.start) } : {}) });
  if (big) params.set('image_size', '600');
  if (vcAffiliateId) { params.set('affiliate_type', 'vc'); params.set('affiliate_id', vcAffiliateId); }
  const r = await fetch(`https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch?${params.toString()}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await r.json()) as { hits?: any[] };
  return (data.hits ?? []).map((it) => ({
    title: it.name as string,
    price: it.price as number,
    url: it.url as string,
    image: ((big && it.exImage?.url) || it.image?.medium || it.image?.small || '') as string,
    ...(big && it.janCode ? { jan: String(it.janCode) } : {}),
    shop: (it.seller?.name || '') as string,
    retailer: 'Yahoo!',
    hasAffiliate: !!vcAffiliateId,
    shopCode: it.seller?.sellerId as string | undefined,
    official: !!YAHOO_OFFICIAL_SELLERS[(it.seller?.sellerId as string) ?? ''],
    inStock: it.inStock !== false,
    // condition は 'new' | 'used'。タイトル正規表現より確実なので中古判定に使う
    stockLabel: it.condition === 'used' ? '中古' : undefined,
  }));
}

// ❌ あみあみ本店は直接取得できない（2026-07-25 に再検証・実装を試して撤回）。
// 公式API `https://api.amiami.com/api/v1.0/items?s_keywords=…` は `X-User-Key: amiami_dev` を
// 付ければ手元の回線から200で返り、商品名・価格(min_price)・画像・在庫(order_closed_flg)・
// 中古判定(condition_flg)・発売日まで全部取れる。にもかかわらず使えない理由:
//   - Vercelのサーバーからは Cloudflare が403。us-east(IAD)でも東京(NRT)でも同じで、
//     ブラウザ相当のヘッダー一式を足しても変わらない ＝ データセンターIP側での遮断
//   - `Origin` ヘッダーを付けると手元の回線でも403 ＝ ブラウザからの直接呼び出しも不可
// あみあみ商品は楽天/Yahoo!のあみあみ出店店舗（RAKUTEN_OFFICIAL_SHOPS / YAHOO_OFFICIAL_SELLERS）
// 経由なら取得でき、そちらはアフィリエイトも効く。本店直は「各店で探す」リンクで対応する。
//
// 駿河屋本店は 200 で取得できるが中古が過半でASP案件も無いため対象外にしている。

// アニメイト本店。API は無いが検索ページ(list.php?smt=)はサーバーから取得できるので HTML を読む。
// 楽天のアニメイト系店舗(acosbyanimate)はコスプレ中心で品揃えが本店と別物のため、本店を直接見る必要がある。
// アフィリエイトは A8（2026-10-20 承認）。変換は表示時に affiliate.ts の offerUrl が行うので、ここは素のURLのまま hasAffiliate=false。
const ANIMATE_ORIGIN = 'https://www.animate-onlineshop.jp';
/** アニメイトの画像の URL を、400×400 に収まる縮小の指定にする（画像の名前はそのまま）。
 *  square=1 は付けない。正方形に引き伸ばす＝縦横比が変わり、A8 の規約（縮小のみ可）に反する（2026-10-20） */
function fitAnimateImage(url: string): string {
  try {
    const u = new URL(url);
    if (!u.pathname.includes('resize_image')) return url;
    const name = u.searchParams.get('image') ?? '';
    return `${u.origin}${u.pathname}?image=${encodeURIComponent(name)}&width=400&height=400`;
  } catch { return url; }
}
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
}

/** total はアニメイト検索の「〜に関する商品はN件あります」。付けた種類違いが全部か確かめるのに使う（取れなければ null） */
async function searchAnimate(keyword: string): Promise<{ items: Candidate[]; total: number | null }> {
  // ボット・定期実行の中では、アニメイトは約20分に1回まで（robots.txt の Crawl-delay。_pace.ts）
  // 検索は40分に1回まで（20分の枠の半分を、プレミアムの人のグッズの取り直しに残す）
  if (!botCanFetch('www.animate-onlineshop.jp', 40 * 60_000) || !botMayFetch('www.animate-onlineshop.jp')) return { items: [], total: null };
  const r = await fetch(`${ANIMATE_ORIGIN}/products/list.php?smt=${encodeURIComponent(keyword)}`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'ja' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return { items: [], total: null };
  const html = await r.text();
  const totalText = html.match(/に関する商品は([\d,]+)件あります/)?.[1];
  const total = totalText ? Number(totalText.replace(/,/g, '')) : null;
  // 種類違い（キャラ・番号違い）を並べて拾えるよう多めに取る（前は3件で、全種類がそろわなかった）
  return { items: parseAnimateList(html).slice(0, 12), total };
}

/** アニメイトの販売状況 → 在庫。「予約受付前」のような売り出し前は売り切れではないので undefined（表記は stockLabel で伝える） */
const animateInStock = (stock: string) => (/受付前|開始前|発売前/.test(stock) ? undefined : !/販売終了|品切|売切|在庫なし/.test(stock));

/** アニメイトの一覧ページ（検索結果・作品ページなど）のHTMLから商品を読む。発売日も付ける。
 *  1商品 = <div class="item_list_thumb"> 単位（サムネ・h3タイトル・p.price・販売状況・発売日） */
export function parseAnimateList(html: string): (Candidate & { release?: { date: string; dateLabel: string | null } })[] {
  const out: (Candidate & { release?: { date: string; dateLabel: string | null } })[] = [];
  for (const chunk of html.split('<div class="item_list_thumb">').slice(1)) {
    const href = chunk.match(/<a href="(\/pn\/[^"]+\/pd\/\d+\/)"/)?.[1];
    const title = chunk.match(/<h3><a [^>]*>([^<]+)<\/a><\/h3>/)?.[1];
    const price = chunk.match(/<p class="price">(?:<font[^>]*>)?([\d,]+)<\/font>?円/)?.[1];
    if (!href || !title || !price) continue;
    const image = chunk.match(/<img src="([^"]+)"/)?.[1] ?? '';
    // 販売状況: 在庫あり / 残りわずか / 予約受付中 / 取り寄せ / 通常N日以内に入荷 / 販売終了
    const stock = chunk.match(/販売状況：<span[^>]*>([^<]+)<\/span>/)?.[1]?.trim();
    // 「発売日：2026年09月中 発売」
    const releaseText = chunk.match(/<p class="release">発売日：([^<]+)<\/p>/)?.[1];
    const release = releaseText ? parseReleaseText(releaseText) : null;
    out.push({
      title: decodeEntities(title).trim(),
      price: Number(price.replace(/,/g, '')),
      url: `${ANIMATE_ORIGIN}${decodeEntities(href)}`,
      image: decodeEntities(image),
      shop: 'アニメイトオンラインショップ',
      retailer: 'アニメイト',
      hasAffiliate: false,
      official: true,
      inStock: stock ? animateInStock(stock) : true,
      stockLabel: stock,
      ...(release ? { release } : {}),
    });
  }
  return out;
}

// ── URL指定の価格取得（人が貼った・差し替えたリンク用）──
// 商品名で検索するとリンク先と別の商品の値段を拾うことがあるので、人が指定したリンクは
// そのURLの商品だけを見る。取れない店（Amazon・あみあみ本店など）は null ＝「値段なし」。

export interface UrlLookup {
  title?: string; price: number; shop?: string; retailer: string;
  official?: boolean; inStock?: boolean; stockLabel?: string;
  /** 発売日（アニメイトの商品ページ）。dateLabel はアプリと同じ区分（上旬/中旬/下旬/中=月のみ）。日まで分かれば null */
  release?: { date: string; dateLabel: string | null };
  /** 予約期間（アニメイトの「※ご予約期間～2026/06/10」など）。YYYY-MM-DD */
  preorderStart?: string; preorderEnd?: string;
  /** 商品の画像（予定に画像が無いとき、手直しで足す） */
  image?: string;
  /** アフィリエイトで包んだURL（楽天の商品ページだけ。ほかの店は表示時に affiliate.ts が包む） */
  affiliateUrl?: string;
  /** JANコード（13桁）。店が違っても同じ商品かを見分ける（巡回ボットの二重登録を防ぐ） */
  jan?: string;
}

/** 商品ページのHTMLから JANコードを取る（アニメイト・ムービックは「JANコード：4571617085125」） */
const janFromHtml = (html: string) => html.match(/JANコード[：:]\s*(\d{13})/)?.[1];

const ymd = (y: string, m: string, d: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;

/** 「2026年10月26日 発売」「2026年09月下旬 発売予定」「2026年10月 中 発売予定」→ アプリの日付の持ち方
 *  （src/lib/ambiguousDate.ts と同じ代表日: 上中下旬=5/15/25日、月のみ=末日） */
export function parseReleaseText(t: string): { date: string; dateLabel: string | null } | null {
  const d = t.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/) ?? t.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/); // 一覧は「2026/10/23 発売」
  if (d) return { date: ymd(d[1], d[2], d[3]), dateLabel: null };
  const j = t.match(/(\d{4})年\s*(\d{1,2})月\s*(上旬|中旬|下旬)/);
  if (j) return { date: ymd(j[1], j[2], { 上旬: '5', 中旬: '15', 下旬: '25' }[j[3]]!), dateLabel: j[3] };
  const m = t.match(/(\d{4})年\s*(\d{1,2})月/);
  if (m) return { date: ymd(m[1], m[2], String(new Date(Number(m[1]), Number(m[2]), 0).getDate())), dateLabel: '中' };
  return null;
}

/** 「※ご予約期間～2026/06/10」「予約締切 2026年6月10日」「予約受付期間 2026/05/01～2026/06/10」から予約期間を取る */
export function parsePreorderText(t: string): { start?: string; end?: string } | null {
  const D = '(\\d{4})[/年](\\d{1,2})[/月](\\d{1,2})日?';
  const range = t.match(new RegExp(`予約(?:受付)?(?:期間|締切|締め切り)[^\\d～~〜]{0,8}(?:${D})?\\s*[～~〜]\\s*${D}`));
  if (range) return { ...(range[1] ? { start: ymd(range[1], range[2], range[3]) } : {}), end: ymd(range[4], range[5], range[6]) };
  const end = t.match(new RegExp(`予約(?:受付)?(?:締切|締め切り)(?:日)?[^\\d]{0,8}${D}`));
  if (end) return { end: ymd(end[1], end[2], end[3]) };
  return null;
}

/** アフィリエイトの包み（楽天 pc= / バリューコマース vc_url=）を外して元の商品URLにする。 */
export function unwrapProductUrl(u: string): string {
  try {
    const url = new URL(u);
    const inner = url.searchParams.get('pc') || url.searchParams.get('vc_url');
    if (inner && /^https?:\/\//.test(inner)) return inner;
    return u;
  } catch { return u; }
}

/** 楽天の商品ページ・楽天ブックス・楽天トラベルのURLを、自分のアフィリエイトで包む。
 *  形は楽天ウェブサービスの公式の決まり「hgc/[アフィリエイトID]/?pc=[URL]&m=[URL]」（商品検索・施設検索のAPIの説明にある）。
 *  商品検索APIが返す affiliateUrl も同じ形。IDが無い・対象外のURL（包み済みの hb.afl も）は null */
export function rakutenAffiliateUrl(url: string): string | null {
  const id = (process.env.RAKUTEN_AFFILIATE_ID || '').trim();
  if (!id) return null;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !/^((item|books|(search\.)?travel)\.rakuten\.co\.jp)$/.test(u.hostname)) return null;
    const to = encodeURIComponent(u.toString());
    return `https://hb.afl.rakuten.co.jp/hgc/${id}/?pc=${to}&m=${to}`;
  } catch { return null; }
}

/** 楽天の商品ページ（item.rakuten.co.jp/{shop}/{item}/）。ページ本体はBot遮断されるのでAPIで引く。
 *  新API(20260401)の itemCode は数字の商品ID（shop:10565429）しか受けず、URLの商品管理番号では
 *  "itemCode is not valid" になる。店を shopCode で絞って管理番号をキーワードに検索し、
 *  itemUrl が同じ商品のものだけを採る（2026-09-26 実測で1件ちょうど返る）。
 *  availability=0（売り切れも含めて全部）を付ける。楽天の既定は 1（販売可能な商品だけ）で、売り切れた商品は
 *  見つからずに null（取れなかった）になり、「在庫なし」が記録されない＝再入荷が分からなかった（2026-12-17）。
 *  商品名の検索（rakutenRequest）は売り切れを混ぜると候補が埋まるので、既定のまま */
async function lookupRakuten(u: URL): Promise<UrlLookup | null> {
  const [shop, item] = u.pathname.split('/').filter(Boolean);
  if (!shop || !item) return null;
  const appId = process.env.RAKUTEN_APP_ID?.trim();
  const accessKey = process.env.RAKUTEN_ACCESS_KEY?.trim();
  if (!appId || !accessKey) return null;
  const params = new URLSearchParams({ applicationId: appId, shopCode: shop, keyword: item, hits: '5', format: 'json', formatVersion: '2', availability: '0' });
  const referer = process.env.RAKUTEN_REFERER || 'https://fan-make-calendar.vercel.app/'; // rakutenRequest と同じ（登録URLと一致させる）
  const get = () => fetch(`https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260401?${params.toString()}`, {
    headers: { accessKey, Referer: referer, Origin: referer.replace(/\/$/, '') },
    signal: AbortSignal.timeout(8000),
  });
  let r = await get();
  // 楽天は概ね1req/秒。他の検索と重なると429になるので1回だけ待って取り直す
  if (r.status === 429) { await delay(1100); r = await get(); }
  if (!r.ok) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const it = ((await r.json()) as { Items?: any[] }).Items?.find((x) => String(x.itemUrl ?? '').includes(`/${shop}/${item}/`));
  if (!it || typeof it.itemPrice !== 'number') return null;
  const affiliateUrl = rakutenAffiliateUrl(u.toString());
  return {
    ...(affiliateUrl ? { affiliateUrl } : {}),
    title: it.itemName as string, price: it.itemPrice as number, shop: it.shopName as string, retailer: '楽天',
    official: !!RAKUTEN_OFFICIAL_SHOPS[(it.shopCode as string) ?? ''], inStock: it.availability !== 0,
    // 商品画像（API の画像は規約で表示してよい）。小さい画像なので 600px にする（_enrich の JAN の差し替えと同じ）
    ...(typeof it.mediumImageUrls?.[0] === 'string' ? { image: (it.mediumImageUrls[0] as string).replace(/\?.*$/, '') + '?_ex=600x600' } : {}),
  };
}

/** Yahoo!ショッピングの商品ページ。構造化データ（JSON-LD / og:price）から読む。 */
async function lookupYahoo(u: URL): Promise<UrlLookup | null> {
  const r = await fetch(u.toString(), { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const html = await r.text();
  const price = html.match(/product:price:amount" content="(\d+)"/)?.[1] ?? html.match(/"@type":"Offer"[^}]*?"price":(\d+)/)?.[1];
  if (!price) return null;
  const seller = u.pathname.split('/').filter(Boolean)[0] ?? '';
  const title = html.match(/<meta property="og:title" content="([^"]+)"/)?.[1];
  const avail = html.match(/"availability":"[^"]*\/(\w+)"/)?.[1];
  // 商品画像（item-shopping.c.yimg.jp。Yahoo! の商品画像は表示してよい）
  const image = html.match(/<meta property="og:image" content="(https:\/\/[^"]+\.yimg\.jp\/[^"]+)"/)?.[1];
  return {
    ...(image ? { image: decodeEntities(image) } : {}),
    title: title ? decodeEntities(title) : undefined, price: Number(price), retailer: 'Yahoo!',
    official: !!YAHOO_OFFICIAL_SELLERS[seller], inStock: avail ? avail === 'InStock' || avail === 'PreOrder' : undefined,
  };
}

/** アニメイト本店の商品ページ（/pd/{番号}/）。ページ内の商品情報スクリプト（price: / stock_status:）から読む。 */
async function lookupAnimate(u: URL): Promise<UrlLookup | null> {
  if (!botMayFetch('www.animate-onlineshop.jp')) return null; // _pace.ts
  const r = await fetch(u.toString(), { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const html = await r.text();
  const price = html.match(/\bprice:\s*(\d+),\s*\/\/商品金額/)?.[1] ?? html.match(/<p class="price[^"]*">([\d,]+)<span>円/)?.[1];
  if (!price) return null;
  const title = html.match(/<h1>([^<]+)<\/h1>/)?.[1];
  const stock = html.match(/stock_status:\s*'([^']*)'/)?.[1]?.replace(/^[\s×○〇△◯-]+/, '').trim();
  const releaseText = html.match(/<p class="release">[\s\S]{0,80}?<span class="num">([^<]+)<\/span>/)?.[1];
  const release = releaseText ? parseReleaseText(releaseText) : null;
  const pre = parsePreorderText(html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '');
  // アニメイトは property と content の間に空白が2つある（<meta property="og:image"  content="…">）。
  // 空白1つで決め打ちしていて一度も取れていなかった（2026-10-05）。横長（1200×630）なので一覧と同じ正方形の指定にそろえる
  const ogRaw = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/)?.[1];
  const ogImage = ogRaw ? fitAnimateImage(decodeEntities(ogRaw)) : undefined;
  const jan = janFromHtml(html);
  return {
    ...(jan ? { jan } : {}),
    // まだ画像の無い商品は、ページの代表画像も仮の画像（NO IMAGE）になる。画像として返さない
    ...(ogImage && !isPlaceholderImage(ogImage) ? { image: ogImage } : {}),
    ...(release ? { release } : {}),
    ...(pre?.start ? { preorderStart: pre.start } : {}),
    ...(pre?.end ? { preorderEnd: pre.end } : {}),
    title: title ? decodeEntities(title).trim() : undefined, price: Number(price.replace(/,/g, '')),
    shop: 'アニメイトオンラインショップ', retailer: 'アニメイト', official: true,
    inStock: stock ? animateInStock(stock) : undefined, stockLabel: stock || undefined,
  };
}

// ── ムービック（movic.jp）──
// 商品ページ /shop/g/g{品番}/ は JSON-LD（価格・在庫・発売日 releaseDate "2026/11/27"）を持っている。
// 一覧（検索結果 /shop/goods/search.aspx・カテゴリ /shop/c/…・特集 /shop/e/…）は1ページ50件、値段・在庫つき。
const MOVIC_ORIGIN = 'https://www.movic.jp';

async function lookupMovic(u: URL): Promise<UrlLookup | null> {
  const r = await fetch(u.toString(), { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const html = await r.text();
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let p: any = null;
  try { p = ld ? JSON.parse(ld) : null; } catch { p = null; }
  const price = Number(p?.offers?.price);
  if (!p || !(price > 0)) return null;
  const avail = String(p.offers?.availability ?? '').split('/').pop();
  const jan = janFromHtml(html);
  const rel = typeof p.releaseDate === 'string' ? p.releaseDate.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/) : null;
  // 予約の締切: 「2026/11/29までのご予約で確実にご用意！」（それ以降は上限数に達し次第終了）。確実に買える期限を締切にする（2026-12-15 柴野）。
  // 時刻は書いていないので日付だけ（端末の「本日が予約締切」の朝の通知が出る）
  const due = html.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})までのご予約で確実にご用意/);
  return {
    ...(due ? { preorderEnd: ymd(due[1], due[2], due[3]) } : {}),
    title: decodeEntities(String(p.name ?? '')).trim() || undefined, price, shop: 'ムービック', retailer: 'ムービック', official: true,
    inStock: avail ? avail === 'InStock' || avail === 'PreOrder' || avail === 'LimitedAvailability' : undefined,
    // 予約で売っている商品は、予定も「予約あり」にする（_listgroup.ts の listEvents）
    ...(jan ? { jan } : {}),
    // 画面の状態（発売中・予約受付中）を決めるのに使う（src/lib/affiliate.ts の stockHint）
    ...(avail === 'PreOrder' ? { stockLabel: '予約受付中' } : avail === 'InStock' ? { stockLabel: '在庫あり' } : {}),
    ...(typeof (Array.isArray(p.image) ? p.image[0] : p.image) === 'string' && !/sorry/i.test(String(Array.isArray(p.image) ? p.image[0] : p.image))
      ? { image: new URL(String(Array.isArray(p.image) ? p.image[0] : p.image), MOVIC_ORIGIN).toString() } : {}),
    ...(rel ? { release: { date: ymd(rel[1], rel[2], rel[3]), dateLabel: null } } : {}),
  };
}

/** ムービックの一覧ページのHTMLから商品を読む（発売日は一覧に無いので商品ページで取る） */
export function parseMovicList(html: string): Candidate[] {
  const out: Candidate[] = [];
  for (const chunk of html.split('<li class="block-thumbnail-t--item').slice(1)) {
    const href = chunk.match(/<a href="(\/shop\/g\/g[^"]+\/)"/)?.[1];
    const title = chunk.match(/<div class="block-thumbnail-t--goods-name">([^<]+)<\/div>/)?.[1];
    const price = chunk.match(/goods-price">\s*([\d,]+)円/)?.[1];
    if (!href || !title || !price) continue;
    const img = chunk.match(/<img src="([^"]+)"/)?.[1] ?? '';
    // 在庫の記号: ◎○△ は在庫あり、× は在庫なし
    const stock = chunk.match(/<dt>在庫<\/dt>\s*<dd>([^<]*)<\/dd>/)?.[1]?.trim();
    out.push({
      title: decodeEntities(title).trim(), price: Number(price.replace(/,/g, '')), url: `${MOVIC_ORIGIN}${href}`,
      // 画像未登録の商品は sorryS.jpg（「画像準備中」）なので使わない
      image: img && !/sorry/i.test(img) ? new URL(decodeEntities(img), MOVIC_ORIGIN).toString() : '',
      shop: 'ムービック', retailer: 'ムービック', hasAffiliate: false, official: true,
      inStock: stock ? !/×/.test(stock) : undefined,
    });
  }
  return out;
}

/** 商品ページのURLから、その商品の価格・在庫を取る。対応外の店・取れなかったときは null。 */
export async function lookupByUrl(rawUrl: string): Promise<UrlLookup | null> {
  let u: URL;
  try { u = new URL(unwrapProductUrl(rawUrl)); } catch { return null; }
  const host = u.host.toLowerCase();
  try {
    if (host === 'item.rakuten.co.jp') return await lookupRakuten(u);
    if (host === 'store.shopping.yahoo.co.jp') return await lookupYahoo(u);
    // アニメイトの商品ページは2つの形がある: PC の /pn/…/pd/123/ と、スマホアプリで共有される
    // /sphone/products/detail.php?product_id=123（PC向けのUAで開くと PC の商品ページに転送される）
    if (host === 'www.animate-onlineshop.jp' && (/\/pd\/\d+/.test(u.pathname) || (/products\/detail\.php$/.test(u.pathname) && u.searchParams.has('product_id')))) return await lookupAnimate(u);
    if (/(^|\.)movic\.jp$/.test(host) && /^\/shop\/g\/g[^/]+\/?$/.test(u.pathname)) return await lookupMovic(u);
    // それ以外の店は、Shopify の商品ページ（/products/…）なら読める（ちいかわマーケットなど作品の公式通販に多い）
    if (/\/products\/[^/]+/.test(u.pathname)) {
      const p = await lookupShopifyProduct(u.toString());
      if (p) return { title: p.title, price: p.price, shop: p.shop, retailer: p.shop, official: true, inStock: p.inStock, stockLabel: p.stockLabel, ...(p.release ? { release: p.release } : {}), ...(p.image ? { image: p.image } : {}), ...(p.jan ? { jan: p.jan } : {}) };
    }
  } catch { /* タイムアウト・形式変更は「取れなかった」扱い */ }
  return null;
}

// 中古/セット判定（src/lib/searchProduct.ts と同期を保つこと）。
export function isUsedTitle(t: string): boolean { return /中古|ユーズド/.test(t); }
export function isSetTitle(t: string): boolean { return /セット|まとめ(買|売)|コンプ|全\d+種|\d+個(入|セット)|\bBOX\b|1BOX/i.test(t); }

/** 店ごとにラウンドロビンで拾う（1巡目は各店1件、2巡目で2件目…）。
 * 先頭から順に詰めると1店舗が上限枠を食い潰して他店が圏外に沈むのを防ぐ。 */
function roundRobin(list: Candidate[], keyOf: (c: Candidate) => string, maxPerKey: number): Candidate[] {
  const groups = new Map<string, Candidate[]>();
  for (const c of list) {
    const k = keyOf(c);
    const g = groups.get(k);
    if (g) g.push(c); else groups.set(k, [c]);
  }
  const out: Candidate[] = [];
  for (let i = 0; i < maxPerKey; i++) for (const g of groups.values()) if (g[i]) out.push(g[i]);
  return out;
}

/** キーワードで楽天/Yahoo!/アニメイト本店を横断検索し、中古除外・公式店優先・1店舗3件・最大12件に整形して返す。 */
export async function searchCandidates(keyword: string): Promise<Candidate[]> {
  return (await searchCandidatesWithMeta(keyword)).items;
}

/** searchCandidates に、アニメイトの総件数を添えて返す（投稿画面で「全種類付いたか」を確かめる用） */
export async function searchCandidatesWithMeta(keyword: string): Promise<{ items: Candidate[]; animateTotal: number | null }> {
  const [rakuten, yahoo, animate] = await Promise.all([
    searchRakuten(keyword).catch(() => [] as Candidate[]),
    searchYahoo(keyword).catch(() => [] as Candidate[]),
    searchAnimate(keyword).catch(() => ({ items: [] as Candidate[], total: null })),
  ]);
  // 中古品は除外（駿河屋等は中古が混じる。本人方針で自動添付対象外）。
  // タイトル正規表現に加え、Yahoo!の condition='used' も見る（stockLabel='中古'）。
  // 在庫ありを先に（sortは安定なので同グループ内の元の順序は維持）。
  const sorted = [...rakuten, ...yahoo, ...animate.items]
    .filter((c) => !isUsedTitle(c.title) && c.stockLabel !== '中古')
    .sort((a, b) => Number(b.inStock !== false) - Number(a.inStock !== false));

  // 公式通販・公式出店店舗（アニメイト本店／楽天・Yahoo!のあみあみ・駿河屋・アニメイト・楽天ブックス）を
  // 必ず先に出す。ここをまとめて後段の詰め込みに任せると、楽天の公式店だけで4店舗×3件＝12枠を埋めてしまい
  // **アニメイト本店が上限からこぼれて表示されない**（本人指摘・2026-07-25）。
  // 店ごとのラウンドロビンにして、各店に必ず1枠は回るようにする。
  // 1店6件・全体24件まで。種類違い（キャラ違い4種など）が1店の中でそろうように、前の3件/12件から広げた
  const officials = roundRobin(sorted.filter((c) => c.official), (c) => `${c.retailer}:${c.shopCode || c.shop}`, 6);
  const others = roundRobin(sorted.filter((c) => !c.official), (c) => `${c.retailer}:${c.shopCode || c.shop}`, 6);
  return { items: [...officials, ...others].slice(0, 24), animateTotal: animate.total };
}

/** Yahoo! をキーワードで50件ずつ引く（大きい画像・JANコードつき）。依頼作品の予約グッズを拾う巡回用（_catalog.ts） */
export async function searchYahooPage(keyword: string, start: number): Promise<(Candidate & { jan?: string })[]> {
  return searchYahoo(keyword, true, { start, results: 50 });
}

/** JANコードで楽天・Yahoo!を引く（海外版アニメイトの新着に日本の店のリンクと日本語名を付ける。_catalog.ts）。
 *  中古は外す。Yahoo! は JANコードが返ってきて違うものも外す。楽天は JAN を返さないので、キーワードが JAN のときの結果をそのまま使う */
export async function searchByJan(jan: string): Promise<Candidate[]> {
  const [rakuten, yahoo] = await Promise.all([
    rakutenRequest(jan, 10).catch(() => [] as Candidate[]),
    searchYahoo(jan, true).catch(() => [] as (Candidate & { jan?: string })[]),
  ]);
  return [...rakuten, ...yahoo.filter((c) => !c.jan || c.jan === jan)]
    .filter((c) => c.title && c.url && c.price > 0 && !isUsedTitle(c.title) && c.stockLabel !== '中古');
}

// ── マッチング（src/lib/searchProduct.ts と同じロジック。両者は同期を保つこと）──

/** 検索キーワードを組み立てる（src/lib/searchProduct.ts と同期を保つこと）。
 * 「作品名 + タイトル」が基本だが、タイトルに既に作品名が入っていると
 * 「ハイキュー!! ハイキュー!! 缶バッジ」と二重になり、**アニメイト検索が0件になる**
 * （楽天/Yahoo!は耐えるが結果は劣化する）。重複するときは作品名を足さない。 */
export function searchKeyword(workName: string, title: string): string {
  const w = (workName || '').trim();
  const t = (title || '').trim();
  if (!w) return t;
  if (!t) return w;
  // NFKCで全角半角を揃える（作品名「ハイキュー!!」とタイトル内「ハイキュー！！」を同一視する）
  const norm = (s: string) => s.normalize('NFKC').replace(/[\s　]/g, '').toLowerCase();
  return norm(t).includes(norm(w)) ? t : `${w} ${t}`;
}

/** 入力タイトルが候補タイトルにどれだけ含まれるか（0〜1）。誤商品の防止用ガード。 */
export function scoreTitle(entered: string, candidate: string): number {
  const norm = (s: string) => s.replace(/[\s　]/g, '').toLowerCase();
  const a = norm(entered);
  const b = norm(candidate);
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s: string) => { const set = new Set<string>(); for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2)); return set; };
  const A = grams(a);
  const B = grams(b);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / A.size;
}

// 「第二弾」の漢数字を数字にする（十まで。グッズの弾数ならこれで足りる）。
const KANJI_DIGITS = '一二三四五六七八九';
function kanjiNum(s: string): string {
  if (/^\d+$/.test(s)) return s;
  if (s === '十') return '10';
  const [tens, ones] = s.includes('十') ? s.split('十') : ['', s];
  const d = (c: string) => KANJI_DIGITS.indexOf(c) + 1;
  return String((s.includes('十') ? (tens ? d(tens) : 1) * 10 : 0) + (ones ? d(ones) : 0));
}

/** タイトルから「種類マーカー」を取り出す（src/lib/searchProduct.ts と同期を保つこと）。
 * 一致度スコアは2文字組の一致率なので vol.2 と vol.3 で0.9超になり見分けられない。
 * 巻数・弾数・丸数字だけを別枠で取り出して照合する。
 * 楽天は「(1)クリア」、アニメイトは「①クリア」と表記が割れるので同じ `no:N` に正規化する。 */
export function variantKey(title: string): string[] {
  const out = new Set<string>();
  const push = (k: string, n: string) => out.add(`${k}:${Number(n)}`);
  for (const m of title.matchAll(/vol\.?\s*(\d+)/gi)) push('vol', m[1]);
  for (const m of title.matchAll(/ver\.?\s*(\d+)/gi)) push('ver', m[1]);
  for (const m of title.matchAll(/part\.?\s*(\d+)/gi)) push('part', m[1]);
  for (const m of title.matchAll(/第\s*(\d+|[一二三四五六七八九十]+)\s*([弾期巻話章])/g)) push(m[2], kanjiNum(m[1]));
  for (const m of title.matchAll(/[(（]\s*(\d+)\s*[)）]/g)) push('no', m[1]);
  for (const ch of title) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0x2460 && c <= 0x2473) push('no', String(c - 0x2460 + 1)); // ①〜⑳
  }
  return [...out];
}

/** 入力と候補の種類マーカーが食い違うか。入力に指定が無いときは判定しない（別ルールで扱う）。 */
export function variantMismatch(entered: string, candidate: string): boolean {
  const a = variantKey(entered);
  if (!a.length) return false;
  const b = new Set(variantKey(candidate));
  return !a.every((k) => b.has(k));
}

// ── 「◯◯ver.」の食い違い（src/lib/searchProduct.ts と同期を保つこと）──
// 同じキャラの同じ種類のグッズは、版（ドキ★バグver.・幼少期ver.・袴ver.）違いが何度も出る。
// 2文字組の一致度では見分けられず、「ブルーロック アクリルキーホルダー (糸師 凛)」に
// 2期・幼少期ver・モジの別商品が付いていた（2026-11-10 柴野指摘）。数字だけの ver.2 は variantKey が見る
const verNorm = (s: string) => s.normalize('NFKC').toLowerCase().replace(PUNCT_RE, '');
/** タイトルの「◯◯ver.」（元の表記のまま）。silver・version は拾わない */
export function verTagsRaw(title: string): string[] {
  const out: string[] = [];
  for (const m of title.normalize('NFKC').matchAll(/([^\s《》〈〉<>【】[\]()（）「」『』_/|]+?)\s*(?<![a-z])ver(?![a-z])(?!\.?\s*\d)\.?/gi)) {
    if (!/^\d+$/.test(verNorm(m[1])) && verNorm(m[1])) out.push(`${m[1]}ver.`);
  }
  return out;
}
const verTags = (title: string) => verTagsRaw(title).map((t) => verNorm(t).replace(/ver$/, ''));

/** 基準の名前と候補で「◯◯ver.」が食い違うか。基準に無い版の候補（基準が無印なら版付き全部）も食い違いにする */
export function verMismatch(base: string, candidate: string): boolean {
  const b = verTags(base);
  const bn = verNorm(base);
  const cn = verNorm(candidate);
  if (b.some((t) => !cn.includes(t))) return true;
  return verTags(candidate).some((t) => !bn.includes(t) && !b.some((x) => t.endsWith(x)));
}

/** 照合の基準にする名前。予定の名前は店の正式名から版（《ドキ★バグver.》）が抜けていることがあるので、
 *  アニメイトの商品ページのリンクがあれば、URL に入っている正式名を使う（読みに行かない＝アクセス間隔を気にしなくてよい）。
 *  商品ページが複数（キャラ違い）なら、予定の名前に全部に共通する版を足す */
export function matchBaseTitle(title: string, offers: { url: string }[]): string {
  const names = offers
    .map((o) => o.url.match(/animate-onlineshop\.jp\/pn\/([^/]+)\/pd\/\d+/)?.[1])
    .filter((p): p is string => !!p)
    .map((p) => { try { return decodeURIComponent(p).replace(/\+/g, ' '); } catch { return ''; } })
    .map((t) => t.replace(/^【[^】]*】\s*/, '').trim())
    .filter(Boolean);
  if (!names.length) return title;
  if (names.length === 1) return names[0];
  const common = verTagsRaw(names[0]).filter((t) => names.every((n) => verNorm(n).includes(verNorm(t).replace(/ver$/, ''))));
  const missing = common.filter((t) => !verNorm(title).includes(verNorm(t).replace(/ver$/, '')));
  return missing.length ? `${title} ${missing.join(' ')}` : title;
}

/** 基準の名前を検索語向けに（《》（）を外す。アニメイトの検索は記号で0件になることがある） */
export const searchableTitle = (t: string) => t.replace(/[《》〈〉（）()]/g, ' ').replace(/\s+/g, ' ').trim();

// 種類だけを表す語（src/lib/searchProduct.ts と api/_product-search.ts で同期を保つこと）。
// 「ぬいぐるみ」「缶バッジ」のようにタイトルがこれと作品名だけだと、その語を含む商品が全部
// 一致度1.00になり、別々の商品のリンクが付いてしまう（2026-09-16 本人指摘）。
const GENERIC_GOODS_WORDS = [
  'アクリルスタンド', 'アクリルキーホルダー', 'アクリルブロック', 'アクリルパネル', 'ぬいぐるみマスコット',
  'トレーディング', 'キーホルダー', 'ぬいぐるみ', 'マスコット', 'ブロマイド', 'ポストカード', 'クリアファイル',
  'タペストリー', 'フィギュア', 'ステッカー', 'ボールペン', 'ポーチ', 'バッグ', 'Tシャツ', 'タオル', 'ポスター',
  'カード', 'シール', 'チャーム', 'アクスタ', 'アクキー', '缶バッジ', '缶バッチ', 'バッジ', 'グッズ', '新グッズ',
  'シリーズ', 'コラボ', 'ランダム', '各種', '全種', '新作', '新商品', '商品', '公式', '限定', '予約', '受付',
  '発売', '開始', '決定', '販売', '再販', 'box',
].map((w) => w.normalize('NFKC').toLowerCase()).sort((a, b) => b.length - a.length);

const PUNCT_RE = /[\s!?・/\\\-ー~〜、。,.:;'"「」『』【】\[\]()《》<>＜＞#＃&＆+＋*＊◆◇★☆♪※|]/g;
const SHOP_NOISE_RE = /予約|発売|送料|公式|特典|再販|在庫|ポイント|限定|新品|即納|あす楽|%|off|セット|box|グッズ|店|屋|\d+月/;
const VARIANT_RE = [/vol\.?\s*\d+/gi, /ver\.?\s*\d+/gi, /part\.?\s*\d+/gi, /第\s*[\d一二三四五六七八九十]+\s*[弾期巻話章]/g, /[①-⑳]/g];

/** タイトルから作品名・種類の語・種類マーカー・記号を除いた「その商品だけの部分」。 */
export function productCore(title: string, workName = ''): string {
  let t = title.normalize('NFKC').toLowerCase();
  // ショップが付ける囲み（[ムービック]《12月予約》【送料無料】）は商品名ではない。
  // ただし楽天の【カニ爪唐揚げ】のように【】に種類名が入ることがあるので、【】は宣伝文句のときだけ消す。
  t = t.replace(/\[[^\]]*\]|《[^》]*》/g, ' ');
  t = t.replace(/【([^】]*)】/g, (_m, inner: string) => (SHOP_NOISE_RE.test(inner) ? ' ' : inner));
  const w = workName.normalize('NFKC').toLowerCase().trim();
  if (w) {
    t = t.split(w).join(' ');
    const bare = w.replace(PUNCT_RE, '');
    if (bare.length >= 2) t = t.split(bare).join(' ');
  }
  for (const re of VARIANT_RE) t = t.replace(re, ' ');
  for (const g of GENERIC_GOODS_WORDS) t = t.split(g).join(' ');
  return t.replace(PUNCT_RE, '');
}

const bigrams = (s: string) => { const set = new Set<string>(); for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2)); return set; };

/** 2つの候補が同じ商品を指していそうか。入力にある部分は両方に共通なので除き、
 *  残り（キャラ名・柄など候補ごとの違い）がほとんど重ならなければ別の商品とみなす。
 *  違いが小さい（2文字組が3つ未満）ときは表記揺れ扱いで同じ商品とする。 */
function sameProduct(a: string, b: string, entered: string): boolean {
  const E = bigrams(entered);
  const A = [...bigrams(a)].filter((g) => !E.has(g));
  const B = new Set([...bigrams(b)].filter((g) => !E.has(g)));
  if (A.length < 3 || B.size < 3) return true;
  const inter = A.filter((g) => B.has(g)).length;
  return inter / Math.min(A.length, B.size) >= 0.3;
}

/** 自動添付してよい高信頼候補だけを返す（公式店0.55以上/非公式0.8以上・販売サイトごと1件・最大4件）。
 * アフィ対応の販路を先に確保してから、アニメイト本店など非対応の公式店を足す。
 * 売切れ・種類違いは自動添付しない（候補としては残るので手動では選べる）。 */
// ── 種類違い（src/lib/searchProduct.ts の labelVariants と同じ。両者は同期を保つこと）──
// 同じ店の候補どうしで、共通の前後を除いた残りを「種類の名前」にする。括弧に入っているとは限らない
// （アニメイト: 「…＜アクリルスタンド付＞ 02 五条悟 ～水色～」、楽天: 「【天童覚 (N ノーマル) 】 …」）。
export function stripShopNoise(t: string): string {
  return t.normalize('NFKC')
    .replace(/\[[^\]]*\]|《[^》]*》/g, ' ')
    .replace(/【([^】]*)】/g, (m, inner: string) => (SHOP_NOISE_RE.test(inner) ? ' ' : m))
    .replace(/\s+/g, ' ').trim();
}
function commonPrefix(a: string, b: string): number { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }
function commonSuffix(a: string, b: string): number { let i = 0; while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++; return i; }
const SEP = /[\s・/~〜～＜＞<>()（）【】「」『』[\]、,]/;
const TRIM_LABEL = /^[\s・/\-ー~〜～、,.:：＜＞<>()（）【】「」『』\[\]]+|[\s・/\-ー~〜～、,.:：＜＞<>()（）【】「」『』\[\]]+$/g;

/** 値段の真ん中から1割以内のものだけ残す（値段の無いものは残す） */
function samePriced<C extends { price: number }>(list: C[]): C[] {
  const ps = list.map((c) => c.price).filter((p) => p > 0).sort((a, b) => a - b);
  if (ps.length < 2) return list;
  const mid = ps[Math.floor(ps.length / 2)];
  return list.filter((c) => !(c.price > 0) || Math.abs(c.price - mid) <= mid * 0.1);
}

/** 同じ店の候補を種類違いのまとまりに分け、まとまりに入ったものに種類の名前を付けて返す。 */
export function labelVariants(items: Candidate[]): Map<Candidate, string> {
  const out = new Map<Candidate, string>();
  const byShop = new Map<string, Candidate[]>();
  for (const c of items) {
    if (isSetTitle(c.title)) continue;
    const k = `${c.retailer}:${c.shopCode || c.shop}`;
    byShop.set(k, [...(byShop.get(k) ?? []), c]);
  }
  for (const list of byShop.values()) {
    if (list.length < 2) continue;
    const titles = list.map((c) => stripShopNoise(c.title));
    const shared = (a: string, b: string) => (commonPrefix(a, b) + commonSuffix(a, b)) / Math.min(a.length, b.length);
    let best: number[] = [];
    for (let i = 0; i < titles.length; i++) {
      const group = titles.map((_, j) => j).filter((j) => j === i || shared(titles[i], titles[j]) >= 0.5);
      if (group.length > best.length) best = group;
    }
    // 同じ店の種類違いは値段がそろう。値段がばらばらなら別の商品（POP UP PARADE と るかっぷ など・2026-12-12）
    best = samePriced(best.map((j) => list[j])).map((c) => list.indexOf(c));
    if (best.length < 2) continue;
    const g = best.map((j) => titles[j]);
    let pre = Math.min(...g.slice(1).map((t) => commonPrefix(g[0], t)));
    let suf = Math.min(...g.slice(1).map((t) => commonSuffix(g[0], t)));
    while (pre > 0 && !SEP.test(g[0][pre - 1])) pre--;
    while (suf > 0 && !SEP.test(g[0][g[0].length - suf])) suf--;
    for (const j of best) {
      const t = titles[j];
      let label = t.slice(pre, t.length - suf).replace(TRIM_LABEL, '').trim();
      if ((label.match(/\(/g) ?? []).length > (label.match(/\)/g) ?? []).length) label += ')';
      if ((label.match(/（/g) ?? []).length > (label.match(/）/g) ?? []).length) label += '）';
      if (label && label.length <= 30) out.set(list[j], label);
    }
  }
  return out;
}

export function highConfidence(enteredTitle: string, items: Candidate[], workName = ''): Candidate[] {
  // 商品を特定できないタイトル（作品名＋「ぬいぐるみ」だけ等）は自動で付けない。候補として出すだけ。
  if (productCore(enteredTitle, workName).length < 3) return [];
  const scored = items
    .map((c) => ({ c, score: scoreTitle(enteredTitle, c.title) }))
    .filter(({ c, score }) => (c.official ? score >= 0.55 : score >= 0.8))
    .filter(({ c }) => c.inStock !== false)
    .filter(({ c }) => !variantMismatch(enteredTitle, c.title))
    .filter(({ c }) => !verMismatch(enteredTitle, c.title));
  // 種類違いがそろって見つかったら、全部に名前を付けて返す（src/lib/searchProduct.ts と同じ）。
  // 入力に種類の名前が入っているときは、その種類だけ。
  // フィギュアは1体ずつ別の商品なので、種類違いとしてまとめない（「フリーレン フィギュア」に別のフィギュアが付いた・2026-12-12）。
  // トレーディング・ミニ・コレクションのフィギュアはキャラ違いがあるのでまとめる
  const oneOff = /フィギュア|ねんどろいど|figma|pop ?up ?parade|スケール/i.test(enteredTitle) && !/トレーディング|トレフィグ|ミニ|コレクション|ガチャ|カプセル|ランダム|全\d+種/.test(enteredTitle);
  const labels = oneOff ? new Map<Candidate, string>() : labelVariants(scored.map(({ c }) => c));
  // フィギュアで、名前に合う候補が別々の商品に分かれている（名前が大まかすぎる）なら、どれか1つを選ばず付けない
  if (oneOff && scored.length >= 2) {
    const enteredCore = productCore(enteredTitle, workName);
    const first = productCore(scored[0].c.title, workName);
    if (scored.some(({ c }) => !sameProduct(first, productCore(c.title, workName), enteredCore))) return [];
  }
  if (labels.size >= 2) {
    const norm = (x: string) => x.normalize('NFKC').replace(/[\s　]/g, '').toLowerCase();
    const entered = norm(enteredTitle);
    const named = [...labels].filter(([, l]) => entered.includes(norm(l)));
    return (named.length ? named : [...labels]).slice(0, 16).map(([c, label]) => ({ ...c, label }));
  }
  // 入力に種類指定が無いのに候補が複数の種類に分かれているが、名前が取れなかった場合は、
  // どれか1つを自動で貼ると「バリエーションがあるのに1種類だけリンクされる」ので添付しない。
  if (!variantKey(enteredTitle).length) {
    const kinds = new Set(scored.flatMap(({ c }) => variantKey(c.title)));
    if (kinds.size >= 2) return [];
  }
  const ranked = [...scored]
    .sort((a, b) =>
      Number(b.c.hasAffiliate) - Number(a.c.hasAffiliate) ||
      Number(b.c.official ?? false) - Number(a.c.official ?? false) ||
      b.score - a.score);
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const { c } of ranked) {
    // 販売サイトごとに1件（src/lib/searchProduct.ts と同じ。2026-08-10 にクライアントだけ変えていた）
    if (seen.has(c.retailer)) continue;
    seen.add(c.retailer);
    out.push(c);
    if (out.length >= 4) break;
  }
  // 採用した候補どうしが別の商品に見えるなら、どれが正しいか分からないので1件も付けない。
  const cores = out.map((c) => productCore(c.title, workName));
  const enteredCore = productCore(enteredTitle, workName);
  for (let i = 1; i < cores.length; i++) if (!sameProduct(cores[0], cores[i], enteredCore)) return [];
  return out;
}
