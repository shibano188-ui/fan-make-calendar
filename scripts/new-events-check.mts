// 新着まとめの1通（文面と押した先）の確かめ。DB にも外にもつながない（fetch を丸ごと差し替える）。
// 実行: npm run check:new-events
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { digestMessage, type DeadlineItem } from '../api/_deadlines.ts';

let n = 0;
const ok = (name: string, got: unknown, want: unknown) => { assert.deepEqual(got, want, name); n++; };

// ── 文面を組み立てる所 ──
const A: [string, string] = ['w1', '作品A'], B: [string, string] = ['w2', '作品B'];
const item = { id: 'e1', title: '缶バッジ' };
const dl = (id: string): DeadlineItem => ({ id, workId: 'w1', workName: '作品A', title: '締切の品', day: 'today' });
const msg = (count: number, works: [string, string][], more: Partial<Parameters<typeof digestMessage>[0]> = {}) =>
  digestMessage({ count, restocks: 0, works: new Map(works), deadlines: [], newItem: item, ...more });

ok('1件', msg(1, [A]), { title: '【作品A】新しい予定が1件', body: '「缶バッジ」', path: '/item/e1' });
const long = 'あ'.repeat(200);
ok('題名が長い', msg(1, [A], { newItem: { id: 'e1', title: long } }).body, `「${long}」`);
for (const t of ['', ' 　']) ok('題名が空', msg(1, [A], { newItem: { id: 'e1', title: t } }), { title: '【作品A】新しい予定が1件', body: '追加された予定を見る', path: '/item/e1' });
ok('1件で作品の名前が無い', msg(1, [['w1', '']]), { title: 'フォロー中の作品に新しい予定が1件', body: '「缶バッジ」', path: '/item/e1' });
// ここから下は前と同じまま
ok('2件', msg(2, [A]), { title: '【作品A】新しい予定が2件', body: '追加された予定を見る', path: '/?story=w1' });
ok('2件で作品が2つ', msg(2, [A, B]), { title: 'フォロー中の作品に新しい予定が2件', body: '作品A / 作品B', path: '/' });
ok('新着1件と再入荷1件', msg(1, [A], { restocks: 1 }), { title: '【作品A】新しい予定が1件・再入荷が1件', body: '追加された予定を見る', path: '/?story=w1' });
ok('再入荷1件', msg(0, [A], { restocks: 1, newItem: null }), { title: '【作品A】再入荷が1件', body: '再入荷した予定を見る', path: '/?story=w1' });
ok('新着0件・締切1件', msg(0, [], { deadlines: [dl('d1')], newItem: null }), { title: '【作品A】今日が予約締切', body: '「締切の品」', path: '/item/d1' });
ok('新着1件・締切1件', msg(1, [A], { deadlines: [dl('d1')] }), { title: '【作品A】今日が予約締切 1件・新しい予定が1件', body: '「締切の品」', path: '/?story=week' });
ok('9時以外の回（newItem なし）', msg(1, [A], { newItem: null }), { title: '【作品A】新しい予定が1件', body: '追加された予定を見る', path: '/?story=w1' });

// ── 配信の入口から、FCM に渡す中身まで ──
Object.assign(process.env, {
  CRON_SECRET: 'x', VITE_SUPABASE_URL: 'http://mock.invalid', SUPABASE_SERVICE_ROLE_KEY: 'x',
  FIREBASE_PROJECT_ID: 'mock', FIREBASE_CLIENT_EMAIL: 'mock@mock.invalid',
  FIREBASE_PRIVATE_KEY: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
});
type Tables = Record<string, unknown[]>;
type Sent = { title: string; body: string; data: unknown };
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
async function run(slot: string, tables: Tables): Promise<{ sent: Sent[]; logs: Record<string, unknown>[] }> {
  const sent: Sent[] = [], logs: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === 'oauth2.googleapis.com') return json({ access_token: 't', expires_in: 3600 });
    if (url.host === 'fcm.googleapis.com') {
      const { message: m } = JSON.parse(String(init?.body));
      sent.push({ ...m.notification, data: m.data });
      return json({ name: 'ok' });
    }
    assert.equal(url.host, 'mock.invalid', '外へは出ない');
    const table = url.pathname.split('/').pop()!;
    if (init?.method && init.method !== 'GET') {
      const body = JSON.parse(String(init.body ?? '[]'));
      if (table === 'notifications') logs.push(...body);
      return json(body);
    }
    if (table === 'events' && url.searchParams.has('restocked_at')) return json(tables.restocked ?? []);
    if (table === 'events' && !url.searchParams.has('created_at')) return json([]);
    return json(tables[table] ?? []);
  }) as typeof fetch;
  const { default: handler } = await import('../api/notify-new-events.ts');
  let status = 0;
  const res = { status(s: number) { status = s; return this; }, json() { return this; } };
  await handler({ query: { slot }, headers: { authorization: 'Bearer x' } } as never, res as never);
  assert.equal(status, 200);
  return { sent, logs };
}
const at = new Date(Date.now() - 3600_000).toISOString();
const ev = (id: string, title: string | null, [wid, name]: [string, string], author = 'bot') => ({ id, title, work_id: wid, author_id: author, created_at: at, works: { name } });
const base: Tables = {
  participations: [{ user_id: 'u1', work_id: 'w1' }, { user_id: 'u1', work_id: 'w2' }],
  push_tokens: [{ user_id: 'u1', token: 't1' }],
};
const one = { title: '【作品A】新しい予定が1件', body: '「缶バッジ」', data: { path: '/item/e1' } };

ok('0件は送らない', await run('daily', base), { sent: [], logs: [] });
const r1 = await run('daily', { ...base, events: [ev('e1', '缶バッジ', A)] });
ok('1件の通知', r1.sent, [one]);
ok('お知らせの一覧も同じ行き先', r1.logs.map((l) => [l.title, l.body, l.path]), [[one.title, one.body, one.data.path]]);
ok('自分の投稿は数えず、残りの1件を開く', (await run('daily', { ...base, events: [ev('e0', '自分の', A, 'u1'), ev('e1', '缶バッジ', A)] })).sent, [one]);
ok('題名が無い', (await run('daily', { ...base, events: [ev('e1', null, A)] })).sent, [{ ...one, body: '追加された予定を見る' }]);
ok('2件で作品が2つ', (await run('daily', { ...base, events: [ev('e1', '缶バッジ', A), ev('e2', 'ぬい', B)] })).sent,
  [{ title: 'フォロー中の作品に新しい予定が2件', body: '作品A / 作品B', data: { path: '/' } }]);
ok('すぐの回は前のまま', (await run('instant', { ...base, events: [ev('e1', '缶バッジ', A)], user_private: [{ user_id: 'u1', subscription_status: 'active', subscription_expires_at: null }] })).sent,
  [{ title: '【作品A】新しい予定が1件', body: '追加された予定を見る', data: { path: '/?story=w1' } }]);

console.log(`新着まとめ: ${n}件 すべて合っています`);
