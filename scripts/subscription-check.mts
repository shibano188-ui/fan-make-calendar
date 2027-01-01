// 会員状態の決め方（解約・返金・お試し）の確かめ。DB にも外にもつながない。
// 実行: npm run check:subscription
import assert from 'node:assert/strict';
import { nextSubscription, type RcEvent, type SubscriptionRow } from '../api/_subscription.ts';
import { premiumActive } from '../api/_alerts.ts';

const DAY = 86400_000;
const now = Date.now();
const day = (n: number) => now + n * DAY;
const ms = (t: number) => new Date(t).toISOString();

type Step = RcEvent & { at?: number };
const MONTHLY = 'jp.llp.fanhive.premium.monthly', YEARLY = 'premium:yearly';
const ev = (type: string, exp: number | null, more: Partial<Step> = {}): Step =>
  ({ type, expiration_at_ms: exp, period_type: 'NORMAL', product_id: MONTHLY, store: 'APP_STORE', ...more });
const buy = ev('INITIAL_PURCHASE', day(20));
const trial = ev('INITIAL_PURCHASE', day(20), { period_type: 'TRIAL' });
const cancel = (exp: number | null = day(20), more: Partial<Step> = {}) => ev('CANCELLATION', exp, { cancel_reason: 'UNSUBSCRIBE', ...more });
const refund = (exp: number | null, more: Partial<Step> = {}) => ev('CANCELLATION', exp, { cancel_reason: 'CUSTOMER_SUPPORT', ...more });

/** 知らせを順に当てて、行と、最後の skip の理由を返す */
function play(steps: Step[], start: SubscriptionRow | null = null): { row: SubscriptionRow | null; skip: string | null } {
  let row = start, skip: string | null = null;
  for (const { at, ...e } of steps) {
    const r = nextSubscription(e, row, at ?? now);
    skip = 'skip' in r ? r.skip : null;
    if ('row' in r) row = { ...row, ...r.row };
  }
  return { row, skip };
}
/** 画面（premium.ts の isPremiumActive。古い iOS も同じ）とサーバー（_alerts.ts の premiumActive）の両方で有効か */
function live(row: SubscriptionRow | null, at = now): boolean {
  const s = row?.subscription_status ?? 'free', x = row?.subscription_expires_at ?? null;
  const app = (s === 'active' || s === 'grace') && (!x || Date.parse(x) > at);
  if (at === now) assert.equal(premiumActive(s, x), app, '画面とサーバーの判定が同じ');
  return app;
}

let n = 0;
const ok = (name: string, got: unknown, want: unknown) => { assert.deepEqual(got, want, name); n++; };
const see = (steps: Step[], start: SubscriptionRow | null = null) => {
  const { row, skip } = play(steps, start);
  return [live(row), row?.subscription_status ?? null, row?.subscription_period_type ?? null, skip];
};

ok('購入 → 解約は期限まで有効', see([buy, cancel()]), [true, 'active', 'NORMAL_CANCELED', null]);
ok('解約 → 期限を過ぎたら知らせが無くても無効', live(play([buy, cancel()]).row, day(21)), false);
ok('解約 → 期限切れ', see([buy, cancel(), ev('EXPIRATION', day(20), { expiration_reason: 'UNSUBSCRIBE' })]), [false, 'free', 'NORMAL', null]);
ok('お試し → 解約は有効・料金の通知は組まない', see([trial, cancel(day(20), { period_type: 'TRIAL' })]), [true, 'active', 'TRIAL_CANCELED', null]);
ok('お試し → 解約（period_type の無い知らせ）', see([trial, cancel(day(20), { period_type: undefined })]), [true, 'active', 'TRIAL_CANCELED', null]);
const back = ev('UNCANCELLATION', day(20), { period_type: 'TRIAL' });
ok('お試しの解約の取り消し', see([trial, cancel(day(20), { period_type: 'TRIAL' }), back]), [true, 'active', 'TRIAL', null]);
ok('取り消し → 更新', see([trial, cancel(day(20), { period_type: 'TRIAL' }), back, ev('RENEWAL', day(50))]), [true, 'active', 'NORMAL', null]);

ok('返金（期限が前倒し）', see([buy, refund(now - 60_000)]), [false, 'canceled', 'NORMAL', null]);
ok('返金（期限がそのまま）', see([buy, refund(day(20))]), [false, 'canceled', 'NORMAL', null]);
ok('買い切りの返金（期限なし）では会員を止めない', see([buy, refund(null, { product_id: 'noads' })]), [true, 'active', 'NORMAL', 'no expiration']);
ok('行が無い人に、買い切りの返金', see([refund(null, { product_id: 'noads' })]), [false, null, null, 'no expiration']);
ok('返金の期限は今まで縮める', play([buy, refund(day(20))]).row?.subscription_expires_at, ms(now));
ok('返金 → 自動更新を切った解約で生き返らない', see([buy, refund(now - 60_000), cancel()]), [false, 'canceled', 'NORMAL', 'refunded']);
{
  const { row } = play([ev('INITIAL_PURCHASE', day(300), { product_id: YEARLY }), refund(day(300), { product_id: YEARLY }), ev('INITIAL_PURCHASE', day(30))]);
  ok('年払いを返金 → 月払いを買い直す', [live(row), row?.subscription_plan, row?.subscription_expires_at], [true, 'monthly', ms(day(30))]);
}
const reversed = (exp: number | null, more: Partial<Step> = {}) => ev('REFUND_REVERSED', exp, { product_id: YEARLY, ...more });
const yearly = ev('INITIAL_PURCHASE', day(300), { product_id: YEARLY });
for (const [name, exp] of [['前倒し', now - 60_000], ['そのまま', day(300)]] as const) {
  const { row } = play([yearly, refund(exp, { product_id: YEARLY }), reversed(day(300))]);
  ok(`返金（期限が${name}） → 返金の取り消しで戻る`, [live(row), row?.subscription_status, row?.subscription_plan, row?.subscription_expires_at], [true, 'active', 'yearly', ms(day(300))]);
}
ok('返金 → 期間が終わった後の取り消しでは戻らない', live(play([buy, refund(now - 60_000), { ...reversed(day(20)), at: day(30) }]).row, day(30)), false);
ok('期限なしの返金の取り消し', see([buy, refund(now - 60_000), reversed(null)]), [false, 'canceled', 'NORMAL', 'no expiration']);
ok('解約 → 返金', see([buy, cancel(), refund(now - 60_000)]), [false, 'canceled', 'NORMAL', null]);
ok('返金の期限切れだけが届く', see([buy, ev('EXPIRATION', now - 60_000, { expiration_reason: 'CUSTOMER_SUPPORT' })]), [false, 'free', 'NORMAL', null]);

const renewed = [buy, ev('RENEWAL', day(50))];
ok('更新の後の古い解約', see([...renewed, cancel(day(20))]), [true, 'active', 'NORMAL', 'stale']);
ok('更新の後の古い期限切れ', see([...renewed, ev('EXPIRATION', day(20), { expiration_reason: 'UNSUBSCRIBE' })]), [true, 'active', 'NORMAL', 'stale']);
ok('支払いの失敗の解約は猶予を打ち消さない', see([buy, ev('BILLING_ISSUE', day(20)), cancel(day(20), { cancel_reason: 'BILLING_ERROR' })]), [true, 'grace', 'NORMAL', 'billing error']);
{
  const ended = ev('INITIAL_PURCHASE', day(-0.1), { at: day(-30), period_type: 'TRIAL' });
  const issue = ev('BILLING_ISSUE', day(-0.1), { grace_period_expiration_at_ms: day(16), period_type: 'TRIAL' });
  const failed = cancel(day(-0.1), { cancel_reason: 'BILLING_ERROR' });
  const over = ev('EXPIRATION', day(-0.1), { expiration_reason: 'BILLING_ERROR' });
  ok('支払いの失敗 → 猶予の終わりまで有効・料金の通知は組まない', see([ended, issue, failed]), [true, 'grace', 'NORMAL', 'billing error']);
  ok('猶予の終わりを過ぎたら知らせが無くても無効', live(play([ended, issue]).row, day(17)), false);
  ok('猶予 → 支払えた', see([ended, issue, ev('RENEWAL', day(30))]), [true, 'active', 'NORMAL', null]);
  ok('猶予 → 支払えずに終わる', see([ended, issue, over]), [false, 'free', 'NORMAL', null]);
  ok('猶予の無い支払いの失敗', see([ended, { ...issue, grace_period_expiration_at_ms: null }]), [false, 'grace', 'NORMAL', null]);
  ok('支払えた後に届いた、古い支払いの失敗', see([ended, ev('RENEWAL', day(30)), issue]), [true, 'active', 'NORMAL', 'stale']);
}
ok('行が無い人に解約が先に届く', see([cancel()]), [true, 'active', 'NORMAL_CANCELED', null]);
ok('行が無い人に、期限の過ぎた解約', see([cancel(day(-1))]), [false, 'free', 'NORMAL_CANCELED', null]);
ok('期限切れの後に届いた解約で生き返らない', see([buy, ev('EXPIRATION', day(20)), cancel()]), [false, 'free', 'NORMAL', 'expired']);
ok('期限なしの解約', see([buy, cancel(null)]), [true, 'active', 'NORMAL', 'no expiration']);
ok('行が無い人に、期限なしの解約', see([cancel(null)]), [false, null, null, 'no expiration']);
ok('同じ解約が2回', see([buy, cancel(), cancel()]), see([buy, cancel()]));
ok('同じ返金が2回', see([buy, refund(now - 60_000), refund(now - 60_000)]), see([buy, refund(now - 60_000)]));
ok('一時停止の予約では止めない', see([buy, ev('SUBSCRIPTION_PAUSED', day(20))]), [true, 'active', 'NORMAL', 'SUBSCRIPTION_PAUSED']);
ok('一時停止の予約 → 期間の終わりで止まる', see([buy, ev('SUBSCRIPTION_PAUSED', day(20)), ev('EXPIRATION', day(20), { expiration_reason: 'SUBSCRIPTION_PAUSED' })]), [false, 'free', 'NORMAL', null]);
ok('知らない種別', see([buy, ev('TEST', null)]), [true, 'active', 'NORMAL', 'TEST']);

// Webhook そのもの。Supabase への通信だけ偽の応答にして、書く中身と返事を見る
{
  process.env.REVENUECAT_WEBHOOK_SECRET = 's';
  process.env.VITE_SUPABASE_URL = 'http://db.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
  const { default: webhook } = await import('../api/revenuecat-webhook.ts');
  const quiet = { log: console.log, error: console.error };
  const call = async (event: RcEvent, read: { status: number; body: unknown }) => {
    const wrote: unknown[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify(read.body), { status: read.status, headers: { 'Content-Type': 'application/json' } });
      wrote.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    let status = 200, body: unknown;
    const res = { status(c: number) { status = c; return res; }, json(b: unknown) { body = b; return res; }, end() { return res; } };
    console.log = console.error = () => {};
    try {
      await webhook({ method: 'POST', headers: { authorization: 'Bearer s' }, body: { event: { app_user_id: 'u', ...event } } } as never, res as never);
    } finally { Object.assign(console, quiet); }
    return { status, body, wrote };
  };
  const row = { subscription_status: 'active', subscription_expires_at: ms(day(20)), subscription_period_type: 'NORMAL' };
  const cols = { user_id: 'u', subscription_plan: 'monthly', subscription_expires_at: ms(day(20)), payment_provider: 'APP_STORE' };
  ok('Webhook: 解約では status の列を書かない', await call(cancel(), { status: 200, body: [row] }),
    { status: 200, body: { ok: true, type: 'CANCELLATION', status: 'active' }, wrote: [{ ...cols, subscription_period_type: 'NORMAL_CANCELED' }] });
  ok('Webhook: 古い知らせは書かずに 200', await call(cancel(day(1)), { status: 200, body: [row] }), { status: 200, body: { ok: true, skipped: 'stale' }, wrote: [] });
  ok('Webhook: TEST は読まずに 200', await call(ev('TEST', null), { status: 400, body: { message: 'uuid' } }), { status: 200, body: { ok: true, skipped: 'TEST' }, wrote: [] });
  ok('Webhook: 読めないときは書かずに 500', await call(buy, { status: 400, body: { message: 'x' } }), { status: 500, body: { error: 'update failed' }, wrote: [] });
}

console.log(`OK ${n}件`);
