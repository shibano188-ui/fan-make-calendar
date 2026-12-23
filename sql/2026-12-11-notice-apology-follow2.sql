-- iPhone で起動直後に落ちていたことのお詫びと、無料のフォローを2作品に増やしたことを「運営から」のお知らせで伝える（2026-12-11 作成）。
--   落ちていたもの: iOS 1.27・1.28 が iOS 27 の端末で起動直後に落ちる（UIScene 未対応）。1.29（2026-12-10 配信）で直った。
--   上限: 2026-11-27 以降に作ったアカウントの無料フォローを 1 → 2（src/lib/premium.ts）。前からの人は5作品のまま。
--   iPhone は 1.30（ビルド47）から2作品になる。**流すのは iOS 1.30 が公開されてから**（前に流すと iPhone ではまだ1作品）。
--
-- 送る人:
--   全員に送る。iPhone の人（push_tokens の platform='ios' か、feedbacks を iOS から送った人）……お詫び＋画像の扱い
--   それ以外（Android・Web。通知を許可していない iPhone の人もここに入る）……画像の扱い
--   11/27 以降に始めた無料の人にだけ「2作品に変更」の一文を足す
-- 同じお知らせをもう送ってある人には送らない（2回流しても1回分だけ）。
-- 先に開発用（fanhive-dev）で流して、最後の select の件数を見る。
--
-- 適用：**流さない**（2026-12-21 柴野。12/19 に無料のフォローを全員5作品にして「2作品」の文が古くなり、お詫びも時期を過ぎたため）
--   開発用……（未）
--   本番……（未）

with ios as (
  select user_id from push_tokens where platform = 'ios' and user_id is not null
  union
  select user_id from feedbacks where platform = 'ios' and user_id is not null
),
targets as (
  select u.id as user_id,
         (u.id in (select user_id from ios)) as is_ios,
         -- 2作品の話をするのは「11/27 以降に始めた無料の人」だけ（前からの人は5作品・プレミアムは無制限なので関係ない）
         (u.created_at >= '2026-11-27 00:00:00+09'
          and coalesce(p.subscription_status, 'free') not in ('active', 'grace')) as is_new
  from auth.users u
  left join public.user_private p on p.user_id = u.id
)
insert into notifications (user_id, kind, title, body, path)
select t.user_id, 'support',
  case when t.is_ios then 'ご迷惑をおかけしました' else '画像の扱いを見直しました' end,
  case when t.is_ios
    then 'iOS 27 の環境で、アプリが起動しなくなる不具合が発生しておりました。ご不便をおかけして申し訳ありません。最新版（1.29 以降）で修正しています。' || E'\n' || 'また、画像の扱いを見直し、提携しているショップ（Yahoo!ショッピング・楽天市場など）の規約に沿った商品画像と、ユーザーの方が投稿した画像だけを表示するようにしました。出典は予定の詳細画面に記載しています。'
    else '画像の扱いを見直し、提携しているショップ（Yahoo!ショッピング・楽天市場など）の規約に沿った商品画像と、ユーザーの方が投稿した画像だけを表示するようにしました。出典は予定の詳細画面に記載しています。' end
  || case when t.is_new then E'\n' || 'あわせて、無料プランでフォローできる作品を1つから2つに変更しました。' else '' end
  || E'\n' || '何か気になるところがあれば、マイページの「バグ・改善の報告」から教えてください。',
  '/'
from targets t
where not exists (
    select 1 from notifications n
    where n.user_id = t.user_id and n.kind = 'support'
      and n.title in ('ご迷惑をおかけしました', '画像の扱いを見直しました')
  );

select title, count(*) as sent from notifications
where kind = 'support' and title in ('ご迷惑をおかけしました', '画像の扱いを見直しました')
group by title;
