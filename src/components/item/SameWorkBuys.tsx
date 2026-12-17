import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listExploreEvents } from '../../lib/api';
import { getCached, EXPLORE_EVENTS_KEY } from '../../lib/swrCache';
import { getOffers, isSearchPageUrl, isStockStale, offerUrl, priceSpan, isAffiliateUrl } from '../../lib/affiliate';
import { eventCategories } from '../../lib/autoAddMatch';
import { deriveItemType, deriveStatus, todayStr } from '../../design/tokens';
import { displayImageUrls } from '../../lib/image';
import { stripWorkName } from '../../lib/stripWorkName';
import { buildWorkColorMap, eventColorFrom } from '../../lib/workColors';
import { haptic } from '../../lib/haptics';
import { logMoment } from '../../lib/screenLog';
import OptImg from '../ui/OptImg';
import NoImageArt from './NoImageArt';
import type { CalendarEvent } from '../../types';

// 売り切れ・受付終了の予定の詳細に出す「同じ作品で買えるグッズ」（2026-12-16 大型アップデート）。
// 買えないと分かった所で行き止まりになっていた。同じ作品で今買えるものを並べ、押すとその予定のリンクのタブへ
// （お店へのリンクは PR の表記がある詳細に一本化する決まりなので、ここからお店へは直接飛ばさない）

const MAX = 8;
const shift = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() + n); return todayStr(d); };

function buyable(e: CalendarEvent): boolean {
  if (deriveItemType(e) !== 'goods' || e.pending || e.personal) return false;
  const s = deriveStatus(e);
  if (s === 'soldout' || s === 'ended') return false;
  return getOffers(e).some((o) => !isSearchPageUrl(o.url) && o.inStock === true && !isStockStale(e, o));
}

export default function SameWorkBuys({ event }: { event: CalendarEvent }) {
  const navigate = useNavigate();
  const [pool, setPool] = useState<CalendarEvent[]>(() => getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY) ?? []);
  useEffect(() => {
    if (pool.length) return;
    let alive = true;
    listExploreEvents(shift(-12), shift(18)).then((es) => { if (alive) setPool(es); }).catch(() => {});
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const cats = new Set(eventCategories(event.category));
    const score = (e: CalendarEvent) => (eventCategories(e.category).some((c) => cats.has(c)) ? 2 : 0) + (getOffers(e).some((o) => isAffiliateUrl(offerUrl(o))) ? 1 : 0);
    return pool.filter((e) => e.workId === event.workId && e.id !== event.id && buyable(e))
      .sort((a, b) => score(b) - score(a) || (b.date ?? '').localeCompare(a.date ?? '')).slice(0, MAX);
  }, [pool, event.id, event.workId, event.category]);
  if (!list.length) return null;
  const colors = buildWorkColorMap();
  return (
    <section className="mt-6">
      <h2 className="text-[15px] font-extrabold">同じ作品で買えるグッズ</h2>
      <div className="mt-2.5 -mx-4 px-4 flex gap-3 overflow-x-auto no-scrollbar">
        {list.map((e) => {
          const img = displayImageUrls(e.imageUrl, e.authorId)[0];
          const span = priceSpan(e);
          return (
            <button key={e.id} onClick={() => { haptic.select(); logMoment('/samework/open'); navigate(`/item/${e.id}?tab=links`); }} className="pressable w-[120px] flex-shrink-0 text-left">
              <span className="block w-[120px] h-[120px] rounded-[12px] overflow-hidden bg-fill-3">
                {img ? <OptImg src={img} w={384} alt="" loading="lazy" className="w-full h-full object-contain" /> : <NoImageArt category={e.category} color={eventColorFrom(colors, e)} size="md" event={e} />}
              </span>
              <span className="mt-1.5 block text-[13px] font-bold leading-snug line-clamp-2">{stripWorkName(e.title, e.workName)}</span>
              {span && <span className="num block mt-0.5 text-[15px] font-extrabold">¥{span.min.toLocaleString('ja-JP')}{span.max > span.min ? '〜' : ''}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
