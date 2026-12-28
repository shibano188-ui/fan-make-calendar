-- =========================================================
-- WINDBREAKER のキャラの誕生日を予定にする（42人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 単行本のおまけのプロフィール（英語の Fandom の情報欄に巻つきで載っている）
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
    ('有馬雪成', date '2027-01-16', null),
    ('硯秀平', date '2027-01-29', null),
    ('梅宮一', date '2027-02-01', null),
    ('兎耳山丁子', date '2027-03-07', null),
    ('成田静香', date '2027-03-12', null),
    ('蘇枋隼飛', date '2027-03-28', null),
    ('桜遥', date '2027-04-01', null),
    ('橘ことは', date '2027-04-05', null),
    ('十亀条', date '2027-04-13', null),
    ('美吉彰人', date '2027-04-19', null),
    ('楓川栄', date '2027-04-24', null),
    ('中村幹路', date '2027-05-01', null),
    ('杏西雅紀', date '2027-05-10', null),
    ('柘浦大河', date '2027-05-15', null),
    ('高梨司', date '2027-06-02', null),
    ('音羽律', date '2027-06-14', null),
    ('柳田慈円', date '2027-06-18', null),
    ('焚石矢', date '2027-06-21', null),
    ('榎本健史', date '2027-06-23', null),
    ('柿内侑凛', date '2027-07-16', null),
    ('松本陽大', date '2027-07-16', null),
    ('楠見結斗', date '2027-07-21', null),
    ('日高将吾', date '2027-07-30', null),
    ('梓沢基希', date '2027-08-02', null),
    ('鰐島勇吾', date '2027-08-02', null),
    ('栗田順平', date '2027-08-05', null),
    ('桐生三輝', date '2027-08-19', null),
    ('犬上照臣', date '2027-08-31', null),
    ('鹿沼稔', date '2027-09-03', null),
    ('楡井秋彦', date '2027-09-21', null),
    ('榊晴竜', date '2027-10-01', null),
    ('榊雨竜', date '2027-10-01', null),
    ('椚清正', date '2027-10-14', null),
    ('梶蓮', date '2027-10-27', null),
    ('杉下京太郎', date '2027-11-03', null),
    ('椿野佑', date '2027-11-12', null),
    ('桃瀬匠', date '2027-11-27', null),
    ('棪堂哉真斗', date '2027-11-30', null),
    ('佐狐浩太', date '2027-12-02', null),
    ('柊登馬', date '2027-12-07', null),
    ('水木聡久', date '2027-12-21', null),
    ('杠和泉', date '2027-12-26', null)
) as v(name, d, memo)
join works w on w.name = 'WINDBREAKER'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の42件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'WINDBREAKER' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
