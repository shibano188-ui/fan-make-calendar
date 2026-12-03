-- =========================================================
-- ハイキュー!! 甲斐涼晴（犬伏東高校）の誕生日 12/1 を足す（2026-12-03）
--
-- X の引用ポストで「誕生日を過ぎた甲斐涼晴もお願いします」と頼まれた（柴野）。
-- 作中のプロフィールのコマにあるもの。Wikipedia の一覧に無く、106人のときは入っていなかった。
-- 今年（2026-12-01・もう過ぎた）と来年（2027-12-01）を入れる。新着には出さない（登録日を60日前に）
--
-- 適用：
--   本番……2026-12-03 Claude（柴野の指示）
-- =========================================================
insert into events (work_id, title, event_date, category, type, memo, author_id, created_at)
select w.id, '甲斐涼晴の誕生日', v.d, '誕生日', 'event', '犬伏東高校',
       (select user_id from staff where role = 'bot' limit 1), now() - interval '60 days'
from (values (date '2026-12-01'), (date '2027-12-01')) as v(d)
join works w on w.name = 'ハイキュー!!'
where not exists (
  select 1 from events e where e.work_id = w.id and e.event_date = v.d
    and e.category like '%誕生日%' and replace(e.title, ' ', '') like '%甲斐涼晴%'
);

select title, event_date from events where title = '甲斐涼晴の誕生日' order by event_date;
