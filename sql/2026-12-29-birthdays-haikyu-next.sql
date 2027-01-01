-- =========================================================
-- ハイキュー!! のキャラの誕生日の続き（2027-12-04〜12-29・9人・2026-12-29）
--
-- sql/2026-12-03-haikyu-birthdays.sql で入れた1年分が切れた日の続き
-- 人は同じ SQL の一覧、所属・画像・画像の元は本番の今の 2026 年の行と同じ（画像あり 3人）
--   利用者が投稿した行（京谷 12/7）は、所属だけ前の SQL から取り、投稿者の画像は写さない
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
-- 投稿者はボット（staff.role='bot'＝FanHive公式）
-- すでに同じ日・同じ名前の誕生日の予定があれば入れない
--
-- 適用: 開発……2026-12-29 Claude（2回流しても増えないことを確かめた）
--       本番……2026-12-29 Claude（柴野の指示。18本で 484件）
-- =========================================================

-- SQL Editor で全体を1回で実行する
insert into events (work_id, title, event_date, category, type, memo, image_url, source_url, author_id, created_at)
select w.id, v.name || 'の誕生日', v.d, '誕生日', 'event', v.memo, v.img, v.src,
       (select user_id from staff where role = 'bot' limit 1),
       now() - interval '60 days'
from (values
    ('赤葦京治', date '2027-12-05', '梟谷学園高校', '["https://pbs.twimg.com/media/G7TyvIPbkAAkxFl.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1996768991369728510'),
    ('京谷賢太郎', date '2027-12-07', '青葉城西高校', null, null),
    ('臼利満', date '2027-12-12', '狢坂高校', null, null),
    ('女川太郎', date '2027-12-14', '伊達工業高校', null, null),
    ('小原豊', date '2027-12-15', '伊達工業高校', null, null),
    ('芝山優生', date '2027-12-16', '音駒高校', null, null),
    ('山架美華', date '2027-12-19', null, null, null),
    ('影山飛雄', date '2027-12-22', '烏野高校', '["https://pbs.twimg.com/media/G8hFrhJakAADarT.jpg?name=orig","https://pbs.twimg.com/media/G8hFt-rakAMHM-A.jpg?name=orig","https://pbs.twimg.com/media/G8hFv0kbUAAVqfW.jpg?name=orig","https://pbs.twimg.com/media/G8hFx6tbkAAypBf.jpg?name=orig","https://pbs.twimg.com/media/G8s4Q3saoAAgz2-.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2002929584325747041'),
    ('縁下力', date '2027-12-26', '烏野高校', '["https://pbs.twimg.com/media/G9Ar7J4aoAAvpyO.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2004205492030087493')
) as v(name, d, memo, img, src)
join works w on w.name = 'ハイキュー!!'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: 9件になるはず
select count(*) as total, count(image_url) as with_image
from events e join works w on w.id = e.work_id
where w.name = 'ハイキュー!!' and e.category like '%誕生日%' and e.event_date between date '2027-12-04' and date '2027-12-29';
