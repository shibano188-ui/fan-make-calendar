import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { eventFromRow } from '../../lib/api';
import { isBirthdayEvent } from '../../lib/birthday';
import { todayStr } from '../../design/tokens';
import ItemCard from '../item/ItemCard';
import { SkeletonList } from '../ui/Skeleton';
import LoadFailed from '../ui/LoadFailed';
import type { CalendarEvent } from '../../types';

// 探すの「誕生日」タブ（2026-12-03 柴野）。フォロー中の作品のキャラの誕生日を、近い順に月ごとに並べる。
// 誕生日は新着に出さない（まとめて入れたため）ので、ここが一覧で見られる場所になる

export default function BirthdayShelf({ workIds, excludedWorks, colors, onOpen }: {
  workIds: string[]; excludedWorks: Set<string>; colors: Map<string, string>; onOpen: (e: CalendarEvent) => void;
}) {
  const [items, setItems] = useState<CalendarEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const key = workIds.join(',');
  useEffect(() => {
    if (!workIds.length) { setItems([]); return; }
    let alive = true;
    setFailed(false);
    supabase.from('events').select('*, works(name)').in('work_id', workIds).eq('pool', 0)
      .gte('event_date', todayStr()).like('category', '%誕生日%').order('event_date').limit(400)
      .then(({ data, error }) => { if (!alive) return; if (error) setFailed(true); else setItems((data ?? []).map(eventFromRow).filter(isBirthdayEvent)); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [key, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  if (items === null) return failed ? <LoadFailed onRetry={() => setTries((n) => n + 1)} /> : <SkeletonList count={4} />;
  const shown = items.filter((e) => !e.workId || !excludedWorks.has(e.workId));
  if (!shown.length) {
    return <p className="text-center py-16 text-label-secondary text-[13px]">これからの誕生日はまだありません<br />下の「＋」から投稿</p>;
  }
  const months = new Map<string, CalendarEvent[]>();
  for (const e of shown) {
    const m = (e.date ?? '').slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), e]);
  }
  return (
    <div className="pt-3">
      {[...months].map(([m, list]) => (
        <section key={m} className="mb-5">
          <h2 className="text-[17px] font-extrabold mb-2">{+m.slice(5)}月<span className="text-[13px] font-bold text-label-secondary ml-1.5">{list.length}人</span></h2>
          <div className="grid grid-cols-2 gap-2.5">
            {list.map((e) => (
              <ItemCard key={e.id} event={e} layout="grid"
                workColor={e.workId ? (colors.get(e.workId) ?? 'var(--accent-color)') : 'var(--accent-color)'} onOpen={() => onOpen(e)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
