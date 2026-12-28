-- =========================================================
-- 進撃の巨人 のキャラの誕生日の続き（2027-12-09〜12-29・10人・2026-12-29）
--
-- sql/2026-12-08-aot-birthdays.sql で入れた1年分が切れた日の続き
-- 人は同じ SQL の一覧、所属・画像・画像の元は本番の今の 2026 年の行と同じ（画像あり 1人）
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
    ('アーベル', date '2027-12-15', '調査兵団', null, null),
    ('ミュラー', date '2027-12-17', 'マーレ軍', null, null),
    ('モーゼス・ブラウン', date '2027-12-18', '調査兵団', null, null),
    ('サムエル', date '2027-12-20', 'イェーガー派', null, null),
    ('テオ・マガト', date '2027-12-21', 'マーレ軍', null, null),
    ('リヴァイ・アッカーマン', date '2027-12-25', '調査兵団', '["https://pbs.twimg.com/media/G8cIzjwakAES-vK.jpg?name=orig", "https://pbs.twimg.com/media/G8cI0idbQAAs3Og.jpg?name=orig", "https://pbs.twimg.com/media/G8cI1r6bsAAv_ZQ.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2004160203756130606'),
    ('ディルク', date '2027-12-26', '調査兵団', null, null),
    ('ラムジー', date '2027-12-26', null, null, null),
    ('マレーネ', date '2027-12-27', '調査兵団', null, null),
    ('フィル', date '2027-12-28', '駐屯兵団', null, null)
) as v(name, d, memo, img, src)
join works w on w.name = '進撃の巨人'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: 10件になるはず
select count(*) as total, count(image_url) as with_image
from events e join works w on w.id = e.work_id
where w.name = '進撃の巨人' and e.category like '%誕生日%' and e.event_date between date '2027-12-09' and date '2027-12-29';
