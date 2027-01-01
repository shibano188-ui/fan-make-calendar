// RevenueCat の知らせ1通から、会員状態（user_private）に書く値を決める。DB には触らない（revenuecat-webhook.ts が書く）。
//
// 解約しても期限までは使えるので、解約では subscription_status を変えず、subscription_period_type の後ろに _CANCELED を付ける。
// status を 'canceled' にすると、画面もサーバーも期限を見ずに止める。古い iOS の画面は直せないので、保存する値の方で分ける。
// 後ろに付けるのは、お試し中に解約した人へ「料金がかかります」の通知を組まないため（premium.ts は 'TRIAL' の時だけ組む）。
// 'canceled' は返金だけ

export type RcEvent = {
  id?: string;
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  product_id?: string;
  expiration_at_ms?: number | null;
  grace_period_expiration_at_ms?: number | null;   // BILLING_ISSUE だけ
  event_timestamp_ms?: number;
  period_type?: string;   // TRIAL / NORMAL / INTRO
  store?: string;
  cancel_reason?: string;
  expiration_reason?: string;
};

type Status = 'active' | 'grace' | 'canceled' | 'free';

/** 保存済みの会員状態（user_private の行） */
export type SubscriptionRow = {
  subscription_status?: string | null;
  subscription_plan?: string | null;
  subscription_expires_at?: string | null;
  subscription_period_type?: string | null;
  payment_provider?: string | null;
};

/** イベント種別から会員状態を決める。未知の種別は無視する（null）。 */
function statusOf(type: string): Status | null {
  switch (type) {
    case 'INITIAL_PURCHASE':
    case 'RENEWAL':
    case 'PRODUCT_CHANGE':
    case 'UNCANCELLATION':
    case 'SUBSCRIPTION_EXTENDED':
    case 'REFUND_REVERSED':   // 返金の取り消し（App Store だけ）。支払い済みに戻るので、止めたままにしない
      return 'active';
    case 'BILLING_ISSUE':
      return 'grace';
    case 'EXPIRATION':
    case 'TRANSFER':
      return 'free';
    default:
      return null;   // TEST / NON_RENEWING_PURCHASE など。SUBSCRIPTION_PAUSED は「期間の終わりに止まる」予約で、止まるときは EXPIRATION が届く
  }
}

/** 商品IDからプラン名（monthly / yearly）を取る。ストアで形が違う。
 *  Play      : `premium:monthly`（subId:basePlanId）
 *  App Store : `jp.llp.fanhive.premium.monthly`（逆ドメイン）
 *  どちらでもなければ受け取ったIDをそのまま残す（後から何が来たか分かるように）。 */
function planOf(productId: string | undefined): string | null {
  if (!productId) return null;
  const base = productId.includes(':')
    ? productId.split(':')[1]
    : (productId.split('.').pop() ?? productId);
  return base === 'monthly' || base === 'yearly' ? base : productId;
}

/** 会員状態を変える知らせか。TEST などは DB を読む前に返す（利用者の id の形でなく、読むと失敗するため） */
export const isHandled = (type: string): boolean => type === 'CANCELLATION' || statusOf(type) !== null;

const CANCELED = '_CANCELED';

/** 知らせ1通で書く列。current は保存済みの行（無ければ null）。書かないときは skip に理由 */
export function nextSubscription(event: RcEvent, current: SubscriptionRow | null, now: number): { row: SubscriptionRow } | { skip: string } {
  const type = event.type ?? '';
  const cancel = type === 'CANCELLATION';
  if (!isHandled(type)) return { skip: type };

  // 支払いの失敗では expiration_at_ms がもう過ぎている。猶予の終わりを期限にしないと、grace にしても使えない
  const issue = type === 'BILLING_ISSUE';
  const exp = Math.max(event.expiration_at_ms || 0, (issue && event.grace_period_expiration_at_ms) || 0) || null;
  const known = Date.parse(current?.subscription_expires_at ?? '') || null;
  const row = (expiresAt: number | null, periodType: string | null): SubscriptionRow => ({
    subscription_plan: planOf(event.product_id),
    subscription_expires_at: expiresAt === null ? null : new Date(expiresAt).toISOString(),
    subscription_period_type: periodType,
    payment_provider: event.store ?? 'play_store',
  });

  // 期限が無いのは買い切りの知らせ。会員の期間とは関係が無いので、返金でも会員は止めない。
  // 解約と返金の取り消しは、期限が無いまま active にすると、ずっと使えてしまう
  if (!exp && (cancel || type === 'REFUND_REVERSED')) return { skip: 'no expiration' };

  // 返金は期限が前倒しで届くので、下の巻き戻り防止より先に見る（通すと捨てられ、返金しても止まらない）。
  // 期限を今に縮めるのは、年払いを返金した人が月払いを買い直したときに、その購入が古い知らせとして捨てられないため
  const refund = cancel ? event.cancel_reason === 'CUSTOMER_SUPPORT'
    : type === 'EXPIRATION' && (event.expiration_reason === 'CUSTOMER_SUPPORT' || event.expiration_reason === 'DEVELOPER_INITIATED');
  if (refund) {
    return { row: { subscription_status: cancel ? 'canceled' : 'free', ...row(Math.min(exp ?? known ?? now, now), event.period_type ?? null) } };
  }

  // 支払いの失敗では BILLING_ISSUE も届く。そちらの grace を打ち消さない
  if (cancel && event.cancel_reason === 'BILLING_ERROR') return { skip: 'billing error' };

  // 巻き戻り防止: 保存済みの期限より古い情報で上書きしない（順序が入れ替わって届くことがある）
  // 猶予が終わった知らせだけは、保存した猶予の終わりより前の期限で届くので通す
  const graceOver = current?.subscription_status === 'grace' && type === 'EXPIRATION' && event.expiration_reason === 'BILLING_ERROR';
  if (exp && known && exp < known && !graceOver) return { skip: 'stale' };

  // 猶予はお試しの後。TRIAL のままだと「料金がかかります」の通知が猶予の終わりに合わせて組まれる
  if (!cancel) return { row: { subscription_status: statusOf(type), ...row(exp, issue ? 'NORMAL' : event.period_type ?? null) } };

  // ここからは、ふつうの解約（次から更新しない）。期限なしは上で返しているので、exp は必ずある
  const was = current?.subscription_status ?? 'free';
  const base = event.period_type ?? current?.subscription_period_type?.replace(CANCELED, '') ?? 'NORMAL';
  const canceled = row(exp, base + CANCELED);
  if (was === 'active' || was === 'grace') return { row: canceled };
  // 返金の後に届いた解約で、生き返らせない
  if (was === 'canceled') return { skip: 'refunded' };
  if (known && known >= exp!) return { skip: 'expired' };
  return { row: { subscription_status: exp! > now ? 'active' : 'free', ...canceled } };
}
