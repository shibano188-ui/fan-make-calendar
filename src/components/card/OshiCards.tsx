import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useNavigationType } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { artOf, CARD_MAX, cardName, loadCards, lookOf, newCard, isBlank, saveCardName, type OshiCard } from '../../lib/card/cards';
import type { Art } from '../../lib/card/types';
import { haptic } from '../../lib/haptics';
import { loadSaved, peekSaved } from '../../lib/savedStore';
import type { CalendarEvent } from '../../types';
import CardActions from './CardActions';
import CardImage from './CardImage';

// 最後に見ていた札。「変える」「＋」から戻った時に、1枚目ではなくその札を出す
let lastAt = 0;

/** マイページのいちばん上の推しカード。1枚ずつ横に送って見る。最後は「＋」（10枚まで）。
 *  name・works は届くまで null（届く前に描くと、名前の無い絵が一瞬出る） */
export default function OshiCards({ userId, name, oshi, favWorks, works }: { userId?: string; name: string | null; oshi: string; favWorks: string; works: string[] | null }) {
  const navigate = useNavigate();
  const [cards] = useState(loadCards);
  const [events, setEvents] = useState<CalendarEvent[] | null>(() => (userId ? peekSaved(userId) : null));
  const back = useNavigationType() === 'POP';
  const [at, setAt] = useState(() => (back ? Math.min(lastAt, cards.length) : 0));
  const [blobs, setBlobs] = useState<Record<string, Blob | null>>({});
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (el && at) el.scrollLeft = el.clientWidth * at; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { lastAt = at; }, [at]);
  const goods = cards.some((c) => c.kind === 'oshi' && c.goods.on);
  useEffect(() => {
    if (!goods || !userId) return;
    let alive = true;
    loadSaved(userId).then((e) => { if (alive) setEvents(e); }).catch(() => { /* 控えのまま。空に替えると、♡ の載った札が「0」の絵になる */ });
    return () => { alive = false; };
  }, [goods, userId]);
  useEffect(() => { if (name && cards.length) saveCardName(name); }, [name, cards.length]);
  // 圏外では名前が空で返るので、控えがあればそちら
  const shown = name || cardName() || name;
  // 今月の ♡ を載せるカードは、♡ が届いてから描く
  const arts = useMemo(() => cards.map((c): Art | null => (shown === null || (c.kind === 'oshi' && c.goods.on && !events) ? null : artOf(c, shown, events))), [cards, shown, events]);

  if (!cards.length) {
    const c: OshiCard | null = works && name !== null ? newCard({ oshi, favWorks, works }, []) : null;
    return (
      <div data-hint="my-card" className="mt-5 relative mx-auto w-[60%] max-w-[250px]">
        <button onClick={() => { haptic.select(); navigate('/card'); }} className="pressable block w-full">
          <span className="block" style={{ opacity: .3 }}><CardImage art={c && !isBlank(c) ? artOf(c, name ?? '', null) : null} look={{ style: 'nifuda', ink: 'kinari' }} keep alt="" /></span>
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="rounded-full px-5 h-11 flex items-center text-[15px] font-bold" style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }}>推しカードをつくる</span>
          </span>
        </button>
      </div>
    );
  }
  const more = cards.length < CARD_MAX, slides = cards.length + (more ? 1 : 0), card = cards[at];
  const onScroll = () => { const el = ref.current; if (el) setAt(Math.min(slides - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)))); };
  return (
    <div className="mt-4">
      <div ref={ref} onScroll={onScroll} className="-mx-4 flex snap-x snap-mandatory overflow-x-auto no-scrollbar" style={{ overscrollBehaviorX: 'contain' }}>
        {cards.map((c, i) => (
          <div key={c.id} className="w-full flex-shrink-0 snap-center pb-7 pt-1">
            <div data-hint={i === 0 ? 'my-card' : undefined} className="mx-auto w-[60%] max-w-[250px]">
              {/* 見えている前後だけ描く（10枚あっても、開いた時に全部は作らない） */}
              <CardImage art={Math.abs(i - at) <= 1 ? arts[i] : null} look={lookOf(c)} keep alt="推しカード" onDraw={(b) => setBlobs((m) => ({ ...m, [c.id]: b }))} />
            </div>
          </div>
        ))}
        {more && (
          <div className="w-full flex-shrink-0 snap-center pb-7 pt-1">
            <button aria-label="推しカードをつくる" onClick={() => { haptic.select(); navigate('/card'); }} className="pressable mx-auto flex w-[60%] max-w-[250px] items-center justify-center rounded-[6px]"
              style={{ aspectRatio: '4 / 5', boxShadow: 'inset 0 0 0 1px var(--border-default)' }}><Plus size={32} className="text-label-tertiary" /></button>
          </div>
        )}
      </div>
      <div aria-hidden className="-mt-3 flex justify-center gap-1.5">
        {Array.from({ length: slides }, (_, i) => <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: i === at ? 'var(--label-primary)' : 'var(--fill-primary)' }} />)}
      </div>
      {/* ＋ の時も高さを残す（下が動かないように） */}
      <div className="mt-3 min-h-[44px]" style={{ visibility: card ? 'visible' : 'hidden' }}>
        <CardActions art={arts[at] ?? null} look={lookOf(card ?? cards[0])} ready={!!card && !!blobs[card.id]} from="mypage">
          <button data-hint="my-card-edit" onClick={() => { if (!card) return; haptic.select(); navigate(`/card?id=${card.id}`); }} className="pressable tap-44 py-2 text-[15px] font-bold text-label-secondary">変える</button>
        </CardActions>
      </div>
    </div>
  );
}
