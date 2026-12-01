// 一時: DB に書かずに試す（main には入れない）
import { createClient } from '@supabase/supabase-js';
import { getJson, fetchShopifyCollection } from '../../api/_shopify.js';
import { listReleases, readRelease } from '../../api/_prtimes.js';
import { extractWithRetry, forceOrderMade, EXTRACT_PROMPT_RELEASE } from '../../api/parse-event.js';
const db = createClient(process.env.VITE_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
// 再入荷の照合（読むだけ）
const got = await getJson<{ collections?: { handle: string; published_at?: string }[] }>('https://chiikawamarket.jp/collections.json?limit=250');
const day = (n: number) => new Date(Date.now() + 9 * 3600_000 + n * 86400_000).toISOString().slice(0, 10).replace(/-/g, '');
const cols = (got?.collections ?? []).filter((c) => { const d = c.handle.match(/^re(\d{8})$/)?.[1]; return !!d && d >= day(-7) && d <= day(7); });
console.log('restock cols', cols.map((c) => `${c.handle} ${c.published_at}`));
for (const c of cols.slice(0, 2)) {
  const col = await fetchShopifyCollection(`https://chiikawamarket.jp/collections/${c.handle}`);
  let hit = 0; const samples: string[] = [];
  for (const p of col?.products ?? []) {
    const { data } = await db.from('events').select('id, title, event_date').eq('pool', 0).filter('offers', 'cs', JSON.stringify([{ url: p.url }])).limit(5);
    if (data?.length) { hit++; if (samples.length < 5) samples.push(`${data[0].event_date} ${data[0].title}`); }
  }
  console.log(c.handle, 'products', col?.products.length ?? 'READ FAIL', 'matched', hit, samples);
}
// PR TIMES
const list = (await listReleases('ちいかわ')) ?? [];
for (const r of list.filter((x) => x.title.includes('ちいかわ')).slice(0, 6)) {
  const rel = await readRelease(r.url);
  if (!rel) continue;
  const d = new Date(Date.parse(r.publishedAt) + 9 * 3600_000).toISOString().slice(0, 10);
  const context = `リリース配信日: ${d}\n題名: ${r.title}\n\n${rel.text}`;
  const parsed = (await extractWithRetry(EXTRACT_PROMPT_RELEASE, context, 1500).catch((e) => [{ error: String(e) }])) as Record<string, unknown>[];
  forceOrderMade(parsed, context);
  console.log('\n###', r.title);
  for (const p of parsed) console.log(JSON.stringify({ title: p.title, date: p.date, endDate: p.endDate, pref: p.prefecture, order: p.isOrderMade, pre: [p.preorderStart, p.preorderStartTime, p.preorderEnd, p.preorderEndTime], link: p.link, schedules: p.schedules }));
}
