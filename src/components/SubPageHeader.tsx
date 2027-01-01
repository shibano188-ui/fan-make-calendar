import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { haptic } from '../lib/haptics';

/** マイページから開く先の見出し（左に ← と題名）。通知・フォロー中・お知らせ・値下げと同じ形。
 *  2026-12-05 柴野「直感的に」: 前はページごとに ← ‹ 黄色い‹ がばらばらだったのでそろえた */
export default function SubPageHeader({ title, subtitle, right, onBack }: { title: string; subtitle?: string; right?: ReactNode; onBack?: () => void }) {
  const navigate = useNavigate();
  // 直接開いた人・通知から来た人は履歴が無いので、マイページへ出す（押しても動かなかった）
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/mypage', { replace: true });
  };
  return (
    <div className="sticky top-0 z-20 flex items-center gap-1 px-2 py-2 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
      {/* onBack: 戻る前に確かめたいページ（テーマを作る）だけ渡す。無ければ1つ前へ */}
      <button onClick={() => { haptic.select(); if (onBack) onBack(); else goBack(); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
      <div className="flex-1 min-w-0">
        <div className="text-[17px] font-bold truncate">{title}</div>
        {subtitle && <div className="text-[11px] text-label-secondary truncate">{subtitle}</div>}
      </div>
      {right}
    </div>
  );
}
