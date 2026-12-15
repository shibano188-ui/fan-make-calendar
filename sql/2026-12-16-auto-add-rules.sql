-- おまかせ登録（2026-12-16 柴野）。先に決めた条件に合う新しい予定を、ボットが自動で ♡（＝カレンダー）に入れる。プレミアムの機能。
-- 2026-12-17 に形を決めた: 無料の人は条件1つ・合う予定は画面に「候補」として並ぶだけ（自分で ♡ する。ボットは入れない）。
--   プレミアムの人は条件を何個でも（下のトリガーで1人20件まで）・ボットが自動で入れる。
--   無料の「1つまで」は画面で守る（src/lib/autoAdd.ts の AUTO_ADD_FREE_RULES）。DB では守らない:
--   プレミアムかどうかは user_private（期限つき）にあり、ここで見ると期限切れのたびに行が書けなくなる。
--   無料の人が直接2つ以上書いても、画面は1つ目しか使わず、ボットは user_private を見て入れないので、得るものは無い。
-- **足すだけ**（表を2つ足す・その表のトリガーを1つ足す・お知らせの種類を1つ足す）。今ある表・行・ポリシーは変えない。
-- 古い iOS の画面は新しい表を読まないので、何も変わらない。
-- 本番（jsgidtwxhueqgtvshdku）に 2026-12-16 に流した（柴野の確認のうえ Claude が実行。開発用 fanhive-dev にも流してある）。
--   auto_add_rules … 条件（本人だけが読み書きできる。ボットは service role で読む）
--   auto_add_log   … おまかせで入れた記録（同じ予定を二度入れない・「おまかせで入った予定」の一覧・通知を1回だけ送る）

-- ── 条件 ────────────────────────────────────────────────
-- 空の項目は「絞らない」。work_id が null なら「フォロー中の全部」。
-- プレミアムかどうかはここでは見ない（無料の人が直接書いても、ボットが user_private を見て効かせない）。
-- 期限が切れた人の条件も残す（入り直したら、そのまま動く）
-- 途中で失敗したら全部が元に戻るよう、1つのまとまりで流す（お知らせの種類の制約を外したまま止まらないように）
begin;

create table if not exists public.auto_add_rules (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  work_id       uuid references public.works(id) on delete cascade,
  kind          text check (kind is null or kind in ('goods', 'event')),
  categories    text[] not null default '{}' check (cardinality(categories) <= 30),
  -- 言葉（キャラ名など）。タイトルにどれかが含まれれば当たる
  keywords      text[] not null default '{}' check (cardinality(keywords) <= 10 and length(array_to_string(keywords, '')) <= 300),
  preorder_only boolean not null default false,
  -- 都道府県（「東京」「大阪」。イベントにだけ効く）
  prefectures   text[] not null default '{}' check (cardinality(prefectures) <= 47),
  enabled       boolean not null default true,
  created_at    timestamptz not null default now(),
  -- 条件を直した・オンにし直した時刻。ボットは、これより後に投稿された予定だけを入れる（直す前の予定をさかのぼって入れない）
  updated_at    timestamptz not null default now()
);
-- 入れ方（2026-12-17 柴野「候補だけ出してほしい人もいる」）。add …自動で ♡（カレンダーに入る）／suggest …♡ は付けず、候補として知らせるだけ
alter table public.auto_add_rules add column if not exists mode text not null default 'add';
alter table public.auto_add_rules drop constraint if exists auto_add_rules_mode_check;
alter table public.auto_add_rules add constraint auto_add_rules_mode_check check (mode in ('add', 'suggest'));
create index if not exists auto_add_rules_user_idx on public.auto_add_rules (user_id, created_at);
create index if not exists auto_add_rules_enabled_idx on public.auto_add_rules (created_at) where enabled;

alter table public.auto_add_rules enable row level security;
drop policy if exists aar_owner on public.auto_add_rules;
create policy aar_owner on public.auto_add_rules for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 条件の数と時刻は、サーバーで決める（2026-12-17）。ポリシーは「自分の行」しか見ていないので、画面を通さずに書けば
-- 何行でも・好きな時刻で入れられた（古い日付の行を大量に入れると、ボットが古い順に読む分を1人で埋められた）。
--   ・1人20行まで（src/lib/autoAddMatch.ts の AUTO_ADD_MAX_RULES と同じ数）
--   ・created_at は入れた時刻、updated_at は入れた・直した時刻（端末の時計が進んでいても・昔の日付を送っても、ここで上書きする）
--   ・持ち主は書き換えられない
create or replace function public.auto_add_rules_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.auto_add_rules where user_id = new.user_id) >= 20 then
      raise exception 'auto_add_rules: 1人20件まで' using errcode = 'check_violation';
    end if;
    new.created_at := now();
  else
    new.created_at := old.created_at;
    new.user_id := old.user_id;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists auto_add_rules_guard on public.auto_add_rules;
create trigger auto_add_rules_guard before insert or update on public.auto_add_rules
  for each row execute function public.auto_add_rules_guard();

-- ── おまかせで入れた記録 ─────────────────────────────────
-- 主キーが (user_id, event_id) なので、同じ人に同じ予定は1回しか入らない。
-- 本人があとで ♡ を外しても行は残す＝同じ予定をもう一度入れない。
-- notified_at … 「おまかせで◯件入れました」を送った時刻。null の行だけを、通知の係（api/_autoadd.ts の notifyAutoAdded）が1回だけ拾う
create table if not exists public.auto_add_log (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  rule_id     uuid references public.auto_add_rules(id) on delete set null,
  added_at    timestamptz not null default now(),
  notified_at timestamptz,
  primary key (user_id, event_id)
);
-- mode … add＝♡ を入れた／suggest＝候補として知らせただけ（♡ は入れていない）。同じ予定を二度知らせないのは同じ
alter table public.auto_add_log add column if not exists mode text not null default 'add';
alter table public.auto_add_log drop constraint if exists auto_add_log_mode_check;
alter table public.auto_add_log add constraint auto_add_log_mode_check check (mode in ('add', 'suggest'));
create index if not exists auto_add_log_user_idx on public.auto_add_log (user_id, added_at desc);
create index if not exists auto_add_log_event_idx on public.auto_add_log (event_id);
create index if not exists auto_add_log_unnotified_idx on public.auto_add_log (added_at) where notified_at is null;

alter table public.auto_add_log enable row level security;
drop policy if exists aal_select_self on public.auto_add_log;
drop policy if exists aal_insert_self on public.auto_add_log;
create policy aal_select_self on public.auto_add_log for select to authenticated using (user_id = auth.uid());
-- 条件を保存するときの「今ある◯件も入れる」は画面から書く。自分で入れた分なので通知は要らない＝notified_at を入れた行だけ書ける
-- （null の行を画面から作れると、自分あての通知を好きに起こせてしまう）。直す・消すのはできない
create policy aal_insert_self on public.auto_add_log for insert to authenticated
  with check (user_id = auth.uid() and notified_at is not null);

-- ── お知らせの種類を1つ足す ──────────────────────────────
-- auto_add …「おまかせで入れました」。sql/2026-10-24-notifications-support-kind.sql と同じやり方で、許す種類を広げるだけ
-- （今ある行には影響しない）。流す前は、ボットが new_events として書く（api/_autoadd.ts）
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('price_drop', 'restock', 'preorder_start', 'preorder_end', 'new_events', 'nushi', 'support', 'auto_add'));

commit;

-- 確かめ用:
--   select u.user_id, count(*) from public.auto_add_rules u where enabled group by 1;
--   select l.added_at, l.notified_at, e.title from public.auto_add_log l join public.events e on e.id = l.event_id order by l.added_at desc limit 50;
--   select value from public.bot_state where key = 'auto_add';
--   select value from public.bot_state where key = 'checked_published';  -- ボットが照らし合わせて公開した予定の控え（api/_checked.ts）
