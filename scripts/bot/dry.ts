// 一時: DB に書かずに試す（main には入れない）
import { fetchProductList, excludeRegistered } from '../../api/_listsource.js';
import { listEvents } from '../../api/_listgroup.js';
import { listReleases, readRelease } from '../../api/_prtimes.js';
import { extractWithRetry, forceOrderMade, EXTRACT_PROMPT_RELEASE } from '../../api/parse-event.js';
const list = await fetchProductList('https://chiikawamarket.jp/collections/re20261126');
if (list) {
  const { list: fresh } = await excludeRegistered(list);
  const evs = await listEvents({ ...fresh, title: '' }, 'ちいかわ');
  console.log('restock products', list.products.length, 'unregistered', fresh.products.length, 'events', evs.length);
  for (const e of evs.slice(0, 12)) console.log('  ', e.date, e.title.slice(0, 50), e.offers.length);
} else console.log('READ FAIL');
const rs = (await listReleases('ちいかわ')) ?? [];
for (const r of rs.filter((x) => /東京ばな奈|POP UP/.test(x.title))) {
  const rel = await readRelease(r.url);
  if (!rel) continue;
  const d = new Date(Date.parse(r.publishedAt) + 9 * 3600_000).toISOString().slice(0, 10);
  const context = `リリース配信日: ${d}\n題名: ${r.title}\n\n${rel.text}`;
  const parsed = (await extractWithRetry(EXTRACT_PROMPT_RELEASE, context, 1500)) as Record<string, unknown>[];
  forceOrderMade(parsed, context);
  console.log('\n###', r.title);
  for (const p of parsed) console.log(JSON.stringify({ title: p.title, date: p.date, endDate: p.endDate, time: p.time, endTime: p.endTime, link: p.link, schedules: p.schedules, memo: p.memo }));
}
