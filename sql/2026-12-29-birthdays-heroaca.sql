-- =========================================================
-- 僕のヒーローアカデミア のキャラの誕生日を予定にする（46人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 単行本のおまけプロフィール・公式データブックに基づく記載（英語の Fandom の各キャラの情報欄に巻つきで載っている）。主な人だけ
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
    ('轟焦凍', date '2027-01-11', null),
    ('荼毘', date '2027-01-18', null),
    ('口田甲司', date '2027-02-01', null),
    ('蛙吹梅雨', date '2027-02-12', null),
    ('障子目蔵', date '2027-02-15', null),
    ('ミルコ', date '2027-03-01', null),
    ('天喰環', date '2027-03-04', null),
    ('ミッドナイト', date '2027-03-09', null),
    ('治崎廻', date '2027-03-20', null),
    ('死柄木弔', date '2027-04-04', null),
    ('発目明', date '2027-04-18', null),
    ('爆豪勝己', date '2027-04-20', null),
    ('トゥワイス', date '2027-05-10', null),
    ('物間寧人', date '2027-05-13', null),
    ('尾白猿夫', date '2027-05-28', null),
    ('青山優雅', date '2027-05-30', null),
    ('オールマイト', date '2027-06-10', null),
    ('ステイン', date '2027-06-14', null),
    ('葉隠透', date '2027-06-16', null),
    ('砂藤力道', date '2027-06-19', null),
    ('上鳴電気', date '2027-06-29', null),
    ('心操人使', date '2027-07-01', null),
    ('轟夏雄', date '2027-07-01', null),
    ('プレゼント・マイク', date '2027-07-07', null),
    ('緑谷出久', date '2027-07-15', null),
    ('通形ミリオ', date '2027-07-15', null),
    ('瀬呂範太', date '2027-07-28', null),
    ('芦戸三奈', date '2027-07-30', null),
    ('耳郎響香', date '2027-08-01', null),
    ('トガヒミコ', date '2027-08-07', null),
    ('エンデヴァー', date '2027-08-08', null),
    ('スピナー', date '2027-08-08', null),
    ('飯田天哉', date '2027-08-22', null),
    ('拳藤一佳', date '2027-09-09', null),
    ('八百万百', date '2027-09-23', null),
    ('ベストジーニスト', date '2027-10-05', null),
    ('波動ねじれ', date '2027-10-06', null),
    ('峰田実', date '2027-10-08', null),
    ('Mr.コンプレス', date '2027-10-08', null),
    ('切島鋭児郎', date '2027-10-16', null),
    ('常闇踏陰', date '2027-10-30', null),
    ('相澤消太', date '2027-11-08', null),
    ('轟冬美', date '2027-12-06', null),
    ('壊理', date '2027-12-21', null),
    ('麗日お茶子', date '2027-12-27', null),
    ('ホークス', date '2027-12-28', null)
) as v(name, d, memo)
join works w on w.name = '僕のヒーローアカデミア'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の46件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '僕のヒーローアカデミア' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
