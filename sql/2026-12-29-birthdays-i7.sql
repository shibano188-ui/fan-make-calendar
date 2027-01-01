-- =========================================================
-- アイドリッシュセブン のキャラの誕生日を予定にする（16人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 日本語版 Wikipedia のキャラのプロフィール（名前の漢数字と誕生月も合う）。公式サイトは画像で、照合していない。16人のアイドルだけ。メモはグループ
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
    ('和泉一織', date '2027-01-25', 'IDOLiSH7'),
    ('二階堂大和', date '2027-02-14', 'IDOLiSH7'),
    ('和泉三月', date '2027-03-03', 'IDOLiSH7'),
    ('御堂虎於', date '2027-03-15', 'ŹOOĻ'),
    ('四葉環', date '2027-04-01', 'IDOLiSH7'),
    ('逢坂壮五', date '2027-05-28', 'IDOLiSH7'),
    ('棗巳波', date '2027-06-08', 'ŹOOĻ'),
    ('六弥ナギ', date '2027-06-20', 'IDOLiSH7'),
    ('七瀬陸', date '2027-07-09', 'IDOLiSH7'),
    ('九条天', date '2027-07-09', 'TRIGGER'),
    ('八乙女楽', date '2027-08-16', 'TRIGGER'),
    ('十龍之介', date '2027-10-12', 'TRIGGER'),
    ('百', date '2027-11-11', 'Re:vale'),
    ('狗丸トウマ', date '2027-11-29', 'ŹOOĻ'),
    ('亥清悠', date '2027-12-06', 'ŹOOĻ'),
    ('千', date '2027-12-24', 'Re:vale')
) as v(name, d, memo)
join works w on w.name = 'アイドリッシュセブン'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の16件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'アイドリッシュセブン' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
