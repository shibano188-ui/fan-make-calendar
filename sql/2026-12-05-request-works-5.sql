-- =========================================================
-- 作品の追加依頼（5回目）の5作品を作る（2026-12-05）
--
-- 依頼は feedbacks の page='/onboarding/works'（11-27〜12-05 の分）
--   ALIEN STAGE（別名: エイリアンステージ）……ムービックに商品あり（50点ほど）。api/_crawl.ts の FIXED_WORKS で巡回する
--   魔法使いの夜（別名: まほよ）……ムービックに商品あり（数点）。同上
--   Free!・おぱんちゅうさぎ・んぽちゃむ……ムービックに商品が無いので作品だけ。予定は投稿頼み（嘘喰いと同じ）
--   作らないもの:
--     ヒロアカ……作品はある。12-04 に別名「ヒロアカ」を足して検索で出るようになった（sql/2026-12-04-work-aliases-short-names.sql）
--     EBiDAN・Hey!Say!JUMP・hertz.wav（hrtz.wav・韓国のバンド）……アイドル・バンドで対象外（M!LK と同じ・柴野 2026-11-05）
--     anonymous・あのｎｙもうｓ（6件）……Google Play のテスト端末の自動入力（src/lib/screenLog.ts の TEST_DEVICE_UA と同じもの）
--     賢者の弟子を名乗る賢者……11-29 に作った（sql/2026-11-29-request-works-4.sql）
--
-- 名前が違うだけの同じ作品を作らないよう、名前（記号・空白を除いて小文字にしたもの）か別名が同じ作品があれば作らない。
-- 別名の alias_norm は、ボット（api/_crawl.ts workKey）とアプリ（src/lib/workAliases.ts）で同じ値になるものだけ。
-- 作品名の一部になっている略称（おぱんちゅ など）は、名前の部分一致で出るので足さない。
-- 足すだけ（消す・書き換えるものは無い）。
--
-- 適用：
--   開発……2026-12-05 Claude（5作品・別名2つを確認）
--   本番……2026-12-05 柴野。ALIEN STAGE（10-02）と魔法使いの夜（12-02）は作品がもうあったので作らず、別名だけ足した（既にあれば何もしない）。
--         新しく作ったのは Free!・おぱんちゅうさぎ・んぽちゃむ の3つ。ALIEN STAGE の依頼は「エイリアンステージ」で、カタカナで出なかったのが原因
-- =========================================================

-- 1つの do ブロックなので、途中で失敗したら全部取り消される
do $$
begin
  insert into works (name)
  select v.name
  from (values ('ALIEN STAGE'), ('魔法使いの夜'), ('Free!'), ('おぱんちゅうさぎ'), ('んぽちゃむ')) as v(name)
  where not exists (
    select 1 from works w
    where lower(regexp_replace(normalize(w.name, NFKC), '[\s　!！?？・:：;；~〜♪☆★‼⁉。、．，''"「」『』()（）\[\]【】]', '', 'g'))
        = lower(regexp_replace(normalize(v.name, NFKC), '[\s　!！?？・:：;；~〜♪☆★‼⁉。、．，''"「」『』()（）\[\]【】]', '', 'g'))
  )
  and not exists (
    select 1 from work_aliases a
    where a.alias_norm = lower(regexp_replace(normalize(v.name, NFKC), '[\s　!！?？・:：;；~〜♪☆★‼⁉。、．，''"「」『』()（）\[\]【】]', '', 'g'))
  );

  insert into work_aliases (work_id, alias, alias_norm, source)
  select w.id, v.alias, v.norm, 'manual'
  from (values
    ('ALIEN STAGE', 'エイリアンステージ', 'エイリアンステージ'),
    ('魔法使いの夜', 'まほよ', 'まほよ')
  ) as v(work_name, alias, norm)
  join works w on w.name = v.work_name
  on conflict (alias_norm) do nothing;
end $$;

-- 確かめ: 5行。ALIEN STAGE と魔法使いの夜は別名が1つずつ
select w.name, count(distinct a.alias_norm) as aliases, w.created_at::date as created
from works w
left join work_aliases a on a.work_id = w.id
where w.name in ('ALIEN STAGE', '魔法使いの夜', 'Free!', 'おぱんちゅうさぎ', 'んぽちゃむ')
group by w.name, w.created_at
order by w.name;
