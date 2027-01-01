import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { isHandled, nextSubscription, type RcEvent } from './_subscription.js';

// RevenueCat の Webhook を受けて会員状態（user_private）を更新する。
//
// ここが会員状態の**唯一の書き込み口**。クライアントは決済の成否から会員状態を作らない
// （作れてしまうと、レシート検証を通さずに有料になれる）。書けるのは service_role だけ。
//
// 設計上の要点:
//  - **CANCELLATION では権限を落とさない**。解約は「次から更新しない」という意思表示で、
//    期限までは使える。落とすのは EXPIRATION のとき。解約した印は period_type の後ろの _CANCELED（api/_subscription.ts）
//  - **返金はその場で止める**（'canceled'）。期限が前倒しで届くので、下の「古いイベント」には数えない。
//    返金が取り消されたら（REFUND_REVERSED）戻す。買い切りの返金では会員を止めない
//  - BILLING_ISSUE は 'grace'。支払いが一度失敗しただけで止めると、カードの再発行や
//    残高不足で正規の会員を締め出すことになる（premium.ts は grace を使わせ続ける）
//  - 同じイベントが複数回届きうる。ここでの更新は「状態を上書きする」だけなので何度来ても同じ結果。
//    ただし**古いイベントが後から届くと巻き戻る**ので、期限の新しい情報だけを採用する
//  - 60秒以内に 200 を返す。返さないと 5/10/20/40/80分 の間隔で5回まで再送される
//
// app_user_id は Supabase の user_id（src/lib/billing.ts の configureBilling で揃えてある）。

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();

  // RevenueCat のダッシュボードで設定する共有の秘密。sensitive にすると後で読めなくなるので
  // 通常の環境変数として入れること（8/9に CRON_SECRET で同じ失敗をしている）
  // ダッシュボードの入力例が "Bearer xxx" 形式なので、前置きの有無どちらでも通す。
  // ここで弾くと原因が分かりにくい401になるだけで、防御としての意味は無い
  const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
  const auth = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!secret || auth !== secret) return res.status(401).json({ error: 'Unauthorized' });

  const supabaseUrl = process.env.VITE_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (!supabaseUrl || !serviceKey) return res.status(500).json({ error: 'Server config error' });
  const db = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const event = (req.body as { event?: RcEvent } | undefined)?.event;
  if (!event?.type) return res.status(200).json({ ok: true, skipped: 'no event' });

  const userId = event.app_user_id || event.original_app_user_id;
  // 何が来て何をしたかを残す。届いているのに反映されないときの切り分けがこれ無しでは無理
  console.log('[rc]', event.type, '| user:', userId, '| product:', event.product_id, '| reason:', event.cancel_reason ?? event.expiration_reason);
  // 未知の種別・匿名IDは何もせず200を返す（再送させない）
  if (!userId || !isHandled(event.type)) return res.status(200).json({ ok: true, skipped: event.type });

  let status: string | null | undefined;
  try {
    const { data: current, error: readError } = await db
      .from('user_private')
      .select('subscription_status, subscription_expires_at, subscription_period_type')
      .eq('user_id', userId)
      .maybeSingle();
    // 読めないまま進むと「行が無い人」と取り違える。500 にして送り直してもらう
    if (readError) throw readError;
    const next = nextSubscription(event, current, Date.now());
    if ('skip' in next) {
      console.log('[rc] skipped', userId, next.skip);
      return res.status(200).json({ ok: true, skipped: next.skip });
    }

    const { error } = await db
      .from('user_private')
      .upsert({ user_id: userId, ...next.row }, { onConflict: 'user_id' });
    if (error) throw error;
    // 解約では status を書かない（前のまま）
    status = next.row.subscription_status ?? current?.subscription_status;
    console.log('[rc] updated', userId, '→', status, next.row.subscription_period_type);
  } catch (e) {
    // 500を返すと再送してくれる。握りつぶすと課金が反映されないまま消える
    console.error('[revenuecat-webhook]', event.type, e);
    return res.status(500).json({ error: 'update failed' });
  }

  return res.status(200).json({ ok: true, type: event.type, status });
}
