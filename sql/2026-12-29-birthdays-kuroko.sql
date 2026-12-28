-- =========================================================
-- 黒子のバスケ のキャラの誕生日を予定にする（60人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 日本語版 Wikipedia のキャラのプロフィール（英語の Fandom と57人が一致。食い違う3人は入れない）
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
    ('荒木雅子', date '2027-01-03', null),
    ('花宮真', date '2027-01-12', null),
    ('白金永治', date '2027-01-23', null),
    ('黒子テツヤ', date '2027-01-31', null),
    ('関口徹', date '2027-02-04', null),
    ('相田リコ', date '2027-02-05', null),
    ('相田景虎', date '2027-02-06', null),
    ('森山由孝', date '2027-02-13', null),
    ('樋口正太', date '2027-02-25', null),
    ('黛千尋', date '2027-03-01', null),
    ('武内源太', date '2027-03-03', null),
    ('津川智紀', date '2027-03-05', null),
    ('真田直人', date '2027-03-24', null),
    ('若松孝輔', date '2027-04-16', null),
    ('大坪泰介', date '2027-04-20', null),
    ('福田寛', date '2027-04-26', null),
    ('根武谷永吉', date '2027-04-30', null),
    ('土田聡史', date '2027-05-01', null),
    ('桃井さつき', date '2027-05-04', null),
    ('日向順平', date '2027-05-16', null),
    ('河原浩一', date '2027-05-18', null),
    ('福井健介', date '2027-05-23', null),
    ('中谷仁亮', date '2027-06-03', null),
    ('今吉翔一', date '2027-06-03', null),
    ('木吉鉄平', date '2027-06-10', null),
    ('諏佐佳典', date '2027-06-15', null),
    ('黄瀬涼太', date '2027-06-18', null),
    ('古橋康次郎', date '2027-06-30', null),
    ('原一哉', date '2027-07-03', null),
    ('緑間真太郎', date '2027-07-07', null),
    ('虹村修造', date '2027-07-10', null),
    ('久保田正也', date '2027-07-15', null),
    ('劉偉', date '2027-07-19', null),
    ('葉山小太郎', date '2027-07-25', null),
    ('笠松幸男', date '2027-07-29', null),
    ('火神大我', date '2027-08-02', null),
    ('山崎弘', date '2027-08-04', null),
    ('木村信介', date '2027-08-06', null),
    ('アレクサンドラ＝ガルシア', date '2027-08-08', null),
    ('荻原シゲヒロ', date '2027-08-10', null),
    ('早川充洋', date '2027-08-18', null),
    ('青峰大輝', date '2027-08-31', null),
    ('岡村建一', date '2027-09-01', null),
    ('桜井良', date '2027-09-09', null),
    ('小金井慎二', date '2027-09-11', null),
    ('実渕玲央', date '2027-09-23', null),
    ('小堀浩志', date '2027-10-02', null),
    ('紫原敦', date '2027-10-09', null),
    ('伊月俊', date '2027-10-23', null),
    ('氷室辰也', date '2027-10-30', null),
    ('灰崎祥吾', date '2027-11-02', null),
    ('瀬戸健太郎', date '2027-11-02', null),
    ('降旗光樹', date '2027-11-08', null),
    ('宮地清志', date '2027-11-11', null),
    ('高尾和成', date '2027-11-21', null),
    ('原澤克徳', date '2027-11-22', null),
    ('松岡大吾', date '2027-11-25', null),
    ('水戸部凛之助', date '2027-12-03', null),
    ('白金耕造', date '2027-12-03', null),
    ('赤司征十郎', date '2027-12-20', null)
) as v(name, d, memo)
join works w on w.name = '黒子のバスケ'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の60件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '黒子のバスケ' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
