-- =========================================================
-- ダイヤのA のキャラの誕生日を予定にする（14人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 日本語版 Wikipedia のキャラの紹介のうち、英語の Fandom（diamondnoace）と日付が一致した人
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
    ('奥村光舟', date '2027-02-20', '青道高校'),
    ('小湊春市', date '2027-03-01', '青道高校'),
    ('川上憲史', date '2027-03-25', '青道高校'),
    ('樋笠昭二', date '2027-04-07', '青道高校'),
    ('渡辺久志', date '2027-04-18', '青道高校'),
    ('白州健二郎', date '2027-04-23', '青道高校'),
    ('由井薫', date '2027-04-27', '青道高校'),
    ('沢村栄純', date '2027-05-15', '青道高校'),
    ('倉持洋一', date '2027-05-17', '青道高校'),
    ('降谷暁', date '2027-07-01', '青道高校'),
    ('前園健太', date '2027-07-28', '青道高校'),
    ('小野弘', date '2027-09-03', '青道高校'),
    ('御幸一也', date '2027-11-17', '青道高校'),
    ('麻生尊', date '2027-12-10', '青道高校')
) as v(name, d, memo)
join works w on w.name = 'ダイヤのA'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の14件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'ダイヤのA' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
