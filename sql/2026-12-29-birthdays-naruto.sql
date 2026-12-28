-- =========================================================
-- NARUTO-ナルト- のキャラの誕生日を予定にする（21人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: NARUTO 公式サイト naruto-official.com の誕生日コラムで日付を確かめられた21人だけ（英語の Fandom の日付とも一致）
-- Obsidian の Knowledge/fanhive-birthdays-2026-12-29.md
-- 投稿者はボット（staff.role='bot'＝FanHive公式）
-- すでに同じ日・同じ名前の誕生日の予定があれば入れない
--
-- 適用: まだどこにも流していない
-- =========================================================

-- SQL Editor で全体を1回で実行する
insert into events (work_id, title, event_date, category, type, memo, author_id, created_at)
select w.id, v.name || 'の誕生日', v.d, '誕生日', 'event', v.memo,
       (select user_id from staff where role = 'bot' limit 1),
       now() - interval '60 days'
from (values
    ('マイト・ガイ', date '2027-01-01', null),
    ('我愛羅', date '2027-01-19', null),
    ('波風ミナト', date '2027-01-25', null),
    ('うちはオビト', date '2027-02-10', null),
    ('千手扉間', date '2027-02-19', null),
    ('春野サクラ', date '2027-03-28', null),
    ('うみのイルカ', date '2027-05-26', null),
    ('うちはイタチ', date '2027-06-09', null),
    ('日向ネジ', date '2027-07-03', null),
    ('うずまきクシナ', date '2027-07-10', null),
    ('うちはサスケ', date '2027-07-23', null),
    ('綱手', date '2027-08-02', null),
    ('はたけカカシ', date '2027-09-15', null),
    ('奈良シカマル', date '2027-09-22', null),
    ('うずまきナルト', date '2027-10-10', null),
    ('千手柱間', date '2027-10-23', null),
    ('大蛇丸', date '2027-10-27', null),
    ('自来也', date '2027-11-11', null),
    ('ロック・リー', date '2027-11-27', null),
    ('うちはマダラ', date '2027-12-24', null),
    ('日向ヒナタ', date '2027-12-27', null)
) as v(name, d, memo)
join works w on w.name = 'NARUTO-ナルト-'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の21件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'NARUTO-ナルト-' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
