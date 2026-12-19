import { parseCategories } from '../../lib/constants';
import type { CalendarEvent } from '../../types';
import TicketArt from './TicketArt';
import GoodsShape from './GoodsShape';
import { GOODS_SHAPES } from './goodsShapes';

// 画像の無い予定の絵（2026-12-09 柴野）。提携先の画像だけを出すようにしたので（lib/image の isLicensedImage）、
// 画像の無い予定が増えた。灰色の「画像なし」ではなく、作品の色とグッズの形で見せる。FanHive 自前の絵なので権利の心配がない。
// 2026-12-19 メンバーの意見で、種類のアイコン（lucide）をグッズの形のシルエット（goodsShapes.ts）に替えた。
// タイトルは絵の外（カードの下・詳細の見出し）に出ているので、ここには入れない。
// data-noimage-art: ♡ を押したとき、この絵を写してカレンダーへ飛ばす（lib/likeFly.ts）

/** 予定の種類（細かいほうを優先）。表示する名前と、シルエットの形 */
export function noImageKind(category?: string | null, title?: string | null): { label: string; kind: string } {
  const cats = parseCategories(category);
  // 「グッズ」「イベント」は広い言葉なので後回し（コラボカフェが「イベント,グルメ」でペンライトになっていた）
  const pick = cats.find((c) => c !== 'グッズ' && c !== 'イベント' && GOODS_SHAPES[c]) ?? cats.find((c) => GOODS_SHAPES[c]);
  if (!pick) return { label: 'グッズ', kind: 'グッズ' };
  // 雑貨のマグは、題名がマグ・カップのときだけ（タペストリーや色紙までマグに見えていた）
  if (pick === '雑貨' && !/マグ|カップ|タンブラー/.test(title ?? '')) return { label: pick, kind: 'グッズ' };
  return { label: pick, kind: pick };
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
  const { label, kind } = noImageKind(category, event?.title);
  // 2026-12-16 大型アップデート: 濃い色のグラデーション・点の模様・透かしのアイコンをやめ、
  // 作品の色を薄く敷いた面に、同じ色の濃いシルエットを1つだけ置く（濃い色の面が並ぶと、一覧が重く見えていた）
  const bg = `color-mix(in srgb, ${c} 20%, var(--bg-primary))`;
  const ink = `color-mix(in srgb, ${c} 78%, var(--label-primary))`;

  if (event && size !== 'sm') return <TicketArt event={event} size={size} kind={kind} label={label} bg={bg} ink={ink} action={action} count={count} className={className} />;

  if (size === 'sm' || size === 'md') {
    return (
      <div data-noimage-art className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className}`} style={{ background: bg }}>
        {/* 箱の大きさに合わせる（カレンダーの行の小さな絵から、一覧のタイルまで） */}
        <GoodsShape kind={kind} color={ink} style={{ width: size === 'sm' ? '62%' : '50%', height: size === 'sm' ? '62%' : '50%' }} />
      </div>
    );
  }
  // lg: 詳細の上
  return (
    <div data-noimage-art className={`relative w-full h-full flex flex-col items-center justify-center gap-3 overflow-hidden ${className}`} style={{ background: bg, color: ink }}>
      <GoodsShape kind={kind} style={{ width: 96, height: 96 }} />
      <span className="text-[15px] font-bold leading-none">{label}</span>
    </div>
  );
}
