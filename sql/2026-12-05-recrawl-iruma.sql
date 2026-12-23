-- =========================================================
-- 魔入りました！入間くん をもう一度巡回させる（2026-12-05）
--
-- 11-14 に巡回（api/_crawl.ts の FIXED_WORKS）に足したが、本番の予定は0件のまま（ムービックには36点ある）。
-- 巡回は一度見た店を「見た」と覚え、11-21 からはフォロワーが0の作品をもう見に行かない。
-- 作品ができる前に一度見て何も入らず、そのまま止まっていたとみられる（Knowledge/fanhive-crawl-zero-follower-deadlock）。
-- 12-05 のコード（7ac0f17）で「作品があれば、まだ見ていない店は1回見る」にしたので、
-- 入間くんの「見た」の印だけ消せば、10分おきのボットが次に見に行く。
--
-- 消すのは bot_state（key='crawl'）の seen の中の2つだけ。ほかの店・作品の印には触らない。
-- 流したあと30分ほどで、下の確かめの events が増えていれば入った。
--
-- 適用：
--   開発……2026-12-05 Claude（開発には巡回の行が無いので、仮の行を作って流し、入間くんの2つだけ消えてほかが残るのを確かめて取り消した）
--   本番……2026-12-05 Claude（柴野の指示）。流したあと2つとも空・予定0件（流す前の値は CLI が最後の結果しか出さないので不明）
-- =========================================================

-- 前: 2つの店をいつ見たか（空なら、まだ見ていない）
select value->'seen'->>'movic:魔入りました！入間くん' as movic_seen,
       value->'seen'->>'animate:魔入りました！入間くん' as animate_seen
from bot_state where key = 'crawl';

update bot_state
set value = jsonb_set(value, '{seen}', (value->'seen') - 'movic:魔入りました！入間くん' - 'animate:魔入りました！入間くん')
where key = 'crawl' and value ? 'seen';

-- 後: 2つとも空になっていればよい。events は入間くんの予定の数
select value->'seen'->>'movic:魔入りました！入間くん' as movic_seen,
       value->'seen'->>'animate:魔入りました！入間くん' as animate_seen,
       (select count(*) from events e join works w on w.id = e.work_id
         where w.name = '魔入りました！入間くん' and e.pool = 0) as events
from bot_state where key = 'crawl';
