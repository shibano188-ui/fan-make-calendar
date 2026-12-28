-- =========================================================
-- 桃源暗鬼 のキャラの誕生日を予定にする（18人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 日本語版 Wikipedia のキャラの紹介（単行本の巻とページつき）。英語の Fandom と17人が一致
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
    ('無陀野無人', date '2026-12-31', '羅刹学園'),
    ('猫咲波久礼', date '2027-02-02', '羅刹学園'),
    ('屏風ヶ浦帆稀', date '2027-02-14', '羅刹学園'),
    ('桃華月詠', date '2027-03-03', '桃太郎機関'),
    ('桃巌深夜', date '2027-03-09', '桃太郎機関'),
    ('遊摺部従児', date '2027-03-19', '羅刹学園'),
    ('手術岾ロクロ', date '2027-06-06', '羅刹学園'),
    ('淀川真澄', date '2027-06-17', '鬼機関'),
    ('漣水鶏', date '2027-08-21', '羅刹学園'),
    ('桃草蓬', date '2027-08-21', '桃太郎機関'),
    ('桃角桜介', date '2027-08-23', '桃太郎機関'),
    ('桃宮唾切', date '2027-09-11', '桃太郎機関'),
    ('皇后崎迅', date '2027-09-17', '羅刹学園'),
    ('印南幽', date '2027-09-25', '羅刹学園'),
    ('桃寺神門', date '2027-10-21', '桃太郎機関'),
    ('矢颪碇', date '2027-11-11', '羅刹学園'),
    ('花魁坂京夜', date '2027-11-28', '羅刹学園'),
    ('並木度馨', date '2027-12-02', '鬼機関')
) as v(name, d, memo)
join works w on w.name = '桃源暗鬼'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の18件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '桃源暗鬼' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
