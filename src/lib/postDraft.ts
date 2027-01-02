// 投稿の書きかけと、共有から来た内容の印（pages/PostNew.tsx）。＋ のシート（components/PostChooser.tsx）からも見る

export const DRAFT_KEY = 'fanhive_post_draft';
// 解析済みの共有内容。別の予定を確認しに行って戻ると画面が作り直され、同じ共有をまた解析していた
// （入力し直した内容も上書きされる）。下書きと同じく sessionStorage に持つ。
export const SHARE_HANDLED_KEY = 'fanhive_post_share_handled';
// 解析が終わりまで進んだ共有内容。始めた印（上）だけだと、解析の途中で画面が読み込み直されたとき
// （新しい版への切り替え lib/appUpdate.ts）に「もう済んだ」扱いになり、何も始まらなかった（2026-12-17 柴野）
export const SHARE_DONE_KEY = 'fanhive_post_share_done';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readDraft(): Record<string, any> | null {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
}

/** 続きから書ける物があるか（開いただけの空の下書きは数えない） */
export function hasDraft(): boolean {
  const d = readDraft();
  return !!(d?.title?.trim() || d?.parsedList?.length || d?.pendingParsed?.length);
}

/** 共有の印を消す。消さないと、同じポストの2回目が読み取られない */
export function forgetShare(): void {
  try { sessionStorage.removeItem(SHARE_HANDLED_KEY); sessionStorage.removeItem(SHARE_DONE_KEY); } catch { /* ignore */ }
}
