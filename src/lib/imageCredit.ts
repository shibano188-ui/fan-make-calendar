// 予定の画像の出典（どこの画像か）。詳細画面の画像の下に「画像: ムービック」と出し、元のページへ飛べるようにする。
// App Store のレビューで「権利が怪しい」と言われたため、取ってきた先を見えるようにした（2026-12-06 柴野）

// 画像の住所 → お店・サイトの名前。2026-12 時点の本番で多い順に並べてある
const IMAGE_HOSTS: [RegExp, string][] = [
  [/(^|\.)movic\.jp$/, 'ムービック'],
  [/(^|\.)animate(-onlineshop)?\.(co\.)?jp$/, 'アニメイト'],
  [/^tc-animate\.techorus-cdn\.com$/, 'アニメイト'], // アニメイト通販の画像置き場
  [/\.yimg\.jp$/, 'Yahoo!ショッピング'],
  [/(^|\.)kadokawa\.co\.jp$/, 'カドカワストア'],
  [/(^|\.)collabo-cafe\.com$/, 'コラボカフェ'],
  [/(^|\.)twimg\.com$/, 'X'],
  [/^prcdn\.freetls\.fastly\.net$/, 'PR TIMES'],
];

// Shopify の画像は cdn.shopify.com から来るので、リンク先のお店の名前を使う
const SHOP_HOSTS: [RegExp, string][] = [
  [/(^|\.)chiikawamarket\.jp$/, 'ちいかわマーケット'],
  [/(^|\.)jumpshop-benelic\.com$/, 'ジャンプショップ'],
  [/(^|\.)bsofficialstore\.com$/, 'BLACK STAR 公式ストア'],
];

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return null; } };
const nameOf = (host: string, table: [RegExp, string][]) => table.find(([re]) => re.test(host))?.[1] ?? null;
// 末尾2つ（movic.jp）が同じなら同じサイトとみなす。リンクを出典の飛び先に使うかの判定
const site = (host: string) => host.split('.').slice(-2).join('.');

/** 画像1枚目の出典。ユーザーが上げた画像（Supabase）や住所が読めないものは null（出さない） */
export function imageCredit(imageUrl: string | undefined, links: string[], sourceUrl?: string): { label: string; href: string | null } | null {
  if (!imageUrl) return null;
  const host = hostOf(imageUrl);
  if (!host || host.endsWith('supabase.co')) return null;

  if (host === 'cdn.shopify.com') {
    const link = links.find((l) => hostOf(l));
    const lh = link ? hostOf(link)! : null;
    return lh ? { label: nameOf(lh, SHOP_HOSTS) ?? lh.replace(/^www\./, ''), href: link! } : null;
  }
  // X の画像は元のポストへ
  if (host.endsWith('twimg.com')) return { label: 'X', href: sourceUrl ?? null };

  const label = nameOf(host, IMAGE_HOSTS);
  // 飛び先は、同じサイト（または同じ名前のお店）のリンク。無ければ画像のサイトの入口
  const same = links.find((l) => { const h = hostOf(l); return h && (site(h) === site(host) || (label && nameOf(h, IMAGE_HOSTS) === label)); });
  if (same) return { label: label ?? host.replace(/^www\./, ''), href: same };
  if (host.startsWith('tc-animate.')) return { label: 'アニメイト', href: 'https://www.animate-onlineshop.jp/' };
  return { label: label ?? host.replace(/^www\./, ''), href: `https://${host}/` };
}
