import { useId, type CSSProperties } from 'react';
import { GOODS_SHAPES } from './goodsShapes';

/** グッズの形のシルエット（goodsShapes.ts）。色は color か、無ければ親の文字色 */
export default function GoodsShape({ kind, color, style, className }: { kind: string; color?: string; style?: CSSProperties; className?: string }) {
  // url(#…) に入れるので、記号を外した ID にする
  const id = `gs${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={className} style={{ color, flexShrink: 0, ...style }}>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"
        dangerouslySetInnerHTML={{ __html: GOODS_SHAPES[kind] ?? GOODS_SHAPES['グッズ'] }} />
      <rect width="64" height="64" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}
