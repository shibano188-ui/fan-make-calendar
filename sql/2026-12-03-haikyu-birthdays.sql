-- =========================================================
-- ハイキュー!! のキャラの誕生日を予定にする（106人・2026-12-03）
--
-- 決めたこと（柴野・2026-12-03）
--   106人全員。1年分（2026-12-04〜2027-12-03）をまとめて入れる
--   新着・新着の通知には出さない → 登録日（created_at）を60日前にする（ジャンプショップの在庫品と同じ）
--   画像は公式の X の投稿のもの（JUMP j BOOKS のショーセツバンの表紙・ひながらすの誕生日の描きおろし）。27人ぶん。ほかは画像なし
--
-- 誕生日は Wikipedia の各キャラのプロフィール（単行本のプロフィールが出典）。Obsidian の Knowledge/fanhive-birthdays-haikyu.md
-- 投稿者はボット（staff.role='bot'＝FanHive公式）
-- すでに同じ日・同じ名前の誕生日の予定があれば入れない（京谷 12/7 は投稿済み）
--
-- 適用：
--   開発……2026-12-03 Claude（柴野の指示。106件・画像27件。開発にはボットが無く投稿者は空）
--   本番……2026-12-03 Claude（柴野の指示。105件を追加・京谷は投稿済み。合計106件・画像28件）
-- =========================================================

-- SQL Editor で全体を1回で実行する
insert into events (work_id, title, event_date, category, type, memo, image_url, source_url, author_id, created_at)
select w.id, v.name || 'の誕生日', v.d, '誕生日', 'event', v.memo, v.img, v.src,
       (select user_id from staff where role = 'bot' limit 1),
       now() - interval '60 days'
from (values
    ('東峰旭', date '2027-01-01', '烏野高校', '["https://pbs.twimg.com/media/G9HdVUkbgAIuz1z.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2006530950776467522'),
    ('清水潔子', date '2027-01-06', '烏野高校', '["https://pbs.twimg.com/media/FIUk0q0acAUD0sf.jpg?name=orig", "https://pbs.twimg.com/media/FIUk2I-aUAITYjq.jpg?name=orig", "https://pbs.twimg.com/media/FIUk6W-aAAEFkcK.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1478924280721195008'),
    ('武田一鉄', date '2027-01-10', '烏野高校', '["https://pbs.twimg.com/media/G9HvxV1bgAAOfV6.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2009641323675210019'),
    ('手白球彦', date '2027-01-14', '音駒高校', null, null),
    ('姫川葵', date '2027-01-19', '椿原学園高校', null, null),
    ('小見春樹', date '2027-01-23', '梟谷学園高校', null, null),
    ('角名倫太郎', date '2027-01-25', '稲荷崎高校', null, null),
    ('花巻貴大', date '2027-01-27', '青葉城西高校', null, null),
    ('雲南恵介', date '2027-01-29', '狢坂高校', null, null),
    ('昼神幸郎', date '2027-02-03', '鴎台高校', null, null),
    ('笹谷武仁', date '2027-02-10', '伊達工業高校', null, null),
    ('山形隼人', date '2027-02-14', '白鳥沢学園高校', null, null),
    ('木下久志', date '2027-02-15', '烏野高校', '["https://pbs.twimg.com/media/HBIH13wakAYWDqG.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2022687810642440459'),
    ('大耳練', date '2027-02-17', '稲荷崎高校', null, null),
    ('池尻隼人', date '2027-02-19', '常波高校', null, null),
    ('山本猛虎', date '2027-02-22', '音駒高校', null, null),
    ('赤井沢剛', date '2027-02-27', null, null, null),
    ('松川一静', date '2027-03-01', '青葉城西高校', null, null),
    ('矢巾秀', date '2027-03-01', '青葉城西高校', null, null),
    ('田中龍之介', date '2027-03-03', '烏野高校', '["https://pbs.twimg.com/media/HB-cABCbIAAy6Vk.jpg?name=orig", "https://pbs.twimg.com/media/HCagM9qbQAACeJ7.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2028659122967642430'),
    ('月島明光', date '2027-03-08', '烏野高校', null, null),
    ('理石平介', date '2027-03-13', '稲荷崎高校', null, null),
    ('山本あかね', date '2027-03-13', null, '["https://pbs.twimg.com/media/HDMZMgIbQAgacRE.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2032373598497697821'),
    ('佐久早聖臣', date '2027-03-20', '井闥山学院高校', null, null),
    ('別所千源', date '2027-03-22', '鴎台高校', null, null),
    ('国見英', date '2027-03-25', '青葉城西高校', null, null),
    ('渡親治', date '2027-04-03', '青葉城西高校', null, null),
    ('百沢雄大', date '2027-04-03', '角川学園高校', null, null),
    ('尾白アラン', date '2027-04-04', '稲荷崎高校', null, null),
    ('烏養繋心', date '2027-04-05', '烏野高校', null, null),
    ('灰羽アリサ', date '2027-04-05', null, null, null),
    ('海信行', date '2027-04-08', '音駒高校', null, null),
    ('桐生八', date '2027-04-08', '狢坂高校', null, null),
    ('寺泊基希', date '2027-04-12', '椿原学園高校', null, null),
    ('赤木路成', date '2027-04-12', '稲荷崎高校', null, null),
    ('尾長渉', date '2027-04-14', '梟谷学園高校', null, null),
    ('川西太一', date '2027-04-15', '白鳥沢学園高校', null, null),
    ('花山一雅', date '2027-04-16', '和久谷南高校', null, null),
    ('星海光来', date '2027-04-16', '鴎台高校', null, null),
    ('照島遊児', date '2027-04-18', '条善寺高校', null, null),
    ('白布賢二郎', date '2027-05-04', '白鳥沢学園高校', null, null),
    ('田中冴子', date '2027-05-05', null, null, null),
    ('Nicollas・Romero', date '2027-05-17', 'シュヴァイデンアドラーズ', null, null),
    ('天童覚', date '2027-05-20', '白鳥沢学園高校', null, null),
    ('三咲華', date '2027-05-30', '条善寺高校', null, null),
    ('金田一勇太郎', date '2027-06-06', '青葉城西高校', null, null),
    ('諏訪愛吉', date '2027-06-08', '鴎台高校', null, null),
    ('岩泉一', date '2027-06-10', '青葉城西高校', '["https://pbs.twimg.com/media/GPrqqTYa8AA34lN.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1800009039054799090'),
    ('川渡瞬己', date '2027-06-11', '和久谷南高校', null, null),
    ('菅原孝支', date '2027-06-13', '烏野高校', '["https://pbs.twimg.com/media/HKlOUKwbwAAWCA9.jpg?name=orig", "https://pbs.twimg.com/media/HKlOWwsbsAA11BO.jpg?name=orig", "https://pbs.twimg.com/media/HKrqUzSboAA6W3X.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2065622685091090720'),
    ('日向翔陽', date '2027-06-21', '烏野高校', '["https://pbs.twimg.com/media/HK_NmB1bUAAc2kX.jpg?name=orig", "https://pbs.twimg.com/media/HK_NprWbAAAxOAs.jpg?name=orig", "https://pbs.twimg.com/media/HK_NrXXa8AA1snY.jpg?name=orig", "https://pbs.twimg.com/media/HK_NsfTbQAE2WMe.jpg?name=orig", "https://pbs.twimg.com/media/HLS7VXhaYAAzAba.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2068521789869986254'),
    ('白馬芽生', date '2027-06-27', '鴎台高校', null, null),
    ('大将優', date '2027-07-01', '戸美学園高校', null, null),
    ('北信介', date '2027-07-05', '稲荷崎高校', null, null),
    ('黄金川貫至', date '2027-07-09', '伊達工業高校', null, null),
    ('及川徹', date '2027-07-20', '青葉城西高校', '["https://pbs.twimg.com/media/HNUJwLIa8AALF33.jpg?name=orig", "https://pbs.twimg.com/media/HNUJ08uaEAARXjX.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2079031036760244420'),
    ('道宮結', date '2027-08-01', '烏野高校 女子バレー部', '["https://pbs.twimg.com/media/E7mZ1v3VcAEpO8h.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1421644348668751872'),
    ('猯望', date '2027-08-01', '狢坂高校', null, null),
    ('猿杙大和', date '2027-08-02', '梟谷学園高校', null, null),
    ('沼井和馬', date '2027-08-04', '戸美学園高校', null, null),
    ('夜久衛輔', date '2027-08-08', '音駒高校', null, null),
    ('青根高伸', date '2027-08-13', '伊達工業高校', null, null),
    ('牛島若利', date '2027-08-13', '白鳥沢学園高校', '["https://pbs.twimg.com/media/GxodlxPawAAW43i.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1955456774783287472'),
    ('成田一仁', date '2027-08-17', '烏野高校', '["https://pbs.twimg.com/media/HP5GihyagAA_cN3.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2089184843171278932'),
    ('中島猛', date '2027-08-20', '和久谷南高校', null, null),
    ('銀島結', date '2027-08-21', '稲荷崎高校', null, null),
    ('五色工', date '2027-08-22', '白鳥沢学園高校', '["https://pbs.twimg.com/media/Gy8b9cFb0AA63X8.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1958823961715716588'),
    ('十和田良樹', date '2027-08-24', '扇南高校', null, null),
    ('鷲尾辰生', date '2027-08-29', '梟谷学園高校', null, null),
    ('作並浩輔', date '2027-08-30', '伊達工業高校', null, null),
    ('野沢出', date '2027-09-01', '鴎台高校', null, null),
    ('谷地仁花', date '2027-09-04', '烏野高校', '["https://pbs.twimg.com/media/HRW-ZmiaEAEHNr5.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2095791481873469440'),
    ('茂庭要', date '2027-09-06', '伊達工業高校', null, null),
    ('潜尚保', date '2027-09-09', '戸美学園高校', null, null),
    ('木兎光太郎', date '2027-09-20', '梟谷学園高校', '["https://pbs.twimg.com/media/HSZl8hja4AACi2r.jpg?name=orig", "https://pbs.twimg.com/media/HSZl_qbaAAAxQR2.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2101499085417050299'),
    ('月島蛍', date '2027-09-27', '烏野高校', '["https://pbs.twimg.com/media/HTDCaY9bEAAZWxb.jpg?name=orig", "https://pbs.twimg.com/media/HTOBoEOawAA33Zl.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2104035044180255098'),
    ('福永招平', date '2027-09-29', '音駒高校', null, null),
    ('木葉秋紀', date '2027-09-30', '梟谷学園高校', null, null),
    ('宮侑', date '2027-10-05', '稲荷崎高校', '["https://pbs.twimg.com/media/GZB3T-nb0AAXwoZ.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1842386727316455934'),
    ('宮治', date '2027-10-05', '稲荷崎高校', '["https://pbs.twimg.com/media/GZB3T-nb0AAXwoZ.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1842386727316455934'),
    ('越後栄', date '2027-10-09', '椿原学園高校', null, null),
    ('西谷夕', date '2027-10-10', '烏野高校', '["https://pbs.twimg.com/media/HUUXlnoaAAAzeKV.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2109117940834750814'),
    ('孤爪研磨', date '2027-10-16', '音駒高校', '["https://pbs.twimg.com/media/HUfZ64-bEAAYWpb.jpg?name=orig", "https://pbs.twimg.com/media/HUfZ9QMa8AAEoa0.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2110921170174312881'),
    ('秋宮昇', date '2027-10-18', '扇南高校', null, null),
    ('千鹿谷栄吉', date '2027-10-19', '森然高校', null, null),
    ('天内叶歌', date '2027-10-24', '新山女子高校', null, null),
    ('大平獅音', date '2027-10-30', '白鳥沢学園高校', null, null),
    ('灰羽リエーフ', date '2027-10-30', '音駒高校', null, null),
    ('犬岡走', date '2027-11-01', '音駒高校', null, null),
    ('丸山一喜', date '2027-11-04', '椿原学園高校', null, null),
    ('鎌先靖志', date '2027-11-08', '伊達工業高校', null, null),
    ('山口忠', date '2027-11-10', '烏野高校', '["https://pbs.twimg.com/media/HWv25TobwAAuHH_.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2120060191299489830'),
    ('二口堅治', date '2027-11-10', '伊達工業高校', null, null),
    ('瀬見英太', date '2027-11-11', '白鳥沢学園高校', null, null),
    ('黒尾鉄朗', date '2027-11-17', '音駒高校', '["https://pbs.twimg.com/media/G5soYL3bkAAYNBP.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1990246010413789364'),
    ('上林鯨一郎', date '2027-11-29', '鴎台高校', null, null),
    ('赤葦京治', date '2026-12-05', '梟谷学園高校', '["https://pbs.twimg.com/media/G7TyvIPbkAAkxFl.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/1996768991369728510'),
    ('京谷賢太郎', date '2026-12-07', '青葉城西高校', null, null),
    ('臼利満', date '2026-12-12', '狢坂高校', null, null),
    ('女川太郎', date '2026-12-14', '伊達工業高校', null, null),
    ('小原豊', date '2026-12-15', '伊達工業高校', null, null),
    ('芝山優生', date '2026-12-16', '音駒高校', null, null),
    ('山架美華', date '2026-12-19', null, null, null),
    ('影山飛雄', date '2026-12-22', '烏野高校', '["https://pbs.twimg.com/media/G8hFrhJakAADarT.jpg?name=orig", "https://pbs.twimg.com/media/G8hFt-rakAMHM-A.jpg?name=orig", "https://pbs.twimg.com/media/G8hFv0kbUAAVqfW.jpg?name=orig", "https://pbs.twimg.com/media/G8hFx6tbkAAypBf.jpg?name=orig", "https://pbs.twimg.com/media/G8s4Q3saoAAgz2-.jpg?name=orig"]', 'https://x.com/JUMP_j_BOOKS/status/2002929584325747041'),
    ('縁下力', date '2026-12-26', '烏野高校', '["https://pbs.twimg.com/media/G9Ar7J4aoAAvpyO.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2004205492030087493'),
    ('澤村大地', date '2026-12-31', '烏野高校', '["https://pbs.twimg.com/media/G9ZqMdZb0AAzGNv.jpg?name=orig"]', 'https://x.com/819_hinagarasu/status/2006017438584905855')
) as v(name, d, memo, img, src)
join works w on w.name = 'ハイキュー!!'
where not exists (
  select 1 from events e
  where e.work_id = w.id and e.event_date = v.d and e.category like '%誕生日%'
    and replace(e.title, ' ', '') like '%' || v.name || '%'
);

-- 確かめ: 106件（投稿済みの京谷を含む）・画像つき28件（京谷の1件を含む）になるはず
select count(*) as total, count(image_url) as with_image
from events e join works w on w.id = e.work_id
where w.name = 'ハイキュー!!' and e.category = '誕生日' and e.event_date > date '2026-12-03';
