-- =========================================================
-- 誕生日の予定に、利用者が画像を付ける（2026-12-03・柴野の決定 Decisions/2026-12-03-fanhive-birthday-posts）
--
--   birthday_images        … 1つの誕生日の予定に、1人1枚まで。画像は Cloudflare R2 に置き、ここには URL だけ
--   birthday_image_stamps  … 画像ごとの特別なスタンプ（1人1つ。押し直すと変わる）
--   birthday_image_reports … 画像の通報。通報した人の画面からは消える。3人以上の通報で全員から隠す
--
-- 画像の行は、利用者からは直接入れられない（どんな URL でも入れられてしまうため）。
-- サーバー（api/display-names.ts の action=commit）が、R2 に上がったのを確かめてから service_role で入れる。
-- 消すのは本人と運営（staff.role='admin'）。足すだけの変更なので、古いアプリには影響しない
--
-- 適用：
--   開発……2026-12-03 Claude（スタンプの種類は あとで おめでとう／すてき／最高／天才 に直した）
--   本番……2026-12-03 Claude（柴野の指示）
-- =========================================================

create table if not exists public.birthday_images (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  url text not null check (url like 'https://%'),
  created_at timestamptz not null default now(),
  hidden boolean not null default false,
  unique (event_id, user_id)
);
create index if not exists birthday_images_event_idx on public.birthday_images (event_id, created_at);
alter table public.birthday_images enable row level security;

drop policy if exists "birthday_images_read" on public.birthday_images;
create policy "birthday_images_read" on public.birthday_images
  for select using (not hidden or user_id = auth.uid());
drop policy if exists "birthday_images_delete_own" on public.birthday_images;
create policy "birthday_images_delete_own" on public.birthday_images
  for delete using (user_id = auth.uid()
    or exists (select 1 from public.staff s where s.user_id = auth.uid() and s.role = 'admin'));

create table if not exists public.birthday_image_stamps (
  image_id uuid not null references public.birthday_images(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  stamp text not null check (stamp in ('omedeto', 'suteki', 'saikou', 'tensai')),
  created_at timestamptz not null default now(),
  primary key (image_id, user_id)
);
alter table public.birthday_image_stamps enable row level security;
drop policy if exists "birthday_image_stamps_read" on public.birthday_image_stamps;
create policy "birthday_image_stamps_read" on public.birthday_image_stamps for select using (true);
drop policy if exists "birthday_image_stamps_write" on public.birthday_image_stamps;
create policy "birthday_image_stamps_write" on public.birthday_image_stamps
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.birthday_image_reports (
  image_id uuid not null references public.birthday_images(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (image_id, reporter_id)
);
alter table public.birthday_image_reports enable row level security;
drop policy if exists "birthday_image_reports_own" on public.birthday_image_reports;
create policy "birthday_image_reports_own" on public.birthday_image_reports
  for all using (reporter_id = auth.uid()) with check (reporter_id = auth.uid());

-- 3人以上が通報した画像は、全員の画面から隠す（運営が見て戻すか消す）
create or replace function public.birthday_image_hide_on_reports() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.birthday_image_reports r where r.image_id = new.image_id) >= 3 then
    update public.birthday_images set hidden = true where id = new.image_id;
  end if;
  return new;
end $$;
drop trigger if exists birthday_image_hide_on_reports on public.birthday_image_reports;
create trigger birthday_image_hide_on_reports after insert on public.birthday_image_reports
  for each row execute function public.birthday_image_hide_on_reports();

-- 確かめ: 3つの表
select table_name from information_schema.tables
where table_schema = 'public' and table_name like 'birthday_image%' order by 1;
