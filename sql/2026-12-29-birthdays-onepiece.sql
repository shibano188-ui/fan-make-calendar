-- =========================================================
-- ONE PIECE のキャラの誕生日を予定にする（46人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 単行本の SBS（作者の公表。日本語版 Wikipedia に巻つきで載っている）。主な人だけ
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
    ('ゴール・D・ロジャー', date '2026-12-31', null),
    ('ポートガス・D・エース', date '2027-01-01', null),
    ('ユースタス・キッド', date '2027-01-10', null),
    ('ネフェルタリ・ビビ', date '2027-02-02', null),
    ('ニコ・ロビン', date '2027-02-06', null),
    ('シャーロット・リンリン', date '2027-02-15', null),
    ('光月おでん', date '2027-02-22', null),
    ('サンジ', date '2027-03-02', null),
    ('フランキー', date '2027-03-09', null),
    ('シャンクス', date '2027-03-09', null),
    ('ジュラキュール・ミホーク', date '2027-03-09', null),
    ('スモーカー', date '2027-03-14', null),
    ('サボ', date '2027-03-20', null),
    ('ウソップ', date '2027-04-01', null),
    ('ジンベエ', date '2027-04-02', null),
    ('ブルック', date '2027-04-03', null),
    ('エドワード・ニューゲート', date '2027-04-06', null),
    ('カイドウ', date '2027-05-01', null),
    ('モンキー・D・ガープ', date '2027-05-02', null),
    ('モンキー・D・ルフィ', date '2027-05-05', null),
    ('センゴク', date '2027-05-09', null),
    ('シルバーズ・レイリー', date '2027-05-13', null),
    ('コビー', date '2027-05-13', null),
    ('キャロット', date '2027-05-24', null),
    ('ナミ', date '2027-07-03', null),
    ('ドンキホーテ・ロシナンテ', date '2027-07-15', null),
    ('マーシャル・D・ティーチ', date '2027-08-03', null),
    ('バギー', date '2027-08-08', null),
    ('イッショウ', date '2027-08-10', null),
    ('サカズキ', date '2027-08-16', null),
    ('ジュエリー・ボニー', date '2027-09-01', null),
    ('ボア・ハンコック', date '2027-09-02', null),
    ('クロコダイル', date '2027-09-05', null),
    ('クザン', date '2027-09-21', null),
    ('ポーロ・マルコ', date '2027-10-05', null),
    ('モンキー・D・ドラゴン', date '2027-10-05', null),
    ('トラファルガー・ロー', date '2027-10-06', null),
    ('たしぎ', date '2027-10-06', null),
    ('光月モモの助', date '2027-10-07', null),
    ('ドンキホーテ・ドフラミンゴ', date '2027-10-23', null),
    ('ヤマト', date '2027-11-03', null),
    ('ロロノア・ゾロ', date '2027-11-11', null),
    ('ボルサリーノ', date '2027-11-23', null),
    ('シャーロット・カタクリ', date '2027-11-25', null),
    ('光月日和', date '2027-12-23', null),
    ('トニートニー・チョッパー', date '2027-12-24', null)
) as v(name, d, memo)
join works w on w.name = 'ONE PIECE'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の46件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'ONE PIECE' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
