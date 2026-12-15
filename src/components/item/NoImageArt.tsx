import type { LucideIcon } from 'lucide-react';
import {
  Ticket, Dices, Trophy, Candy, PawPrint, Sparkles, CircleDot, KeyRound, Box, Sticker, Shirt, PenTool,
  CreditCard, Disc3, Palette, Smartphone, Gift, Package, BookOpen, PartyPopper, Film, UtensilsCrossed, Megaphone,
} from 'lucide-react';
import { parseCategories } from '../../lib/constants';

// 画像の無い予定の絵（2026-12-09 柴野）。提携先の画像だけを出すようにしたので（lib/image の isLicensedImage）、
// 画像の無い予定が増えた。灰色の「画像なし」ではなく、作品の色と種類のアイコンで見せる。FanHive 自前の絵なので権利の心配がない。
// タイトルは絵の外（カードの下・詳細の見出し）に出ているので、ここには入れない。
// data-noimage-art: ♡ を押したとき、この絵を写してカレンダーへ飛ばす（lib/likeFly.ts）

const ICONS: Record<string, LucideIcon> = {
  くじ: Ticket, ガチャ: Dices, プライズ: Trophy, 食玩: Candy, ぬい: PawPrint, アクスタ: Sparkles, 缶バッジ: CircleDot,
  キーホルダー: KeyRound, フィギュア: Box, ステッカー: Sticker, アパレル: Shirt, 文房具: PenTool, カード: CreditCard,
  円盤: Disc3, コスメ: Palette, ガジェット: Smartphone, 雑貨: Gift, グッズ: Package,
  書籍: BookOpen, イベント: PartyPopper, 'アニメ・映画': Film, グルメ: UtensilsCrossed, キャンペーン: Megaphone,
};

/** 予定の種類（細かいほうを優先）。表示する名前とアイコン */
export function noImageKind(category?: string | null): { label: string; Icon: LucideIcon } {
  const cats = parseCategories(category);
  const pick = cats.find((c) => c !== 'グッズ' && ICONS[c]) ?? cats.find((c) => ICONS[c]);
  return pick ? { label: pick, Icon: ICONS[pick] } : { label: 'グッズ', Icon: Package };
}

const FALLBACK = '#8E8E93';

export default function NoImageArt({ category, color, size = 'md', note, className = '' }: {
  category?: string | null;
  /** 作品の色（カレンダーと同じ）。無ければ灰色 */
  color?: string | null;
  /** sm: 1行の一覧の小さい絵 / md: タイル / lg: 詳細の上 */
  size?: 'sm' | 'md' | 'lg';
  /** lg のときに下に添える一文 */
  note?: string;
  className?: string;
}) {
  const c = color || FALLBACK;
  const { label, Icon } = noImageKind(category);
  const bg = `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 72%, #000))`;
  // ハニカムの点（ロゴのハチの巣）。うっすら
  const dots = 'radial-gradient(circle at 10px 10px, rgba(255,255,255,0.22) 1.5px, transparent 2.5px)';

  if (size === 'sm') {
    return (
      <div data-noimage-art className={`w-full h-full flex items-center justify-center ${className}`} style={{ background: bg }}>
        {/* 箱の大きさに合わせる（カレンダーの行の小さな絵から、64px の絵まで） */}
        <Icon color="#fff" strokeWidth={1.8} style={{ width: '46%', height: '46%' }} />
      </div>
    );
  }
  if (size === 'md') {
    // タイル。種類の名前はカードの下に出ているので入れない。右下の日付の札と重ならないよう、アイコンは真ん中より上に
    return (
      <div data-noimage-art className={`relative w-full h-full overflow-hidden ${className}`} style={{ background: bg }}>
        <div className="absolute inset-0" style={{ backgroundImage: dots, backgroundSize: '20px 20px' }} />
        <Icon className="absolute" color="#fff" strokeWidth={1.4}
          style={{ opacity: 0.3, width: '46%', height: '46%', left: '27%', top: '20%' }} />
      </div>
    );
  }
  // lg: 詳細の上
  return (
    <div data-noimage-art className={`relative w-full h-full overflow-hidden ${className}`} style={{ background: bg }}>
      <div className="absolute inset-0" style={{ backgroundImage: dots, backgroundSize: '20px 20px' }} />
      <Icon className="absolute" color="#fff" strokeWidth={1.4}
        style={{ opacity: 0.22, width: '58%', height: '58%', right: '-6%', bottom: '-10%' }} />
      <div className="absolute left-5 bottom-5 right-5 flex flex-col gap-1.5">
        <span className="self-start inline-flex items-center gap-1 rounded-full font-bold text-white text-[13px] px-2.5 py-1"
          style={{ backgroundColor: 'rgba(255,255,255,0.22)' }}>
          <Icon size={14} strokeWidth={2.2} />{label}
        </span>
        {note && <span className="text-[12px] font-medium text-white/90">{note}</span>}
      </div>
    </div>
  );
}
