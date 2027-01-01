-- =========================================================
-- 18TRIP のキャラの誕生日を予定にする（24人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 公式サイト 18trip.jp の各キャラのプロフィールにある24人。日付は日本語版 Wikipedia から（4人は公式の画像と照合して一致）。メモはユニット
-- メモは所属（はっきりしない人・所属の無い人は空）
-- Obsidian の Knowledge/fanhive-birthdays-2026-12-29.md
-- 投稿者はボット（staff.role='bot'＝FanHive公式）
-- すでに同じ日・同じ名前の誕生日の予定があれば入れない
--
-- 適用: 開発……2026-12-29 Claude（2回流しても増えないことを確かめた）
--       本番……2026-12-29 Claude（柴野の指示。18本で 484件）
-- =========================================================

-- SQL Editor で全体を1回で実行する
insert into events (work_id, title, event_date, category, type, memo, author_id, created_at)
select w.id, v.name || 'の誕生日', v.d, '誕生日', 'event', v.memo,
       (select user_id from staff where role = 'bot' limit 1),
       now() - interval '60 days'
from (values
    ('木ノ内太緒', date '2027-01-05', 'Ev3ns'),
    ('斜木七基', date '2027-01-25', 'Day2'),
    ('夜半子タろ', date '2027-02-09', 'L4mps'),
    ('衣川季肋', date '2027-02-19', 'Day2'),
    ('久楽間潮', date '2027-03-10', 'Day2'),
    ('岩渕ダニエル比呂士', date '2027-03-22', 'コンダクター'),
    ('叢雲添', date '2027-04-04', 'R1ze'),
    ('北片來人', date '2027-04-27', 'Ev3ns'),
    ('五十竹あく太', date '2027-05-13', 'Day2'),
    ('笛吹也千代', date '2027-05-20', 'コンダクター'),
    ('白光糖衣', date '2027-06-12', 'L4mps'),
    ('白光琉衣', date '2027-06-12', 'L4mps'),
    ('大黒可不可', date '2027-07-03', 'R1ze'),
    ('蜂乃屋凪', date '2027-07-22', 'L4mps'),
    ('西園練牙', date '2027-08-10', 'R1ze'),
    ('夏焼千弥', date '2027-08-25', 'Ev3ns'),
    ('百目鬼潜', date '2027-09-06', 'Ev3ns'),
    ('雁金朔次郎', date '2027-09-24', 'コンダクター'),
    ('畔川幾成', date '2027-10-10', 'Ev3ns'),
    ('鹿礼光', date '2027-10-30', 'R1ze'),
    ('輝矢宗氏', date '2027-11-11', 'Day2'),
    ('北片生行', date '2027-11-20', 'コンダクター'),
    ('棗夜鷹', date '2027-12-06', 'L4mps'),
    ('神名雪風', date '2027-12-29', 'R1ze')
) as v(name, d, memo)
join works w on w.name = '18TRIP'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の24件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '18TRIP' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
