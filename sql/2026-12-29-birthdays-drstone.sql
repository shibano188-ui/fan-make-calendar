-- =========================================================
-- Dr.STONE のキャラの誕生日を予定にする（35人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 単行本22巻のおまけほか（日本語版 Wikipedia と、英語の Fandom の出典つきの記載が一致）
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
    ('獅子王未来', date '2026-12-31', null),
    ('石神千空', date '2027-01-04', null),
    ('ルーナ・ライト', date '2027-01-30', null),
    ('上井陽', date '2027-01-31', null),
    ('クロム', date '2027-02-04', null),
    ('カセキ', date '2027-02-09', null),
    ('アマリリス', date '2027-02-14', null),
    ('紅葉ほむら', date '2027-03-03', null),
    ('イバラ', date '2027-03-23', null),
    ('小川杠', date '2027-03-31', null),
    ('浅霧幻', date '2027-04-01', null),
    ('大木大樹', date '2027-04-02', null),
    ('銀狼', date '2027-04-07', null),
    ('ルリ', date '2027-04-14', null),
    ('コクヨウ', date '2027-04-19', null),
    ('モズ', date '2027-05-05', null),
    ('カルロス・バリオス', date '2027-05-30', null),
    ('西園寺羽京', date '2027-06-05', null),
    ('ジョエル・ギア', date '2027-06-10', null),
    ('北東西南', date '2027-06-21', null),
    ('マックス・アダムス', date '2027-06-30', null),
    ('キリサメ', date '2027-07-07', null),
    ('金狼', date '2027-07-09', null),
    ('コハク', date '2027-08-08', null),
    ('マグマ', date '2027-08-22', null),
    ('花田仁姫', date '2027-08-31', null),
    ('スタンリー・スナイダー', date '2027-09-01', null),
    ('スイカ', date '2027-09-09', null),
    ('松風', date '2027-09-15', null),
    ('ゼノ・ヒューストン・ウイングフィールド', date '2027-10-01', null),
    ('石神百夜', date '2027-10-08', null),
    ('獅子王司', date '2027-10-10', null),
    ('七海龍水', date '2027-11-11', null),
    ('氷月', date '2027-11-30', null),
    ('チェルシー・チャイルド', date '2027-12-20', null)
) as v(name, d, memo)
join works w on w.name = 'Dr.STONE'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の35件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'Dr.STONE' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
