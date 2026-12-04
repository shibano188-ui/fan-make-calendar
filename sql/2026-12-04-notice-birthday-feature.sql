-- =========================================================
-- 誕生日の機能（2026-12-03 本番）を、今の利用者に「運営から」のお知らせで伝える。
-- アプリを開いたときに下からカードで1回出て、「開く」で探すの「誕生日」タブへ（プッシュは送らない）。
--
-- 送る人: 作品をフォローしている人全員（participations がある人）。同じお知らせをもう送ってある人には送らない。
--
-- **流すのは iOS の誕生日の入った版が公開されてから**。前に流すと、iPhone の人は開いても誕生日のタブが無い。
-- 先に開発用（fanhive-dev）で流して、最後の select の件数を見る。
--
-- 適用：
--   開発……2026-12-04 流した（100人に1件ずつ・もう一度流しても増えない）
--   本番……2026-12-04 柴野が流した（1439人）
-- =========================================================
insert into notifications (user_id, kind, title, body, path)
select u.user_id, 'support', 'キャラの誕生日が見られるようになりました',
  '探すの「誕生日」タブで、フォロー中の作品のキャラの誕生日を一覧できます。下の「＋」から誕生日を投稿して、ファンアートやグッズの写真を添えて盛り上げましょう！' || E'\n' ||
  'iPhone の場合は、アプリを最新版（1.26）にしてからご確認ください。',
  '/explore?tab=birthday'
from (select distinct user_id from participations) u
where not exists (
  select 1 from notifications n
  where n.user_id = u.user_id and n.kind = 'support' and n.title = 'キャラの誕生日が見られるようになりました'
);

select count(*) as sent from notifications
where kind = 'support' and title = 'キャラの誕生日が見られるようになりました';
