import type { LucideIcon } from 'lucide-react';
import {
  Ticket, Dices, Trophy, Candy, PawPrint, Sparkles, CircleDot, KeyRound, Box, Sticker, Shirt, PenTool,
  CreditCard, Disc3, Palette, Smartphone, Gift, Package, BookOpen, PartyPopper, Film, UtensilsCrossed, Megaphone,
} from 'lucide-react';
import { parseCategories } from '../../lib/constants';
import type { CalendarEvent } from '../../types';
import TicketArt from './TicketArt';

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

export default function NoImageArt({ category, color, size = 'md', event, action, count, className = '' }: {
  category?: string | null;
  /** 作品の色（カレンダーと同じ）。無ければ灰色 */
  color?: string | null;
  /** sm: 1行の一覧の小さい絵 / md: タイル / lg: 詳細の上 */
  size?: 'sm' | 'md' | 'lg';
  /** 渡すと、md・lg は日付の入った「券」にする（TicketArt）。sm は字が読めないのでアイコンのまま */
  event?: CalendarEvent;
  /** 絵の下の方にボタンを重ねるとき */
  action?: boolean;
  /** lg の券の中に出す残り日数（詳細） */
  count?: { label: string; value: string } | null;
  className?: string;
}) {
  const c = color || FALLBACK;
  const { label, Icon } = noImageKind(category);
  // 2026-12-16 大型アップデート: 濃い色のグラデーション・点の模様・透かしのアイコンをやめ、
  // 作品の色を薄く敷いた面に、同じ色の濃いアイコンを1つだけ置く（濃い色の面が並ぶと、一覧が重く見えていた）
  const bg = `color-mix(in srgb, ${c} 20%, var(--bg-primary))`;
  const ink = `color-mix(in srgb, ${c} 78%, var(--label-primary))`;

  if (event && size !== 'sm') return <TicketArt event={event} size={size} Icon={Icon} label={label} bg={bg} ink={ink} action={action} count={count} className={className} />;

  if (size === 'sm' || size === 'md') {
    return (
      <div data-noimage-art className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className}`} style={{ background: bg }}>
        {/* 箱の大きさに合わせる（カレンダーの行の小さな絵から、一覧のタイルまで） */}
        <Icon color={ink} strokeWidth={size === 'sm' ? 2 : 1.7} style={{ width: size === 'sm' ? '50%' : '42%', height: size === 'sm' ? '50%' : '42%' }} />
      </div>
    );
  }
  // lg: 詳細の上
  return (
    <div data-noimage-art className={`relative w-full h-full flex flex-col items-center justify-center gap-3 overflow-hidden ${className}`} style={{ background: bg, color: ink }}>
      <Icon strokeWidth={1.5} style={{ width: 84, height: 84 }} />
      <span className="text-[15px] font-bold leading-none">{label}</span>
    </div>
  );
}
