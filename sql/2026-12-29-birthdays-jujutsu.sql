-- =========================================================
-- 呪術廻戦キャラの誕生日の追加ぶんを予定にする（4人・2026-12-29）
--
-- ハイキュー!!（sql/2026-12-03-haikyu-birthdays.sql）・進撃の巨人（sql/2026-12-08-aot-birthdays.sql）と同じやり方
--   1年分（2026-12-30〜2027-12-29）をまとめて入れる。後の日に流すときは、過ぎた日付ぶんも入る
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする
--   予定ごとの画像は付けない
--
-- 出どころ: 前に入っていなかった4人だけ。公式 X・アニメ・漫画を出典にした記載（英語の Fandom）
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
    ('金田太一', date '2027-02-10', null),
    ('乙骨憂花', date '2027-03-18', null),
    ('星綺羅羅', date '2027-04-29', '呪術高専'),
    ('岡崎正', date '2027-08-09', null)
) as v(name, d, memo)
join works w on w.name = '呪術廻戦'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: この作品のこれからの誕生日の数（今回の4件＋前から入っていた分）
select count(*) as total
from events e join works w on w.id = e.work_id
where w.name = '呪術廻戦' and e.category like '%誕生日%' and e.event_date > date '2026-12-29';
