-- 「まとめて見るが走馬灯のように流れる」と報告してくれた人に「運営から」のお知らせを1件送る（2026-12-03 作成）。
--   直したもの: PR #100（自分でめくる形に）・#101（戻ったときに見ていたところから）。
--   Android は本番の Web を開くのでもう直っている。iPhone は 1.26（ビルド41・2026-12-04 配信）で直る → 端末で文を分ける。
-- 報告は feedbacks の body に「走馬灯」を含むもの。2人以上当たるとき・もう送ってあるときは何もしない。
-- 流したあとの1つ目の select で報告の行、2つ目の select でお知らせの行が出れば送れている。
--
-- 適用：
--   本番……2026-12-04 11:10 柴野が流した（1件送れた）

insert into notifications (user_id, kind, title, body, path)
select f.user_id, 'support', 'ご報告いただいた不具合を修正しました',
  'ご報告ありがとうございます。「今週のまとめ」の「まとめて見る」で、一覧が一瞬で流れてしまう不具合を修正しました。' || E'\n' ||
  '自動では進まなくなり、画面の左右のはしを押すか、スワイプでめくれます。真ん中を押すと詳細が開き、戻ると見ていたところから続きを見られます。' || E'\n' ||
  case when f.platform = 'ios'
    then 'アプリを最新版（1.26）に更新して、ご確認ください。'
    else 'アプリはこのままで直っています。' end || E'\n' ||
  '今後も気になるところがあれば、マイページの「バグ・改善の報告」から教えてください。',
  '/'
from (
  select distinct on (user_id) user_id, platform from feedbacks
  where body like '%走馬灯%' and user_id is not null
  order by user_id, created_at desc
) f
where (select count(distinct user_id) from feedbacks where body like '%走馬灯%' and user_id is not null) = 1
  and not exists (
    select 1 from notifications n
    where n.user_id = f.user_id and n.kind = 'support' and n.title = 'ご報告いただいた不具合を修正しました'
  );

select left(user_id::text, 8) as uid, platform, left(body, 60) as body, created_at from feedbacks where body like '%走馬灯%';
select left(user_id::text, 8) as uid, title, created_at from notifications
where kind = 'support' and title = 'ご報告いただいた不具合を修正しました';
