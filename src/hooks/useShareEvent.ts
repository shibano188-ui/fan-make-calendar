import { useActionSheet } from '../components/ui/ActionSheet';
import type { CalendarEvent } from '../types';
import { canShareToApps, shareToApps, shareToX } from '../lib/share';

/** 共有のボタン。X か LINE・ほかのアプリかを選んでもらう。OS の共有シートが出せないときは、そのまま X へ。
 *  onHimekuri を渡すと「日めくりカレンダー」も選べる（予定の詳細だけ・2026-12-28） */
export function useShareEvent() {
  const actionSheet = useActionSheet();
  return async (e: CalendarEvent, workName?: string | null, onHimekuri?: () => void) => {
    const apps = await canShareToApps();
    if (!apps && !onHimekuri) { shareToX(e, workName); return; }
    const picked = await actionSheet({ title: '共有', options: [
      ...(onHimekuri ? [{ id: 'himekuri', label: '日めくりカレンダー', hint: 'item-himekuri' }] : []),
      { id: 'x', label: 'X で共有' }, ...(apps ? [{ id: 'apps', label: 'LINE・ほかのアプリ' }] : []),
    ] });
    if (picked === 'himekuri') onHimekuri?.();
    else if (picked === 'x') shareToX(e, workName);
    else if (picked === 'apps') await shareToApps(e, workName);
  };
}
