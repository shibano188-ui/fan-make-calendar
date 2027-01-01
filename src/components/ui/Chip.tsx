import type { ReactNode } from 'react';

interface Props {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
}

/** しぼり込み用チップ（Airbnb式の横バー/フィルタシートで使う）。 */
export default function Chip({ active = false, onClick, children }: Props) {
  return (
    <button
      onClick={onClick}
      data-skin-part="chip"
      data-active={active ? '' : undefined}
      className="pressable tap-h44 inline-flex items-center gap-1 whitespace-nowrap rounded-full text-[13px] font-bold leading-none px-3.5 h-[34px]"
      style={
        active
          // 選んだ札は墨色。黄色は「押すと進むボタン」と「今日」だけに使う（2026-12-16 大型アップデート）
          ? { backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }
          : { boxShadow: 'inset 0 0 0 1px var(--border-default)', color: 'var(--label-primary)' }
      }
    >
      {children}
    </button>
  );
}
