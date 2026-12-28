-- =========================================================
-- 文豪ストレイドッグス のキャラの誕生日を予定にする（37人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 日本語版 Wikipedia のキャラの紹介（英語の Fandom と30人が一致）＋ Fandom に出典がある5人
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
    ('夢野久作', date '2027-01-04', null),
    ('福沢諭吉', date '2027-01-10', null),
    ('尾崎紅葉', date '2027-01-10', null),
    ('エドガー・アラン・ポオ', date '2027-01-19', null),
    ('田山花袋', date '2027-01-22', null),
    ('芥川銀', date '2027-02-04', null),
    ('梶井基次郎', date '2027-02-17', null),
    ('森鴎外', date '2027-02-17', null),
    ('ジョン・スタインベック', date '2027-02-27', null),
    ('芥川龍之介', date '2027-03-01', null),
    ('小栗虫太郎', date '2027-03-14', null),
    ('谷崎ナオミ', date '2027-03-26', null),
    ('ニコライ・ゴーゴリ', date '2027-04-01', null),
    ('中原中也', date '2027-04-29', null),
    ('中島敦', date '2027-05-05', null),
    ('澁澤龍彦', date '2027-05-08', null),
    ('太宰治', date '2027-06-19', null),
    ('ナサニエル・ホーソーン', date '2027-07-04', null),
    ('広津柳浪', date '2027-07-15', null),
    ('谷崎潤一郎', date '2027-07-24', null),
    ('立原道造', date '2027-07-30', null),
    ('ハーマン・メルヴィル', date '2027-08-01', null),
    ('ラヴクラフト', date '2027-08-20', null),
    ('宮沢賢治', date '2027-08-27', null),
    ('国木田独歩', date '2027-08-30', null),
    ('フィッツジェラルド', date '2027-09-24', null),
    ('坂口安吾', date '2027-10-20', null),
    ('江戸川乱歩', date '2027-10-21', null),
    ('泉鏡花', date '2027-11-04', null),
    ('マーガレット・ミッチェル', date '2027-11-08', null),
    ('アンドレ・ジイド', date '2027-11-22', null),
    ('ルイーザ・メイ・オルコット', date '2027-11-29', null),
    ('ルーシー・モード・モンゴメリ', date '2027-11-30', null),
    ('マーク・トウェイン', date '2027-11-30', null),
    ('種田山頭火', date '2027-12-03', null),
    ('与謝野晶子', date '2027-12-07', null),
    ('綾辻行人', date '2027-12-23', null)
) as v(name, d, memo)
join works w on w.name = '文豪ストレイドッグス'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の37件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '文豪ストレイドッグス' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
