import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';

/** おまかせのアイコン。受け皿に ♡ が落ちてくる（2026-12-27 柴野「おまかせのアイコンは受け皿」）。lucide と同じ渡し方で使える */
const TrayIcon = forwardRef<SVGSVGElement, LucideProps>(({ size = 24, strokeWidth = 2, absoluteStrokeWidth: _abs, ...rest }, ref) => (
  <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
    <path transform="translate(3 -5.6) scale(.75)" fill="currentColor" stroke="none"
      d="M12 16.3c-3.2-2.2-4.4-3.8-4.4-5.4a2.3 2.3 0 0 1 4.4-.95 2.3 2.3 0 0 1 4.4.95c0 1.6-1.2 3.2-4.4 5.4z" />
    <path d="M3.5 12.8h4.7l1.3 2.6h5l1.3-2.6h4.7v5a2.9 2.9 0 0 1-2.9 2.9H6.4a2.9 2.9 0 0 1-2.9-2.9z" />
  </svg>
));
TrayIcon.displayName = 'TrayIcon';
export default TrayIcon;
