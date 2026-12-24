-- =========================================================
-- 体験ゲーム「締切、拾えるかな？」（fanhive.jp/guide.html）の「上位◯%」
--
-- 目的：遊んだ人のスコアを貯めて、今回のスコアが上から何%かを、スマホ部門と PC 部門で別に返す。
-- 触るもの：表 guide_scores・guide_score_plays と関数 guide_score_submit を足すだけ。
--   既存の表・関数・ポリシーには触らない（場面の計測は今ある lp_track をそのまま使う）。
--
-- 方針：
--   - guide_scores は点数・部門（phone / pc）・日時だけ。名前・端末・経路は入れない
--   - guide_score_plays は「同じ端末から1日20回まで」を数えるためだけの表。
--     端末の印（ブラウザに置くランダムな文字）は、日付と混ぜてハッシュにしてから入れる
--     （日をまたいで同じ端末かどうかは分からない）。前の日までの行は、次に誰かが遊んだときに消す
--   - どちらも RLS を有効にし、ポリシーを作らない。anon に許すのは guide_score_submit の execute だけ
--   - 上限（1端末20回・全体で1日5000件。どちらも両部門の合計）を超えた分は貯めずに、順位だけ返す
--     （印は消せば作り直せるので、水増しを完全には防げない。全体の上限で行が増えすぎるのを止める）
--   - 点数は 0〜3750 だけ受け付ける（7件すべてを早押しの満点・コンボで拾うと、5件目からの2倍も入れて3750点）。
--     部門は phone / pc だけ。外れたら null
--   - その部門に30件たまるまでは null を返す（画面は「上位◯%」の行を出さない）
--   - 日付は lp_daily と同じく日本時間で区切る
--
-- 適用：
--   開発用（fanhive-dev）……未
--   本番……未（コードのマージの直前に流す。流したらコミットか PR に書く）
-- =========================================================

create table if not exists public.guide_scores (
  id         bigint generated always as identity primary key,
  kind       text        not null check (kind in ('phone', 'pc')),
  score      integer     not null check (score between 0 and 3750),
  created_at timestamptz not null default now()
);
create index if not exists guide_scores_kind_score_idx on public.guide_scores (kind, score);
create index if not exists guide_scores_created_at_idx on public.guide_scores (created_at);

create table if not exists public.guide_score_plays (
  day         date    not null,
  device_hash text    not null,
  plays       integer not null default 1,
  primary key (day, device_hash)
);

alter table public.guide_scores      enable row level security;
alter table public.guide_score_plays enable row level security;
revoke all on public.guide_scores      from public, anon, authenticated;
revoke all on public.guide_score_plays from public, anon, authenticated;


create or replace function public.guide_score_submit(
  p_score  integer,
  p_device text,
  p_kind   text
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_today  date := (now() at time zone 'Asia/Tokyo')::date;
  v_hash   text;
  v_plays  integer;
  v_saved  boolean := false;
  v_total  bigint;
  v_higher bigint;
begin
  if p_score is null or p_score < 0 or p_score > 3750 then
    return null;
  end if;
  if p_kind is null or p_kind not in ('phone', 'pc') then
    return null;
  end if;
  if p_device is null or p_device !~ '^[a-z0-9-]{16,64}$' then
    return null;
  end if;

  delete from public.guide_score_plays where day < v_today;

  -- 全体の上限を先に見る（印を変えながら送られても、どちらの表も増え続けない）
  if (select count(*) from public.guide_scores
      where created_at >= (v_today::timestamp at time zone 'Asia/Tokyo')) < 5000 then
    v_hash := encode(sha256(convert_to(v_today::text || ':' || p_device, 'UTF8')), 'hex');
    insert into public.guide_score_plays as g (day, device_hash)
    values (v_today, v_hash)
    on conflict (day, device_hash)
    do update set plays = g.plays + 1 where g.plays < 20
    returning g.plays into v_plays;   -- 20回を超えると更新されず null

    if v_plays is not null then
      insert into public.guide_scores (kind, score) values (p_kind, p_score);
      v_saved := true;
    end if;
  end if;

  select count(*), count(*) filter (where score > p_score)
    into v_total, v_higher
    from public.guide_scores
    where kind = p_kind;

  if v_total < 30 then
    return null;
  end if;
  -- 貯めなかったときも、自分を1人と数えて順位を出す
  if not v_saved then
    v_total := v_total + 1;
  end if;
  return ceil((v_higher + 1) * 100.0 / v_total)::integer;
end;
$fn$;

revoke all on function public.guide_score_submit(integer, text, text) from public, anon, authenticated;
grant execute on function public.guide_score_submit(integer, text, text) to anon, authenticated, service_role;


-- =========================================================
-- 流したあとの確認（開発用で）
-- =========================================================
-- 30件入れる（端末の印を変えながら）。29件目までは null、30件目から数字が返る：
--   select i, public.guide_score_submit(i * 50, 'test-device-' || lpad(i::text, 8, '0'), 'phone')
--   from generate_series(1, 30) i;
--
-- 同じ端末からは20回まで（25回送っても guide_scores は20件しか増えない）：
--   select public.guide_score_submit(500, 'test-device-same-0001', 'phone') from generate_series(1, 25);
--   select count(*) from public.guide_scores;   -- 30 + 20 = 50
--
-- 部門が分かれていること（スマホに50件あっても、PC は1件目なので null）：
--   select public.guide_score_submit(500, 'test-device-pc-00001', 'pc');
--
-- anon から表が見えないこと（どちらも permission denied になる）：
--   set role anon; select * from public.guide_scores; reset role;
--   set role anon; select * from public.guide_score_plays; reset role;
--
-- 確認が済んだら消す（開発用だけ。本番では流さない）：
--   truncate public.guide_scores, public.guide_score_plays;
