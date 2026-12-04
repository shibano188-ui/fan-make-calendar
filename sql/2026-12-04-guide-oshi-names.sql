-- =========================================================
-- 体験ページ（fanhive.jp/guide.html）で入力された「推しの名前」を集める
--
-- 目的：体験ページの最初の場面「あなたの推しは？」に入れてもらった名前を数える。
--       対応作品を増やす参考にする（ダッシュボードに多い順で出す）。
-- 触るもの：表 guide_oshi_names・関数 guide_oshi_submit・pg_cron のジョブ1つを足すだけ。既存の表には触らない。
--
-- 残すもの：名前・日時・src（来た元の印）の3つだけ。
--   ユーザー ID・IP・UA・端末の印は**列を作らない**（あなたが誰かは記録しない、と画面と privacy.html に書いてある）。
--   送るのは「次へ」を押して空欄でないときだけ、1回の体験につき1回（sessionStorage の印。src/guide/track.ts）。
--   サーバーは誰が送ったかを知らないので、1回だけの制限はページ側でしかかけられない。
--
-- 方針（LP の lp_track と同じ考え方）：
--   - 表は RLS を有効にし、ポリシーを作らない（anon は直接読めも書けもしない。読むのはダッシュボード＝service role だけ）
--   - anon に許すのは guide_oshi_submit の execute だけ。中身が汚れないように次の制限をかける
--       ・名前は NFKC でそろえ（全角英数・全角の空白など）、制御文字・ゼロ幅の文字を消し、空白の連続を1つにし、前後の空白を除く
--       ・空なら何もしない。20字より長ければ20字で切る
--       ・src は英小文字・数字・_ - のみ（外れたら 'invalid'）
--       ・1日（日本時間）の受付が 5000 件を超えたら、その日はもう入れない（荒らし・水増しの歯止め）
--   - **1年より古い行は毎日消す**（pg_cron。privacy.html に「1年で削除」と書いてある）
--
-- 適用：
--   開発用（fanhive-dev）……2026-12-05 さくや（SQL Editor で実行・Success。cron.job に fanhive-guide-oshi-names-purge（10 19 * * *・active）が入ったのを確認。
--     guide_oshi_submit でテストの名前を入れ、そろうこと・anon からは0件に見えることを確認。テストの行は削除済み）
--   本番……未（コードのマージの直前に流す。流したらコミットか PR に書く）
--   ⚠️ pg_cron が使えない環境では、最後の cron の部分だけ失敗する。表と関数は先に作られる
-- =========================================================

create table if not exists public.guide_oshi_names (
  id         bigint      generated always as identity primary key,
  name       text        not null check (char_length(name) between 1 and 20),
  src        text        not null default 'direct',
  created_at timestamptz not null default now()
);

-- 日付で絞る（ダッシュボード・1日の上限・1年で消す）ため
create index if not exists guide_oshi_names_created_at_idx on public.guide_oshi_names (created_at);

alter table public.guide_oshi_names enable row level security;


create or replace function public.guide_oshi_submit(
  p_name text,
  p_src  text default ''
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_name  text;
  v_src   text;
  v_today timestamptz := date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
begin
  -- 名前をそろえる
  v_name := normalize(coalesce(p_name, ''), NFKC);
  v_name := regexp_replace(v_name, '[[:cntrl:]]', '', 'g');
  v_name := regexp_replace(v_name, '[​-‍⁠﻿]', '', 'g');
  v_name := btrim(regexp_replace(v_name, '[[:space:]]+', ' ', 'g'));
  if v_name = '' then
    return;
  end if;
  v_name := btrim(left(v_name, 20));

  v_src := lower(coalesce(nullif(trim(p_src), ''), 'direct'));
  if v_src !~ '^[a-z0-9_-]{1,40}$' then v_src := 'invalid'; end if;

  -- 1日の上限
  if (select count(*) from public.guide_oshi_names where created_at >= v_today) >= 5000 then
    return;
  end if;

  insert into public.guide_oshi_names (name, src) values (v_name, v_src);
end;
$fn$;

revoke all on function public.guide_oshi_submit(text, text) from public, anon, authenticated;
grant execute on function public.guide_oshi_submit(text, text) to anon, authenticated, service_role;


-- 1年より古い名前を毎日消す（日本時間の 4:10 = UTC 19:10。ほかのジョブと時間をずらしてある）
create extension if not exists pg_cron;

-- 貼り直しても増えないように、同名のジョブがあれば先に消す
select cron.unschedule('fanhive-guide-oshi-names-purge')
where exists (select 1 from cron.job where jobname = 'fanhive-guide-oshi-names-purge');

select cron.schedule(
  'fanhive-guide-oshi-names-purge',
  '10 19 * * *',
  $$ delete from public.guide_oshi_names where created_at < now() - interval '1 year'; $$
);


-- =========================================================
-- 流したあとの確認（src = 'test' はダッシュボードに出ない）
-- =========================================================
-- 名前がそろえて入るか：
--   select public.guide_oshi_submit('  ﾊｲｷｭｰ!!　影山飛雄  ', 'test');       -- → 「ハイキュー!! 影山飛雄」
--   select public.guide_oshi_submit('   ', 'test');                         -- 何も入らない
--   select public.guide_oshi_submit('あいうえおかきくけこさしすせそたちつてとなにぬねの', 'test');  -- 20字で切れる
--   select public.guide_oshi_submit('推し', 'Bad Src!');                     -- src は invalid
--   select * from public.guide_oshi_names order by id desc limit 10;
--   delete from public.guide_oshi_names where src in ('test', 'invalid');   -- 確認が済んだら消す
--
-- anon から直接は読めないこと（SQL Editor で）：
--   set role anon; select count(*) from public.guide_oshi_names; reset role;  -- 0件（RLS でポリシーが無いため）
--
-- 1年で消すジョブ：
--   select jobid, jobname, schedule, command, active from cron.job where jobname = 'fanhive-guide-oshi-names-purge';
--   select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'fanhive-guide-oshi-names-purge')
--   order by start_time desc limit 5;
