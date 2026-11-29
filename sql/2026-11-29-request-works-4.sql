-- =========================================================
-- 作品の追加依頼（4回目）の1作品を作る（2026-11-29）
--
-- 依頼は feedbacks の page='/onboarding/works'（11-27 の分・15daf1b5…）
--   賢者の弟子を名乗る賢者（別名: わしかわ・賢でし）
--     グッズはあみあみ Yahoo! 店に6点あるが全部在庫切れ。予約できるのは漫画の特装版だけ（11/29 時点）
--     Yahoo! の巡回（api/_catalog.ts の YAHOO_WORKS）に足し、予約品が出たら入るようにする。ムービックは未確認
--   お知らせは予定が入ってから送る（メルクストーリアと同じ）
--
-- 別名の alias_norm は、ボット（api/_crawl.ts workKey）とアプリ（src/lib/workAliases.ts）で同じ値になるものだけ。
--
-- 適用：
--   開発……2026-11-29 Claude（柴野の指示。1作品・別名2つを確認）
--   本番……2026-11-29 Claude（柴野の指示。1作品・別名2つを確認）
-- =========================================================

-- SQL Editor で全体を1回で実行する。1つの do ブロックなので、途中で失敗したら全部取り消される
do $$
begin
  insert into works (name) values
    ('賢者の弟子を名乗る賢者')
  on conflict do nothing;

  insert into work_aliases (work_id, alias, alias_norm, source)
  select w.id, v.alias, v.norm, 'manual'
  from (values
    ('賢者の弟子を名乗る賢者', 'わしかわ', 'わしかわ'),
    ('賢者の弟子を名乗る賢者', '賢でし', '賢でし')
  ) as v(work_name, alias, norm)
  join works w on w.name = v.work_name
  on conflict (alias_norm) do update set work_id = excluded.work_id;
end $$;

-- 確かめ: 1行、別名が2つ出るはず
select w.name, count(distinct a.alias_norm) as aliases
from works w
left join work_aliases a on a.work_id = w.id
where w.name = '賢者の弟子を名乗る賢者'
group by w.name;
