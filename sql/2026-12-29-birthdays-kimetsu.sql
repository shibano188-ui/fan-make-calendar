-- =========================================================
-- 鬼滅の刃 のキャラの誕生日を予定にする（15人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: アニメ公式 X（@kimetsu_off）の誕生日の投稿と公式ファンブック（英語の Fandom の情報欄の出典）。投稿の ID の日時（日本時間）が誕生日の日と合うことを確かめた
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
    ('不死川玄弥', date '2027-01-07', '鬼殺隊'),
    ('冨岡義勇', date '2027-02-08', '鬼殺隊'),
    ('胡蝶しのぶ', date '2027-02-24', '鬼殺隊'),
    ('嘴平伊之助', date '2027-04-22', '鬼殺隊'),
    ('煉獄杏寿郎', date '2027-05-10', '鬼殺隊'),
    ('栗花落カナヲ', date '2027-05-19', '鬼殺隊'),
    ('甘露寺蜜璃', date '2027-06-01', '鬼殺隊'),
    ('竈門炭治郎', date '2027-07-14', '鬼殺隊'),
    ('時透無一郎', date '2027-08-08', '鬼殺隊'),
    ('悲鳴嶼行冥', date '2027-08-23', '鬼殺隊'),
    ('我妻善逸', date '2027-09-03', '鬼殺隊'),
    ('伊黒小芭内', date '2027-09-15', '鬼殺隊'),
    ('宇髄天元', date '2027-10-31', '鬼殺隊'),
    ('不死川実弥', date '2027-11-29', '鬼殺隊'),
    ('竈門禰豆子', date '2027-12-28', null)
) as v(name, d, memo)
join works w on w.name = '鬼滅の刃'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の15件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '鬼滅の刃' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
