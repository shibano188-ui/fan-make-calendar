"""推しカード・日めくりの書体の「土台」を作り直す（英数字・かな・画面の決まり文句の漢字だけの小さい woff2）。
ふだんは使わない。決まり文句の漢字を増やす時だけ: python3 scripts/card-fonts.py <書体を置いた場所>
要る物: pip install fonttools brotli ／ 書体は https://github.com/google/fonts の ofl/ から
  mplus1/MPLUS1[wght].ttf → MPLUS1.ttf、delagothicone → Dela.ttf、gravitasone → Gravitas.ttf、kaiseitokumin/KaiseiTokumin-ExtraBold.ttf → Kaisei.ttf
ここに無い字（ほかの漢字）は、使う時に Google Fonts から取る（src/lib/card/fonts.ts）"""
import os, sys
from fontTools import subset

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../src/lib/card/fonts')
ASCII = ''.join(map(chr, range(0x20, 0x7f)))
KANA = ''.join(map(chr, range(0x3041, 0x3097))) + ''.join(map(chr, range(0x30a1, 0x30fd)))
MARK = '、。・「」『』【】（）〈〉《》〜～…―–—‘’“”々〆×※★☆♪♡♥○●◎◇◆□■△▲▽▼！？：＆＋−％／＃〓'
KANJI = '国推活今月日円件点年目第話声笑顔横弾発売開催開始終了締切予約受付放送配信上映公開来場当誕生火水木金土人気大好会作品新限定版巻枚入組種本'
ALL = ASCII + KANA + MARK + KANJI
NUM = ASCII + '〜～'

for name, chars in (('MPLUS1', ALL), ('Dela', ALL), ('Kaisei', ALL), ('Gravitas', NUM)):
    o = subset.Options()
    o.flavor = 'woff2'; o.layout_features = []; o.hinting = False; o.desubroutinize = True
    o.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'vhea', 'vmtx', 'VORG', 'BASE', 'STAT', 'DSIG', 'meta']
    f = subset.load_font(os.path.join(SRC, name + '.ttf'), o)
    s = subset.Subsetter(o); s.populate(text=chars); s.subset(f)
    if name == 'Gravitas':  # 減らした版に「Gravitas」を名乗らせない決まり（OFL の Reserved Font Name）
        for n in f['name'].names:
            if n.nameID in (1, 3, 4, 6, 16): n.string = 'CardNum'
    p = os.path.join(OUT, f'card-{name.lower()}.woff2'); subset.save_font(f, p, o)
    print(name, os.path.getsize(p))
