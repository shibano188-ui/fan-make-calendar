// アフィリエイトのリンクの包み方の確かめ。外には通信しない（楽天の検索APIだけ偽の応答にする）。
// 実行: npm run check:affiliate
import assert from 'node:assert/strict';

process.env.RAKUTEN_AFFILIATE_ID = 'test.id'; // 本物は Vercel の環境変数。ここは形だけ見る
process.env.RAKUTEN_APP_ID = 'app';
process.env.RAKUTEN_ACCESS_KEY = 'key';

const { affiliatize, isAffiliateUrl, offerUrl, VC } = await import('../src/lib/affiliate.ts');
const { stayPage } = await import('../api/_stay.ts');
const { rakutenAffiliateUrl } = await import('../api/_product-search.ts');
const { applyLookup } = await import('../api/_pricewatch.ts');
const { default: searchProduct } = await import('../api/search-product.ts');

let n = 0;
const ok = (name: string, got: unknown, want: unknown) => { assert.deepEqual(got, want, name); n++; };
const enc = encodeURIComponent;

// ── 前からある店: 同じURLは同じ結果 ──
const vc = (pid: string, u: string) => `https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=3776607&pid=${pid}&vc_url=${enc(u)}`;
const a8 = (mat: string, u: string) => `https://px.a8.net/svt/ejp?a8mat=${mat}&a8ejpredirect=${enc(u)}`;
const animate = (id: string) => a8('4BEET3+3MDY9E+4ADS+60OXD', `https://www.animate-onlineshop.jp/affiliate/affland.php?company_id=30000&lurl=https://www.animate-onlineshop.jp/products/detail.php?product_id=${id}&lstid=AMAUTOTRACK`);
const same: [string, string, string, boolean][] = [
  ['https://store.shopping.yahoo.co.jp/amiami/x.html', 'Yahoo!ショッピング', vc('892664375', 'https://store.shopping.yahoo.co.jp/amiami/x.html'), true],
  ['https://www.animate-onlineshop.jp/pn/%E5%90%8D/pd/1234567/', 'アニメイト', animate('1234567'), true],
  ['https://www.animate-onlineshop.jp/sphone/products/detail.php?product_id=1234567', 'アニメイト', animate('1234567'), true],
  ['https://www.animate-onlineshop.jp/products/list.php?smt=a', 'アニメイト', 'https://www.animate-onlineshop.jp/products/list.php?smt=a', false],
  ['https://www.anime-store.jp/products/a', 'Anime Store.JP', vc('892773194', 'https://www.anime-store.jp/products/a'), true],
  ['https://eeo.today/store/101/products/detail/1', 'eeo Store', vc('892773503', 'https://eeo.today/store/101/products/detail/1'), true],
  ['https://www.metal-box.jp/products/detail/1', 'METALBOX', vc('892773505', 'https://www.metal-box.jp/products/detail/1'), true],
  ['https://www.gamers.co.jp/pn/a/pd/1/', 'ゲーマーズ', a8('4BIQIF+9IXP82+4AHY+60H7M', 'https://www.gamers.co.jp/pn/a/pd/1/'), true],
  ['https://www.pricafe.shop/view/item/1', 'プリンセスカフェ', a8('4BIQIF+9N3QGI+4ZT2+5YJRM', 'https://www.pricafe.shop/view/item/1'), true],
  // 包み済み・提携の無い店はそのまま
  [animate('1'), 'px.a8.net', animate('1'), false],
  [vc('892664375', 'https://store.shopping.yahoo.co.jp/a/b.html'), 'ck.jp.ap.valuecommerce.com', vc('892664375', 'https://store.shopping.yahoo.co.jp/a/b.html'), false],
  ['https://item.rakuten.co.jp/book/1/', '楽天', 'https://item.rakuten.co.jp/book/1/', false],
  ['https://www.movic.jp/shop/g/g1/', 'ムービック', 'https://www.movic.jp/shop/g/g1/', false],
  ['https://www.amiami.jp/top/detail/detail?gcode=A', 'あみあみ', 'https://www.amiami.jp/top/detail/detail?gcode=A', false],
  ['https://example.com/a', 'example.com', 'https://example.com/a', false],
];
for (const [url, retailer, to, aff] of same) ok(url, affiliatize(url), { retailer, hasAffiliate: aff, url: to });

// ── SuperGroupies: pid が空の間は素のまま。入れたら MyLink の形 ──
{
  const u = 'https://www.super-groupies.com/products/detail/1';
  const pid = VC.pid.supergroupies;
  ok('SuperGroupies', affiliatize(u), { retailer: 'SuperGroupies', hasAffiliate: !!pid, url: pid ? vc(pid, u) : u });
}

// ── 楽天（サーバー側で包む）──
const raku = (u: string) => `https://hb.afl.rakuten.co.jp/hgc/test.id/?pc=${enc(u)}&m=${enc(u)}`;
for (const u of ['https://item.rakuten.co.jp/book/17313227/', 'https://books.rakuten.co.jp/rb/17313227/', 'https://travel.rakuten.co.jp/yado/tokyo/']) {
  ok(u, rakutenAffiliateUrl(u), raku(u));
  ok(`${u} は成果の付くURL`, isAffiliateUrl(rakutenAffiliateUrl(u)!), true);
}
for (const u of [raku('https://item.rakuten.co.jp/a/b/'), 'https://item.rakuten.co.jp.example.com/a/b/', 'https://a.r10.to/x', 'https://example.com/', 'x']) ok(`包まない: ${u}`, rakutenAffiliateUrl(u), null);
delete process.env.RAKUTEN_AFFILIATE_ID;
ok('IDが無ければ包まない', rakutenAffiliateUrl('https://item.rakuten.co.jp/a/b/'), null);
process.env.RAKUTEN_AFFILIATE_ID = 'test.id';

// 毎日の更新: 素の楽天のリンクにだけ添える。url は変えない・もう包んである販路は触らない
{
  const hit = { price: 100, retailer: '楽天', affiliateUrl: raku('https://item.rakuten.co.jp/a/b/') };
  const plain = { url: 'https://item.rakuten.co.jp/a/b/', affiliateUrl: 'https://item.rakuten.co.jp/a/b/', hasAffiliate: false, pinned: true };
  applyLookup(plain, hit, 't');
  ok('url はそのまま', plain.url, 'https://item.rakuten.co.jp/a/b/');
  ok('開く先は包んだURL', offerUrl(plain), hit.affiliateUrl);
  const had = 'https://hb.afl.rakuten.co.jp/hgc/test.id/?pc=x';
  const wrapped = { url: had, affiliateUrl: had, hasAffiliate: true };
  applyLookup(wrapped, hit, 't');
  ok('包み済みは触らない', wrapped.affiliateUrl, had);
}

// ── 楽天トラベル ──
const now = Date.parse('2026-12-28T03:00:00Z');
ok('日付なし', stayPage('東京', undefined, now), 'https://travel.rakuten.co.jp/yado/tokyo/');
ok('過ぎた日', stayPage('千葉', '2026-12-27', now), 'https://travel.rakuten.co.jp/yado/tiba/');
ok('先すぎる日', stayPage('福岡', '2027-12-01', now), 'https://travel.rakuten.co.jp/yado/hukuoka/');
ok('無い日', stayPage('大阪', '2027-02-30', now), 'https://travel.rakuten.co.jp/yado/osaka/');
ok('知らない場所', stayPage('constructor', '2027-02-20', now), 'https://travel.rakuten.co.jp/');
{
  const q = Object.fromEntries(new URL(stayPage('大阪', '2027-02-28', now)).searchParams);
  ok('月をまたぐ1泊', [q.f_chu, q.f_nen1, q.f_tuki1, q.f_hi1, q.f_nen2, q.f_tuki2, q.f_hi2], ['osaka', '2027', '2', '28', '2027', '3', '1']);
}
{
  const { PREFECTURES } = await import('../src/lib/prefectures.ts');
  const pages = PREFECTURES.map((p) => stayPage(p, undefined, now));
  ok('47都道府県に行き先がある', new Set(pages).size, 47);
  assert(!pages.includes('https://travel.rakuten.co.jp/'));
}

// ── api/search-product の入口 ──
async function call(query: Record<string, string>) {
  const out: { status?: number; body?: unknown; location?: string } = {};
  const res = {
    setHeader() { return res; }, status(s: number) { out.status = s; return res; }, json(b: unknown) { out.body = b; return res; }, end() { return res; },
    redirect(s: number, to: string) { out.status = s; out.location = to; return res; },
  };
  await searchProduct({ method: 'GET', query, headers: {}, socket: {} } as never, res as never);
  return out;
}
ok('?stay= は楽天のアフィリエイトへ転送', await call({ stay: '東京' }), { status: 302, location: raku('https://travel.rakuten.co.jp/yado/tokyo/') });
globalThis.fetch = (async () => new Response(JSON.stringify({ Items: [{ itemName: '商品', itemPrice: 100, itemUrl: 'https://item.rakuten.co.jp/a/b/', shopName: '店', shopCode: 'a', availability: 1 }] }))) as typeof fetch;
{
  const u = 'https://item.rakuten.co.jp/a/b/';
  const r = await call({ url: u });
  const body = r.body as { item: { price: number; title: string }; affiliateUrl: string };
  ok('?url= の商品（前と同じ項目）', [r.status, body.item.price, body.item.title], [200, 100, '商品']);
  ok('?url= に包んだURL', body.affiliateUrl, raku(u));
}
ok('?url= 楽天ブックスは値段なし・リンクだけ', (await call({ url: 'https://books.rakuten.co.jp/rb/1/' })).body, { item: null, affiliateUrl: raku('https://books.rakuten.co.jp/rb/1/') });
ok('引数なしは前と同じ 400', await call({}), { status: 400, body: { error: 'keyword required' } });

console.log(`OK ${n}件`);
