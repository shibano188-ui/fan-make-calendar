import type { SupabaseClient } from '@supabase/supabase-js';
import { loadEventPatches } from './_edits.js';

// 受付開始・予約締切の日付で予定を読む共通部品。
// 即時の通知（notify-preorder-starts）と、毎朝9時のまとめの「今日・明日が予約締切」（notify-new-events）で使う。

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

/** column の日付が days のどれかに当たる予定を、共同編集の直し（パッチ）を当てた実効値で返す。
 *  受付開始と予約締切で同じ読み方をする。 */
export async function loadRowsByDate(
  db: Db, column: 'preorder_start_date' | 'preorder_end_date', days: string[],
): Promise<Record<string, unknown>[]> {
  const cols = 'id, title, work_id, offers, preorder_start_date, preorder_start_time, preorder_end_date, preorder_end_time, works(name)';
  const { data: baseRows, error } = await db
    .from('events').select(cols).eq('pool', 0).in(column, days);
  if (error) throw new Error(error.message);

  // 共同編集で日付が直された予定も拾う（直した日で通知が飛ぶようにする）。
  // 逆に、元の日付が今日でもパッチで先に動いたものは、呼び出し側の実効値の判定で外れる。
  // 前は event_edits を5分おきに全部読んでいて、Supabase の転送量の大半になっていた（2026-11-22）。
  // 今は「その日付に直したパッチがある予定」と「元の日付が当たった予定」のパッチだけ読む
  const key = column === 'preorder_start_date' ? 'preorderStart' : 'preorderEnd';
  const { data: moved } = await db.from('event_edits').select('event_id').in(`patch->>${key}`, days);
  const known = new Set((baseRows ?? []).map((r) => r.id as string));
  const movedIds = [...new Set((moved ?? []).map((r) => r.event_id as string))];
  const patches = await loadEventPatches(db, [...new Set([...known, ...movedIds])]);
  const patchedIds = movedIds.filter((id) => days.includes(patches.get(id)?.[column] as string));
  const missing = patchedIds.filter((id) => !known.has(id));
  const extra = missing.length
    ? (await db.from('events').select(cols).eq('pool', 0).in('id', missing)).data ?? []
    : [];
  return [...(baseRows ?? []), ...extra].map((r) => {
    const p = patches.get(r.id as string);
    return (p ? { ...r, ...p } : r) as Record<string, unknown>;
  });
}

/** 店の表記で、予約がもう終わっているか（_enrich.ts の締切の書き直しと同じ言葉）。 */
const ENDED_LABEL = /予約受付終了|受付終了|販売終了/;

/** 締切の前に早期終了しているか。購入リンクに終了の表記がある、または在庫の分かるリンクが全部「在庫なし」。
 *  リンクが無い・在庫が分からないだけなら終わっていない扱い（受注生産は店のリンクが無いことが多い）。 */
export function endedEarly(offers: unknown): boolean {
  const list = Array.isArray(offers) ? (offers as { inStock?: boolean; stockLabel?: string }[]) : [];
  if (list.some((o) => o.stockLabel && ENDED_LABEL.test(o.stockLabel))) return true;
  const known = list.filter((o) => typeof o.inStock === 'boolean');
  return known.length > 0 && known.every((o) => o.inStock === false);
}

/** 毎朝のまとめに入れる締切1件 */
export type DeadlineItem = { id: string; workId: string; workName: string; title: string; day: 'today' | 'tomorrow' };

/** 今日・明日が予約締切の予定（日付は日本時間の 'YYYY-MM-DD'、nowHm は今の 'HH:MM'）。
 *  早期終了したものと、今日の締切の時刻をもう過ぎたものは外す */
export async function loadDeadlines(db: Db, today: string, tomorrow: string, nowHm: string): Promise<DeadlineItem[]> {
  const rows = await loadRowsByDate(db, 'preorder_end_date', [today, tomorrow]);
  return rows.flatMap((r): DeadlineItem[] => {
    const date = r.preorder_end_date as string | null;
    if (!r.work_id || (date !== today && date !== tomorrow)) return []; // パッチで日付が動いたものはここで外れる
    const time = (r.preorder_end_time as string | null)?.slice(0, 5) ?? null;
    if (date === today && time && time <= nowHm) return [];
    if (endedEarly(r.offers)) return [];
    return [{
      id: r.id as string, workId: r.work_id as string, title: (r.title as string) ?? '',
      workName: ((r.works as { name?: string } | null)?.name) ?? '',
      day: date === today ? 'today' : 'tomorrow',
    }];
  });
}

/** まとめの1通の文面。新着・再入荷・締切の数から作る。押した先も返す。
 *  締切があるときは「今週のまとめ」（締切の近い順に並ぶカード・Home.tsx の ?story=week）へ、締切1件だけならその予定へ。
 *  newItem（新着の予定）を渡すと、新着1件だけの通も題名を出してその予定へ。行き先は締切1件と同じ形＝前からの iOS でも開く */
export function digestMessage(agg: { count: number; restocks: number; works: Map<string, string>; deadlines: DeadlineItem[]; newItem?: { id: string; title: string } | null }): { title: string; body: string; path: string } {
  const { count, restocks, deadlines } = agg;
  const days = new Set(deadlines.map((d) => d.day));
  const when = days.size === 2 ? '今日・明日' : days.has('today') ? '今日' : '明日';
  // 作品の名前は、締切のあるものから並べる
  const works = new Map<string, string>();
  for (const d of deadlines) works.set(d.workId, d.workName);
  for (const [id, name] of agg.works) works.set(id, name);
  const named = [...works.entries()].filter(([, n]) => !!n);
  const one = named.length === 1;
  const tag = one ? `【${named[0][1]}】` : '';

  if (deadlines.length === 1 && !count && !restocks) {
    return { title: `${tag}${when}が予約締切`, body: `「${deadlines[0].title}」`, path: `/item/${deadlines[0].id}` };
  }
  // 「明日が予約締切 2件・新しい予定が3件・再入荷が1件」。あるものだけ
  const what = [
    deadlines.length ? `${when}が予約締切 ${deadlines.length}件` : '',
    count ? `新しい予定が${count}件` : '',
    restocks ? `再入荷が${restocks}件` : '',
  ].filter(Boolean).join('・');
  if (deadlines.length) {
    return {
      title: `${tag}${what}`,
      body: one ? deadlines.slice(0, 2).map((d) => `「${d.title}」`).join('') : named.slice(0, 3).map(([, n]) => n).join(' / '),
      path: '/?story=week',
    };
  }
  const title = one ? `${tag}${what}` : `フォロー中の作品に${what}`;
  if (agg.newItem && count === 1 && !restocks) {
    const name = agg.newItem.title.trim();
    return { title, body: name ? `「${name}」` : '追加された予定を見る', path: `/item/${agg.newItem.id}` };
  }
  return {
    title,
    body: one ? (count ? '追加された予定を見る' : '再入荷した予定を見る') : named.slice(0, 3).map(([, n]) => n).join(' / '),
    path: one ? `/?story=${named[0][0]}` : '/',
  };
}
