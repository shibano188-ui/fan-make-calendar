-- =========================================================
-- 誕生日の公式の画像（予定の画像）にもスタンプを押せるようにする（2026-12-03 柴野）
-- みんなの画像のスタンプ（birthday_image_stamps）と同じ種類。画像は予定の image_url の URL で見分ける
-- 足すだけ（今あるテーブルには触らない）
--
-- 適用：
--   開発……2026-12-04 Claude
--   本番……2026-12-04 Claude（柴野の指示）
-- =========================================================
create table if not exists birthday_official_stamps (
  event_id uuid not null references events(id) on delete cascade,
  url text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  stamp text not null check (stamp in ('omedeto', 'suteki', 'saikou', 'tensai')),
  created_at timestamptz not null default now(),
  primary key (event_id, url, user_id)
);
create index if not exists idx_birthday_official_stamps_event on birthday_official_stamps (event_id);

alter table birthday_official_stamps enable row level security;
drop policy if exists "birthday_official_stamps_read" on birthday_official_stamps;
create policy "birthday_official_stamps_read" on birthday_official_stamps for select using (true);
drop policy if exists "birthday_official_stamps_write" on birthday_official_stamps;
create policy "birthday_official_stamps_write" on birthday_official_stamps for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
