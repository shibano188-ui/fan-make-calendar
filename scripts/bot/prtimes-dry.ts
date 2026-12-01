// 一時: PR TIMES の読み取りを DB に書かずに試す（main には入れない）
import { listReleases, readRelease } from '../../api/_prtimes.js';
import { extractWithRetry, forceOrderMade, EXTRACT_PROMPT_RELEASE } from '../../api/parse-event.js';
const list = (await listReleases('ちいかわ')) ?? [];
for (const r of list.filter((x) => x.title.includes('ちいかわ'))) {
  const rel = await readRelease(r.url);
  if (!rel) { console.log('READ FAIL', r.url); continue; }
  const day = new Date(Date.parse(r.publishedAt) + 9 * 3600_000).toISOString().slice(0, 10);
  const context = `リリース配信日: ${day}\n題名: ${r.title}\n\n${rel.text}`;
  const parsed = (await extractWithRetry(EXTRACT_PROMPT_RELEASE, context, 1200).catch((e) => [{ error: String(e) }])) as Record<string, unknown>[];
  forceOrderMade(parsed, context);
  console.log('\n###', r.title);
  for (const p of parsed) console.log(JSON.stringify({ title: p.title, date: p.date, endDate: p.endDate, time: p.time, endTime: p.endTime, categories: p.categories, prefecture: p.prefecture, locationDetail: p.locationDetail, isOrderMade: p.isOrderMade, memo: p.memo }));
}
