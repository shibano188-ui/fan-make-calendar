-- =========================================================
-- 大型アップデート（おまかせ・推しカード）を、今の利用者に「運営から」のお知らせで伝える。
-- アプリを開いたときに下からカードで1回出て、「開く」でおまかせへ（プッシュは送らない）。書き方は sql/2026-12-04-notice-birthday-feature.sql と同じ。
--
-- **流すのは iOS の新しい版が公開されてから**。前に流すと、iPhone の人は開いてもおまかせのタブも推しカードも無い。
-- 先に開発用（fanhive-dev）で流して、最後の select の件数を見る。
--
-- 同じ2つは、新しい版を初めて開いたときの知らせ（src/components/AppNews.tsx）がアプリの全員に出す。
-- 続けて送ると同じ事を2回言うので、送るなら公開から1〜2週間あけて、まだ条件が無い人だけに（下の ★ の行を生かす）。
-- 公開より後に入った人は、最初の案内で条件を作っているので ★ で外れる。
--
-- 送る人: 作品をフォローしている人全員（participations がある人）。同じお知らせをもう送ってある人には送らない（題で見る）。
-- 文は2つの案。使わない方を消す（題を変えたら、not exists と最後の select の題も同じにする）。
--
-- 適用：まだどこにも流していない
-- =========================================================

-- 案1（短い）
insert into notifications (user_id, kind, title, body, path)
select u.user_id, 'support', 'おまかせと推しカードができました',
  'おまかせ：作品と種類を選ぶと、新しい予定が届きます。' || E'\n' ||
  '推しカード：推しを1枚にして、X で共有できます（マイページ）。',
  '/auto-add'
from (select distinct user_id from participations) u
where not exists (
  select 1 from notifications n
  where n.user_id = u.user_id and n.kind = 'support' and n.title = 'おまかせと推しカードができました'
)
-- ★ and not exists (select 1 from auto_add_rules r where r.user_id = u.user_id)
;

select count(*) as sent from notifications
where kind = 'support' and title = 'おまかせと推しカードができました';

-- 案2（少し詳しい）。こちらにするときは、案1の insert の題と本文をこれに替える。版の番号は公開した版に直す
--   'おまかせと推しカードができました',
--   '下の「おまかせ」で作品と種類を選ぶと、新しい予定が届きます。気になる予定に ♡ すると、カレンダーに入ります。' || E'\n' ||
--   'マイページでは推しカードをつくって、X で共有できます。写真や色も変えられます。' || E'\n' ||
--   'iPhone の場合は、アプリを最新版（1.◯◯）にしてからご確認ください。',
