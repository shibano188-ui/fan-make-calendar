-- 動画用のアカウント（video@fanhive.jp）を、運営と同じ「課金なしの有料扱い」にする（柴野・2026-12-02）。
-- インスタの動画を撮るとき、広告とプレミアムの案内が映らないように。
-- 支払い方法 'staff' なので、ダッシュボードの有料会員数には数えない（2026-09-28-staff-premium.sql と同じ形）。
-- このアカウントは本番にしか無いので、dev では試せない（同じ形の SQL は 2026-09-28 に本番で流してある）。
-- 戻すとき: update public.user_private set subscription_status = 'free', payment_provider = null, subscription_plan = null
--           where user_id = 'ad303ac5-82fd-4799-91b6-98cc55d0ef08';
--
-- 適用：
--   本番……2026-12-02 柴野（SQL Editor）

insert into public.user_private (user_id, subscription_status, subscription_plan, subscription_expires_at, payment_provider)
values ('ad303ac5-82fd-4799-91b6-98cc55d0ef08', 'active', 'staff', null, 'staff')
on conflict (user_id) do update
  set subscription_status     = excluded.subscription_status,
      subscription_plan       = excluded.subscription_plan,
      subscription_expires_at = excluded.subscription_expires_at,
      payment_provider        = excluded.payment_provider;

select u.email, p.subscription_status, p.payment_provider
  from public.user_private p join auth.users u on u.id = p.user_id
 where p.user_id = 'ad303ac5-82fd-4799-91b6-98cc55d0ef08';
