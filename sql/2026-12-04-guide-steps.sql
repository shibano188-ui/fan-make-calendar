-- =========================================================
-- 体験ページ（fanhive.jp/guide.html）の「どの場面まで進んだか」を数える
--
-- 目的：体験ページの場面ごとに、そこまで進んだ回数を数える。どこで離れたかを見るため。
-- 触るもの：LP の計測（sql/2026-09-30-lp-daily.sql）の表 lp_daily と関数 lp_track。
--   ・lp_daily の指標の check 制約に 'guide_steps' を足す（今の2つはそのまま）
--   ・lp_track が 'guide_steps' も受け付けるようにする（引数は変えない）
--   LP・get.html・共有ページ（/e/<id>）の送り方は変わらない。既存の行には触らない。
--
-- 体験ページが送るもの（どれも同じタブの中で1回ずつ。src/guide/track.ts）：
--   page_views      / placement = 'guide'                … 体験ページを開いた
--   guide_steps     / placement = 's1_next' 's1_skip' 's2_follow' 's3_open' 's3_new' 's3_swipe'
--                                 's4_open' 's4_tap' 's6_end'  … その場面まで進んだ
--   download_clicks / placement = 'guide'（下の帯）・'guide_end'（おわりの画面）… ストアのボタン
--
-- 適用：
--   開発用（fanhive-dev）……2026-12-05 さくや（SQL Editor で実行・Success）
--   本番……未（コードのマージの直前に流す。流したらコミットか PR に書く）
-- =========================================================

-- 指標の check 制約を付け直す。名前は作ったときの既定（lp_daily_metric_check）のはずだが、
-- 違っていても外せるよう、lp_daily の metric に掛かっている check 制約を探して外す
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.lp_daily'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%metric%'
  loop
    execute format('alter table public.lp_daily drop constraint %I', c);
  end loop;
end
$$;

alter table public.lp_daily
  add constraint lp_daily_metric_check
  check (metric in ('page_views', 'download_clicks', 'guide_steps'));


-- 中身は sql/2026-09-30-lp-daily.sql と同じ。受け付ける指標に 'guide_steps' を足しただけ
create or replace function public.lp_track(
  p_metric    text,
  p_src       text default '',
  p_placement text default '',
  p_store     text default ''
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  if p_metric not in ('page_views', 'download_clicks', 'guide_steps') then
    return;
  end if;

  p_src       := lower(coalesce(nullif(trim(p_src), ''), 'direct'));
  p_placement := lower(coalesce(trim(p_placement), ''));
  p_store     := lower(coalesce(trim(p_store), ''));
  if p_src       !~ '^[a-z0-9_-]{1,40}$' then p_src       := 'invalid'; end if;
  if p_placement !~ '^[a-z0-9_-]{0,20}$' then p_placement := 'invalid'; end if;
  if p_store     !~ '^[a-z0-9_-]{0,20}$' then p_store     := 'invalid'; end if;

  insert into public.lp_daily (day, src, placement, store, metric, value)
  values ((now() at time zone 'Asia/Tokyo')::date, p_src, p_placement, p_store, p_metric, 1)
  on conflict (day, src, placement, store, metric)
  do update set value = public.lp_daily.value + 1, updated_at = now();
end;
$fn$;

revoke all on function public.lp_track(text, text, text, text) from public, anon, authenticated;
grant execute on function public.lp_track(text, text, text, text) to anon, authenticated, service_role;


-- =========================================================
-- 流したあとの確認（src = 'test' はダッシュボードに出ない）
-- =========================================================
-- 制約が付け直されているか：
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.lp_daily'::regclass and contype = 'c';
--
-- 体験ページの場面が数えられるか・今までの指標もそのまま入るか：
--   select public.lp_track('guide_steps', 'test', 's2_follow', '');
--   select public.lp_track('page_views', 'test', '', '');
--   select public.lp_track('unknown_metric', 'test', '', '');   -- 何も入らない
--   select * from public.lp_daily where src = 'test' order by updated_at desc;
--   delete from public.lp_daily where src = 'test';             -- 確認が済んだら消す
