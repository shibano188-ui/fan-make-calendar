import type { VercelRequest, VercelResponse } from '@vercel/node';
import { rateLimited } from './_ratelimit.js';
import { searchCandidatesWithMeta, lookupByUrl, rakutenAffiliateUrl } from './_product-search.js';
import { stayPage } from './_stay.js';

// 商品候補検索（購入リンク補完・価格取得）。検索ロジック本体は _product-search.ts に集約。
// ?url= … 貼られた商品ページのURLから、その商品の価格・在庫を取る（リンクの追加・差し替え直後に使う）。
//          楽天の商品ページなら、アフィリエイトで包んだURL（affiliateUrl）も返す。
// ?stay= … 都道府県（＋ in=泊まる日）から、楽天トラベルの宿の一覧へ転送する（イベントの詳細のリンク。src/lib/stay.ts）。
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  // 外の API を呼ばないので、検索の回数の枠より前に返す。同じ行き先は CDN に1日置く
  const stay = (req.query.stay as string | undefined)?.trim();
  if (stay) {
    const page = stayPage(stay, (req.query.in as string | undefined)?.trim());
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400');
    return res.redirect(302, rakutenAffiliateUrl(page) ?? page);
  }

  if (await rateLimited('search', req, res)) return;

  const url = (req.query.url as string | undefined)?.trim();
  if (url) return res.status(200).json({ item: await lookupByUrl(url), affiliateUrl: rakutenAffiliateUrl(url) });

  const keyword = (req.query.keyword as string | undefined)?.trim();
  if (!keyword) return res.status(400).json({ error: 'keyword required' });

  const { items, animateTotal } = await searchCandidatesWithMeta(keyword);
  return res.status(200).json({ items, animateTotal });
}
