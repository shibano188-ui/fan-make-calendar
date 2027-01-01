import { matchesRule } from './autoAddMatch';
import type { SavedRule } from './autoAdd';
import type { CalendarEvent } from '../types';

// 下のバーの受け皿に ♡ を乗せるか（2027-01-02）。前におまかせを開いた後に、新しい候補（会員は自動で入った予定）が出ていれば乗せる。
// 通信は足さない。条件の控え（lib/autoAdd の peekAutoAddRules）と、起動で読んでいる予定の一覧だけで決める

/** 条件の控えか「見た所」が変わった合図 */
export const OMA_EVENT = 'fan-oma';

const SEEN_KEY = 'fan_oma_seen_v1';

/** 「見た所」。おまかせの画面に出た中で、一番新しい投稿の時刻。まだ開いていなければ空（全部が新しい） */
function seenAt(userId: string): string {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as { uid?: string; at?: string } | null;
    return v?.uid === userId && typeof v.at === 'string' ? v.at : '';
  } catch { return ''; }
}

/** おまかせの画面が出そろったときに、ここまで見たと覚える。一覧は30分前の物のことがあるので、今の時刻ではなく、出ていた予定の時刻で持つ。
 *  cutoff（無料の人の9時の締め）より後の物は、まだ見ていない */
export function markOmaSeen(userId: string, events: CalendarEvent[], cutoff: string | null): void {
  const before = seenAt(userId);
  let at = before;
  for (const { createdAt } of events) if (createdAt && createdAt > at && !(cutoff && createdAt > cutoff)) at = createdAt;
  if (at === before) return;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ uid: userId, at })); } catch { /* 覚えられなければ ♡ が残るだけ */ }
  window.dispatchEvent(new Event(OMA_EVENT));
}

/** 前に開いた後に投稿された予定だけにする（これだけでほとんどの予定が落ちるので、条件に照らす前に通す） */
export function sinceOmaSeen(userId: string, events: CalendarEvent[], cutoff: string | null): CalendarEvent[] {
  const at = seenAt(userId);
  return events.filter((e) => !!e.createdAt && e.createdAt > at && !(cutoff && e.createdAt > cutoff));
}

/** 効いている条件に合う、まだ決めていない予定があるか。会員の「自動で入れる」で入った予定は、♡ が付いていても数える */
export function hasFreshOma({ events, rules, premium, isLiked, passed, today }: {
  /** おまかせの対象になる、前に開いた後の予定 */
  events: CalendarEvent[];
  rules: SavedRule[];
  premium: boolean;
  isLiked: (id: string) => boolean;
  passed: Set<string>;
  today: string;
}): boolean {
  return events.some((e) => !passed.has(e.id) && rules.some((r) => matchesRule(r.rule, e, today) && ((premium && r.mode === 'add') || !isLiked(e.id))));
}
