-- =========================================================
-- 予定に「再入荷した日時」を持たせる（2026-12-02 柴野）
--
-- ちいかわマーケットの「〇月〇日再入荷商品」に出た商品は、ボット（api/_crawl.ts の chiikawamarket-restock）が
-- 登録済みの予定にこの日時を入れる。アプリは入れてから14日間、発売日が古くても探す・ホームの新着に
-- 「再入荷」の札つきでもう一度出す（前に見た予定でも、再入荷のたびに新着に戻る）。
-- 足すだけ。無ければアプリもボットも今までどおり動く。
--
-- 適用：
--   dev ……2026-12-02 柴野（SQL Editor）
--   本番……2026-12-02 柴野（SQL Editor）
-- =========================================================

alter table public.events add column if not exists restocked_at timestamptz;
create index if not exists events_restocked_at_idx on public.events (restocked_at) where restocked_at is not null;
