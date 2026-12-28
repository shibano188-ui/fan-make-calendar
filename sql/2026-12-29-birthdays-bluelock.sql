-- =========================================================
-- ブルーロック のキャラの誕生日を予定にする（40人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 公式ファンブック『エゴイストバイブル』（英語の Fandom の情報欄の出典）。主な人だけ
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
    ('七星虹郎', date '2027-01-01', null),
    ('我牙丸吟', date '2027-01-02', null),
    ('ラヴィーニョ', date '2027-01-07', null),
    ('二子一揮', date '2027-02-05', null),
    ('國神錬介', date '2027-03-11', null),
    ('アレクシス・ネス', date '2027-03-16', null),
    ('成早朝日', date '2027-03-20', null),
    ('時光青志', date '2027-03-21', null),
    ('絵心甚八', date '2027-03-31', null),
    ('潔世一', date '2027-04-01', null),
    ('ノエル・ノア', date '2027-04-02', null),
    ('雪宮剣優', date '2027-04-28', null),
    ('凪誠士郎', date '2027-05-06', null),
    ('吉良涼介', date '2027-05-23', null),
    ('クリス・プリンス', date '2027-06-02', null),
    ('ジュリアン・ロキ', date '2027-06-09', null),
    ('馬狼照英', date '2027-06-27', null),
    ('オリヴァ・愛空', date '2027-06-30', null),
    ('ドン・ロレンゾ', date '2027-07-04', null),
    ('五十嵐栗夢', date '2027-07-06', null),
    ('士道龍聖', date '2027-07-07', null),
    ('今村遊大', date '2027-07-15', null),
    ('蜂楽廻', date '2027-08-08', null),
    ('御影玲王', date '2027-08-12', null),
    ('烏旅人', date '2027-08-15', null),
    ('帝襟アンリ', date '2027-08-17', null),
    ('黒名蘭世', date '2027-09-06', null),
    ('糸師凛', date '2027-09-09', null),
    ('マルク・スナッフィー', date '2027-10-03', null),
    ('閃堂秋人', date '2027-10-07', null),
    ('糸師冴', date '2027-10-10', null),
    ('雷市陣吾', date '2027-10-11', null),
    ('剣城斬鉄', date '2027-10-30', null),
    ('蟻生十兵衛', date '2027-11-03', null),
    ('久遠渉', date '2027-11-16', null),
    ('伊右衛門送人', date '2027-11-19', null),
    ('氷織羊', date '2027-11-30', null),
    ('乙夜影汰', date '2027-12-03', null),
    ('千切豹馬', date '2027-12-23', null),
    ('ミヒャエル・カイザー', date '2027-12-25', null)
) as v(name, d, memo)
join works w on w.name = 'ブルーロック'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の40件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = 'ブルーロック' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
