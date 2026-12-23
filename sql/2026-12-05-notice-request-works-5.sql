-- 作品の追加を依頼してくれた人に「運営から」のお知らせを送る（2026-12-05 作成）。
-- 書き方は sql/2026-11-14-notice-request-works-3.sql と同じ。依頼は feedbacks の page='/onboarding/works'。
--
-- 送るのは、その作品に予定が入っているときだけ（開いても空にならないように）。まだ無い人には送らず、
-- 予定が入ってから**同じファイルをもう一度流せば**送れる（もう送った人には二度送らない＝お知らせの題と行き先で見る）。
--   a0e18e8d… ヒロアカ（12-02）……作品はあり、別名を 12-04 に足した。予定が無くても送る
--   c68110f6… 魔入りました！入間くん（11-06〜09・3回目）
--   6299d367… Re:ゼロから始める異世界生活（同上）
--   15daf1b5… 賢者の弟子を名乗る賢者（11-27・4回目）
--   46c0e74d… ALIEN STAGE（12-04・「エイリアンステージ」で依頼）……作品は 10-02 からあった。カタカナで出なかったので別名を足した。予定があれば送る
--   0cb82ac5… 魔法使いの夜（12-03）……作品は 12-02 にできていた。予定があれば送る（巡回で入ったら）
--   64da67d8… Free!（12-04）・ee74f929… おぱんちゅうさぎ・んぽちゃむ（12-04）……投稿で予定が入ったら
-- 同じ頭の id が2人以上当たるときは何もしない。お知らせはプッシュが飛ばない（開いたときのカードだけ）。
-- 宣伝の言葉では「推し」より「好き」（柴野 2026-12-02）なので、前の「推し活仲間」は使わない。
--
-- 適用：
--   開発……2026-12-05 Claude（開発には feedbacks が無いので、仮の表を作って流し、取り消して確かめた。ヒロアカの1件だけ出て、予定の無い作品は送らないのを確認）
--   本番……2026-12-05 柴野。送ったのは4人（ヒロアカ・ALIEN STAGE・リゼロ・魔法使いの夜）。
--         入間くん・賢者の弟子・Free!・おぱんちゅうさぎ・んぽちゃむは予定が0件でまだ送っていない

insert into notifications (user_id, kind, title, body, path)
select u.user_id, 'support', v.title,
  coalesce(v.body,
    'ご依頼ありがとうございます。「' || w.name || '」を追加しました。探すから予定をご覧いただけます。' || E'\n' ||
    'FanHive の予定は、みんなの投稿で充実していきます。一緒に楽しむ友だちも、どんどん誘ってみてください！'),
  '/explore?work=' || w.id
from (values
  ('a0e18e8d%', '僕のヒーローアカデミア', 'ご依頼の作品について',
   'ご依頼ありがとうございます。「僕のヒーローアカデミア」は、「ヒロアカ」でも検索できるようにしました。探すから予定をご覧いただけます。',
   false),
  ('c68110f6%', '魔入りました！入間くん', 'ご依頼の作品を追加しました', null, true),
  ('6299d367%', 'Re:ゼロから始める異世界生活', 'ご依頼の作品を追加しました', null, true),
  ('15daf1b5%', '賢者の弟子を名乗る賢者', 'ご依頼の作品を追加しました', null, true),
  ('46c0e74d%', 'ALIEN STAGE', 'ご依頼の作品について',
   'ご依頼ありがとうございます。「ALIEN STAGE」は、「エイリアンステージ」でも検索できるようにしました。探すから予定をご覧いただけます。',
   true),
  ('0cb82ac5%', '魔法使いの夜', 'ご依頼の作品を追加しました', null, true),
  ('64da67d8%', 'Free!', 'ご依頼の作品を追加しました', null, true),
  ('ee74f929%', 'おぱんちゅうさぎ', 'ご依頼の作品を追加しました', null, true),
  ('ee74f929%', 'んぽちゃむ', 'ご依頼の作品を追加しました', null, true)
) as v(uid, work_name, title, body, need_events)
join works w on w.name = v.work_name
join lateral (
  select distinct user_id from feedbacks
  where page = '/onboarding/works' and user_id::text like v.uid
) u on true
where (select count(distinct user_id) from feedbacks where page = '/onboarding/works' and user_id::text like v.uid) = 1
  and (not v.need_events or exists (select 1 from events e where e.work_id = w.id and e.pool = 0))
  and not exists (
    select 1 from notifications n
    where n.user_id = u.user_id and n.kind = 'support' and n.title = v.title and n.path = '/explore?work=' || w.id
  );

-- 確かめ: 作品ごとの予定の数と、送ったかどうか（sent が空の作品は、予定が入ってからもう一度流す）
select w.name,
  (select count(*) from events e where e.work_id = w.id and e.pool = 0) as events,
  w.participant_count as followers,
  (select string_agg(left(n.user_id::text, 8), ',') from notifications n
    where n.kind = 'support' and n.path = '/explore?work=' || w.id) as sent
from works w
where w.name in ('僕のヒーローアカデミア', '魔入りました！入間くん', 'Re:ゼロから始める異世界生活', '賢者の弟子を名乗る賢者',
                 'ALIEN STAGE', '魔法使いの夜', 'Free!', 'おぱんちゅうさぎ', 'んぽちゃむ')
order by w.name;
