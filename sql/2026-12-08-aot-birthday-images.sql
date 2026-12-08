-- =========================================================
-- 進撃の巨人のキャラの誕生日に、公式の誕生日の画像を付ける（15人・2026-12-08）
--
-- 出どころ: TVアニメ公式の X（@anime_shingeki）の「バースデーアート」の投稿（劇中のカット・キャラごとに1件・2025/12〜2026/11）。
-- 画像は投稿の全部。エレン・アルミンは原作公式（@shingeki_FLY）の誕生日の投稿の画像も後ろに足す
-- 予定は sql/2026-12-08-aot-birthdays.sql で入れたもの（2026-12-09〜2027-12-08）。画像がまだ無いものだけ書き換える
--
-- 適用：
--   開発……2026-12-08 Claude（柴野の指示）
--   本番……2026-12-08 Claude（柴野の指示）
-- =========================================================
update events e
set image_url = v.img, source_url = v.src
from (values
    ('ポルコ・ガリアード', '["https://pbs.twimg.com/media/HV3h9dWbcAAObhH.jpg?name=orig", "https://pbs.twimg.com/media/HV3h_bBb0AAYZnB.jpg?name=orig", "https://pbs.twimg.com/media/HV3iAyMbMAAAFzK.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2120471609622532100'),
    ('アルミン・アルレルト', '["https://pbs.twimg.com/media/HVjH9mZboAE9PhG.jpg?name=orig", "https://pbs.twimg.com/media/HVjH-xhasAACK4t.jpg?name=orig", "https://pbs.twimg.com/media/HVjIANXbEAAQsVZ.jpg?name=orig", "https://pbs.twimg.com/media/F98rcopbAAA7GhV.jpg?name=orig", "https://pbs.twimg.com/media/F98rcola8AAdhPz.jpg?name=orig", "https://pbs.twimg.com/media/F98rcoma8AA-qm7.jpg?name=orig", "https://pbs.twimg.com/media/F98rcpKagAA_0xS.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2117572504244142342'),
    ('エルヴィン・スミス', '["https://pbs.twimg.com/media/HUfIOHiaYAETXGa.jpg?name=orig", "https://pbs.twimg.com/media/HUfIP2dagAE8bCS.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2110203950766973334'),
    ('ハンジ・ゾエ', '["https://pbs.twimg.com/media/HPClwf3aAAEQuZF.jpg?name=orig", "https://pbs.twimg.com/media/HPClx-4bwAAjSCS.jpg?name=orig", "https://pbs.twimg.com/media/HPCly6IbMAAyaGy.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2096191624216764543'),
    ('ライナー・ブラウン', '["https://pbs.twimg.com/media/HMsaZQybEAA-y_1.jpg?name=orig", "https://pbs.twimg.com/media/HMsaaCyaYAACOly.jpg?name=orig", "https://pbs.twimg.com/media/HMsaaxdacAATfx2.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2083508037898129653'),
    ('サシャ・ブラウス', '["https://pbs.twimg.com/media/HMsZy8IbsAAE42v.jpg?name=orig", "https://pbs.twimg.com/media/HMsZzzcaUAAd1cZ.jpg?name=orig", "https://pbs.twimg.com/media/HMsZ0tsacAAtljM.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2081333712428703903'),
    ('マルコ・ボット', '["https://pbs.twimg.com/media/HIk12k0bAAAHJfs.jpg?name=orig", "https://pbs.twimg.com/media/HIk135Ua0AAtPE7.jpg?name=orig", "https://pbs.twimg.com/media/HIk144qakAELDX0.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2066853307088302084'),
    ('コニー・スプリンガー', '["https://pbs.twimg.com/media/HF79sFJaAAAbk9X.jpg?name=orig", "https://pbs.twimg.com/media/HF795byboAA1B3z.jpg?name=orig", "https://pbs.twimg.com/media/HF796ovasAAEZ7b.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2050530745584894324'),
    ('ジャン・キルシュタイン', '["https://pbs.twimg.com/media/HE4k3EUb0AAbB5r.jpg?name=orig", "https://pbs.twimg.com/media/HE4k4I6aQAA5z5K.jpg?name=orig", "https://pbs.twimg.com/media/HE4k5AeaEAAw2uV.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2041471057224429816'),
    ('エレン・イェーガー', '["https://pbs.twimg.com/media/HDgm-8RbUAAfINX.jpg?name=orig", "https://pbs.twimg.com/media/HDgm_9eakAAhK18.jpg?name=orig", "https://pbs.twimg.com/media/HDgnBREaAAA5-i3.jpg?name=orig", "https://pbs.twimg.com/media/HEYTfOoasAA9VKX.jpg?name=orig", "https://pbs.twimg.com/media/HEYToZ9a0AAUpw7.jpg?name=orig", "https://pbs.twimg.com/media/HEYTpZbagAErDv3.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2038571941221842966'),
    ('アニ・レオンハート', '["https://pbs.twimg.com/media/HDsYNvcakAE_vJ1.jpg?name=orig", "https://pbs.twimg.com/media/HDsYNvnakAARokP.jpg?name=orig", "https://pbs.twimg.com/media/HDsYNvqbMAEYSUH.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2035672847478047041'),
    ('ミカサ・アッカーマン', '["https://pbs.twimg.com/media/G8dYa5MakAABXuX.jpg?name=orig", "https://pbs.twimg.com/media/G8dYb7qbEAAtgz_.jpg?name=orig", "https://pbs.twimg.com/media/G8dYcx1bIAAWLem.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2021177324541255686'),
    ('ヒストリア・レイス', '["https://pbs.twimg.com/media/G8cKSJda4AAgGYO.jpg?name=orig", "https://pbs.twimg.com/media/G8cKSMBakAY5JJp.jpg?name=orig", "https://pbs.twimg.com/media/G8cKSLyakAUhK3D.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2011755252916146182'),
    ('ベルトルト・フーバー', '["https://pbs.twimg.com/media/G8cLahiboAAdlRx.jpg?name=orig", "https://pbs.twimg.com/media/G8cLbmFakAIe0WN.jpg?name=orig", "https://pbs.twimg.com/media/G8cLcjVbwAE2lSH.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2005957041202802802'),
    ('リヴァイ・アッカーマン', '["https://pbs.twimg.com/media/G8cIzjwakAES-vK.jpg?name=orig", "https://pbs.twimg.com/media/G8cI0idbQAAs3Og.jpg?name=orig", "https://pbs.twimg.com/media/G8cI1r6bsAAv_ZQ.jpg?name=orig"]', 'https://x.com/anime_shingeki/status/2004160203756130606')
) as v(name, img, src), works w
where w.name = '進撃の巨人' and e.work_id = w.id and e.category = '誕生日'
  and e.title = v.name || 'の誕生日' and e.event_date > date '2026-12-08' and e.image_url is null;

-- 確かめ: 画像つき15件になるはず
select count(*) as total, count(image_url) as with_image
from events e join works w on w.id = e.work_id
where w.name = '進撃の巨人' and e.category = '誕生日' and e.event_date > date '2026-12-08';
