import { statusLabel, type ItemStatus, type ItemType } from '../../design/tokens';

interface Props {
  status: ItemStatus;
  type?: ItemType;
  size?: 'sm' | 'md';
}

/** アイテムの状態。2026-12-16 大型アップデートで5色の塗り分けをやめた（画像の上で色が競い合っていた）。
 *  今すぐ動ける「受付中」だけ墨色、ほかは白い札 */
export default function StatusBadge({ status, type = 'event', size = 'sm' }: Props) {
  const now = status === 'preorder';
  return (
    <span
      data-skin-part="status"
      data-status={status}
      className="inline-flex items-center font-bold rounded-[6px] leading-none"
      style={{
        color: now ? '#fff' : '#17161a',
        backgroundColor: now ? '#17161a' : 'rgba(255,255,255,0.94)',
        padding: size === 'md' ? '5px 8px' : '4px 6px',
        fontSize: size === 'md' ? 13 : 11,
      }}
    >
      {statusLabel(status, type)}
    </span>
  );
}
