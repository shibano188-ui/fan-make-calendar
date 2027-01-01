import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';
import { prefersReducedMotion } from '../../lib/fluid';

type Props = LucideProps & {
  /** 受け皿に ♡ が乗っているか。変わると、♡ が上から落ちる・消える（下のバー）。省けば乗っている絵 */
  heart?: boolean;
  /** ♡ だけの色。省けば皿と同じ */
  heartColor?: string;
};

/** おまかせのアイコン。受け皿に ♡ が落ちてくる（2026-12-27 柴野「おまかせのアイコンは受け皿」）。lucide と同じ渡し方で使える */
const TrayIcon = forwardRef<SVGSVGElement, Props>(({ size = 24, strokeWidth = 2, absoluteStrokeWidth: _abs, heart = true, heartColor, ...rest }, ref) => {
  // 消えるのは、タブを押した動き（0.32秒）が終わってから
  const move = prefersReducedMotion() ? 'none' : heart ? 'transform .32s cubic-bezier(.3,0,.3,1), opacity .2s ease-out' : 'opacity .18s ease-out .32s, transform 0s .5s';
  return (
    <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <g data-tray-heart={heart ? 'on' : 'off'} style={{ color: heartColor, opacity: heart ? 1 : 0, transform: heart ? 'none' : 'translateY(-5px)', transition: move }}>
        <path transform="translate(3 -5.6) scale(.75)" fill="currentColor" stroke="none"
          d="M12 16.3c-3.2-2.2-4.4-3.8-4.4-5.4a2.3 2.3 0 0 1 4.4-.95 2.3 2.3 0 0 1 4.4.95c0 1.6-1.2 3.2-4.4 5.4z" />
      </g>
      {/* ♡ が無い間は、ほかのアイコンと高さの中心をそろえる。♡ が乗ると沈む */}
      <g style={{ transform: heart ? 'none' : 'translateY(-2.4px)', transition: move === 'none' ? 'none' : heart ? 'transform .32s cubic-bezier(.3,0,.3,1)' : 'transform .18s ease-out .5s' }}>
        <path d="M3.5 12.8h4.7l1.3 2.6h5l1.3-2.6h4.7v5a2.9 2.9 0 0 1-2.9 2.9H6.4a2.9 2.9 0 0 1-2.9-2.9z" />
      </g>
    </svg>
  );
});
TrayIcon.displayName = 'TrayIcon';
export default TrayIcon;
