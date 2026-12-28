-- 推しカードの1枚目の「推しポイント」と「いつから」を、公開プロフィールに置く（2026-12-28 柴野）。
-- 名前を押した窓の推しカードに出す。作品と推しは、前からある fav_works と oshi に入れるので列は足さない。
-- **足すだけ**（user_settings に列を2つ）。今ある列・行・ポリシーは変えない。
-- user_settings は公開プロフィール（誰でも読める・書けるのは本人の行だけ）。RLS は行ごとなので、新しい列にもそのまま効く。
-- 買う物・値段・写真はここに入れない（端末の中だけ）。
-- 流す前でも画面は動く: 読む時は前からある列だけで出し、書く時は端末への保存だけが成功する（src/lib/api.ts の ProfileExtras）。
-- まだどこにも流していない。開発用（fanhive-dev）→ 本番の順に流し、流したらここに書く。

begin;
-- 推しポイント（3つまで）
alter table public.user_settings add column if not exists oshi_points text[]
  check (oshi_points is null or (cardinality(oshi_points) <= 3 and length(array_to_string(oshi_points, '')) <= 60));
-- いつから（'2024-10'）
alter table public.user_settings add column if not exists oshi_since text
  check (oshi_since is null or oshi_since ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
commit;

-- 画面から新しい列が見えるようにする（API の列の控えを読み直す）
notify pgrst, 'reload schema';

-- 確認用:
--   select column_name from information_schema.columns
--    where table_name = 'user_settings' and column_name in ('oshi_points', 'oshi_since');  -- 2行になればOK
-- 戻す時（書いた中身は消える）:
--   alter table public.user_settings drop column if exists oshi_points, drop column if exists oshi_since;
