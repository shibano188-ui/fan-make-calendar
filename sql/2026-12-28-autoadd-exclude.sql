-- おまかせ: 続けて外した種類・名前を、次から入れない（2026-12-28 柴野）
-- **足すだけ**（auto_add_rules に列を2つ）。今ある列・行・ポリシー・トリガーは変えない。既定は空＝何も外さない。
--   exclude_categories … 次から入れない種類（缶バッジ など）。条件が「ぜんぶ」「グッズぜんぶ」のときに効く
--   exclude_keywords   … 次から入れない名前。題に入っていれば入れない。「だれの」が「だれでも」の条件で効く
--   照らし方は src/lib/autoAddMatch.ts と api/_autoaddMatch.ts の isExcluded（2つは同じ中身）
-- 流す前でもアプリとボットは動く（読むときは列を名指ししない・書くときは列なしで書き直す）。「入れない？」を聞かないだけ。
-- 古い iOS の画面はこの2つの列を送らないので、条件を保存し直しても除外は残る。
-- 適用: 開発・本番とも 2026-12-29 Claude（柴野の指示）

alter table public.auto_add_rules
  add column if not exists exclude_categories text[] not null default '{}' check (cardinality(exclude_categories) <= 30),
  add column if not exists exclude_keywords text[] not null default '{}' check (cardinality(exclude_keywords) <= 30 and length(array_to_string(exclude_keywords, '')) <= 900);

-- PostgREST が新しい列をすぐ書けるように
notify pgrst, 'reload schema';

-- 確かめ用:
--   select id, categories, keywords, exclude_categories, exclude_keywords from public.auto_add_rules
--    where cardinality(exclude_categories) > 0 or cardinality(exclude_keywords) > 0;
