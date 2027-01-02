-- =========================================================
-- アフィリエイトの金額を、月1回、手で入れる（ひな形・2027-01-02）
--
-- 金額は ASP の管理画面にしか無い。ダッシュボードの「アフィリエイトの金額」がこの行を読む
-- 新しい表・列は要らない（metrics_daily に source='affiliate' で入れる）
--
-- 入れ方
--   1. 月（day）を書き換える。成果が出た月の1日（日本時間の月）
--   2. null を、管理画面の円の数字に書き換える。0円なら 0
--      null のまま流すと止まる（value は空にできない列）。見ていない ASP の行は消してから流す
--   3. 前の2か月も、未確定が確定に変わるので、同じ形で入れ直す（同じ月は上書きになる）
--
-- 適用: 開発……まだ
--       本番……まだ（毎月、柴野が流す）
-- =========================================================

insert into public.metrics_daily (day, source, metric, value)
select m.day, 'affiliate', v.metric, v.value
from (values (date '2027-01-01')) as m(day),          -- ← 月の1日
     (values
       ('rakuten_confirmed', null::numeric),          -- 楽天アフィリエイト: 確定
       ('rakuten_pending',   null),                   -- 楽天アフィリエイト: 未確定
       ('vc_confirmed',      null),                   -- バリューコマース: 確定
       ('vc_pending',        null),                   -- バリューコマース: 未確定
       ('a8_confirmed',      null),                   -- A8: 確定
       ('a8_pending',        null)                    -- A8: 未確定
     ) as v(metric, value)
on conflict (day, source, metric) do update set value = excluded.value, updated_at = now();

-- 例: 2026年10月分の楽天の確定 291円だけを入れる
-- insert into public.metrics_daily (day, source, metric, value)
-- values (date '2026-10-01', 'affiliate', 'rakuten_confirmed', 291)
-- on conflict (day, source, metric) do update set value = excluded.value, updated_at = now();

-- 確かめる
-- select day, metric, value, updated_at from public.metrics_daily
-- where source = 'affiliate' order by day desc, metric;

-- 入れ間違えた月を消す（source と day を必ず両方付ける。付けないと、ほかの毎日の数字まで消える）
-- delete from public.metrics_daily where source = 'affiliate' and day = date '2027-01-01';
