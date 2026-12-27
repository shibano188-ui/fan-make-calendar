// 予定のスタンプ。2026-12-27 に画面から全部外した（柴野）。ここを読むのは、今は出していない古い画面だけ。
// 表（event_stamps・reactions）は残す。古い iOS アプリからは今も押される。誕生日のスタンプは別（lib/birthday.ts）
export const REACTIONS = [
  { type: 'want',    label: '欲しい',   image: '/reactions/want.png' },
  { type: 'want_go', label: '行きたい', image: '/reactions/want_go.png' },
  { type: 'bought',  label: '買った',   image: '/reactions/bought.png' },
  { type: 'went',    label: '行った',   image: '/reactions/went.png' },
] as const;
export type ReactionType = typeof REACTIONS[number]['type'];

/** さらに前に押せたスタンプ（表には残っている） */
export const LEGACY_REACTIONS = [
  { type: 'excited',    label: '楽しみ',     image: '/reactions/excited.png' },
  { type: 'congrats',   label: 'おめでとう', image: '/reactions/congrats.png' },
  { type: 'thanks',     label: 'ありがとう', image: '/reactions/thanks.png' },
  { type: 'didnt_know', label: '知らなかった', image: '/reactions/didnt_know.png' },
] as const;

/** 種類から絵と名前を引く（前の種類も含む）。知らない種類は null */
export function stampInfo(type: string): { type: string; label: string; image: string } | null {
  return [...REACTIONS, ...LEGACY_REACTIONS].find((r) => r.type === type) ?? null;
}

// 自分のリアクションは localStorage に保持（カードごとの取得クエリを避ける／main と同じキー）
const MY_REACTIONS_KEY = 'fan_reactions';

function loadMyReactions(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(MY_REACTIONS_KEY) ?? '{}'); } catch { return {}; }
}

export function getMyReaction(eventId: string): ReactionType | null {
  return (loadMyReactions()[eventId] as ReactionType) ?? null;
}

export function saveMyReaction(eventId: string, type: ReactionType | null): void {
  const all = loadMyReactions();
  if (type === null) delete all[eventId]; else all[eventId] = type;
  try { localStorage.setItem(MY_REACTIONS_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}
