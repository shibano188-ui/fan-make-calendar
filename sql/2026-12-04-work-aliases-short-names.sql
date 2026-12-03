-- =========================================================
-- よく使われる略称で作品が出てこない問題（2026-12-03 柴野「ヒロアカで検索しても出てこない」）
-- 作品名に含まれない略称だけを、別名辞書（work_aliases・source='manual'）に足す。
-- 「鬼滅」「呪術」「コナン」のように作品名の一部になっているものは、名前の部分一致で出るので足さない
-- alias_norm は src/lib/workAliases.ts の normalizeWorkName と同じ（ここの語は記号・空白を含まないので小文字にするだけ）
-- 足すだけ（消す・書き換えるものは無い）。同じ別名がもうあれば何もしない
--
-- 適用：
--   開発……2026-12-04 Claude
--   本番……2026-12-04 Claude（柴野の指示）
-- =========================================================
insert into work_aliases (work_id, alias, alias_norm, source)
select w.id, v.alias, lower(normalize(v.alias, NFKC)), 'manual'
from (values
  ('ヒロアカ', '僕のヒーローアカデミア'),
  ('ブルロ', 'ブルーロック'),
  ('黒バス', '黒子のバスケ'),
  ('まどマギ', '魔法少女まどか☆マギカ'),
  ('ツイステ', 'ディズニー ツイステッドワンダーランド'),
  ('うたプリ', 'うたの☆プリンスさまっ♪'),
  ('アイマス', 'アイドルマスター'),
  ('ゼンゼロ', 'ゼンレスゾーンゼロ'),
  ('とうらぶ', '刀剣乱舞'),
  ('サカモトデイズ', 'SAKAMOTO DAYS'),
  ('サカデイ', 'SAKAMOTO DAYS'),
  ('ワートリ', 'ワールドトリガー'),
  ('ドクスト', 'Dr.STONE'),
  ('ドクターストーン', 'Dr.STONE'),
  ('ポケモン', 'ポケットモンスター'),
  ('ワンピース', 'ONE PIECE'),
  ('ワンピ', 'ONE PIECE'),
  ('新テニ', '新テニスの王子様'),
  ('あくねこ', '悪魔執事と黒い猫'),
  ('ウィンブレ', 'WINDBREAKER'),
  ('ヒカ碁', 'ヒカルの碁'),
  ('ブリーチ', 'BLEACH'),
  ('進撃', '進撃の巨人')
) as v(alias, work_name)
join works w on w.name = v.work_name
on conflict (alias_norm) do nothing;

select a.alias, w.name from work_aliases a join works w on w.id = a.work_id
where a.source = 'manual' and a.created_at > now() - interval '10 minutes' order by 1;
