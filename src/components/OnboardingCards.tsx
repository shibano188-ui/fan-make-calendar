import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Heart } from 'lucide-react';
import { listAllParticipatedWorks, toggleLike, type Work } from '../lib/api';
import { loadExploreRange } from '../lib/onboardingPreload';
import { sendLike } from '../lib/likeQueue';
import { passEvent, restorePassed } from '../lib/passed';
import { getCached } from '../lib/swrCache';
import { addSeenEventId, seenKeyOf } from '../lib/constants';
import { displayImageUrls, optimizedImage } from '../lib/image';
import { buildWorkColorMap } from '../lib/workColors';
import { logMoment } from '../lib/screenLog';
import { haptic } from '../lib/haptics';
import { todayStr } from '../design/tokens';
import { useAuth } from '../contexts/AuthContext';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { useToast } from './ui/Toast';
import TourBubble, { Spotlight, useRect } from './TourBubble';
import CandidateDeck from './autoadd/CandidateDeck';
import { poolOf } from './autoadd/ruleDraft';
import { buildRuleDeck, LIKES_GOAL } from './autoadd/tourDeck';
import { inPickOrder, loadTourCards, patchTourCards } from '../lib/tourCards';
import type { CalendarEvent } from '../types';

// 最初の案内の主役: 決めた条件に合う今ある予定を、画面いっぱいのカードで1枚ずつ（2026-12-28 柴野「没入感が減った。
// いいね・スワイプができることが伝わらない」。前は先に「何を」の表を選ばせ、おまかせの画面の小さなカードに ♡ させていた）。
//   ・初めに吹き出しを1つ。その間も、1枚目のカードが自分で左右へ傾いて見せる（CandidateDeck の coach）。触ったら2度と出さない
//   ・条件に合う予定が少なければ、選んだ作品のほかの予定も足す（autoadd/tourDeck の buildRuleDeck）
//   ・♡ すると、上のカレンダーの印へ予定が飛び込み、♡ が1つ埋まる。3つ埋まるか、全部決めたら次へ
//   ・ここでは毎朝9時を待たせない（今ある予定を全部使う）
//   ・決めたことは端末に覚えておき、途中で閉じても続きから（lib/tourCards.ts）

/** 予定が読めないとき、待つのはここまで（閉じ込めない） */
const WAIT_MS = 10000;

export default function OnboardingCards({ picked, events: ready, onDone }: {
  /** 作品選びで選んだ作品（選んだ順）と、そこで読み終えていた予定。途中で開き直したときは無い（読み直す） */
  picked: Work[] | null;
  events: CalendarEvent[] | null;
  /** 次へ。カレンダーで見せる1件を選べるように、並べていた予定も渡す */
  onDone: (deck: CalendarEvent[]) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const { isHidden } = useHiddenContent(user?.id);
  const [saved, setSaved] = useState(loadTourCards);
  const patch = (p: Parameters<typeof patchTourCards>[0]) => setSaved(patchTourCards(p));
  const [works, setWorks] = useState<Work[] | null>(picked);
  const [events, setEvents] = useState<CalendarEvent[] | null>(ready);
  const [deck, setDeck] = useState<CalendarEvent[] | null>(null);
  // 初めの吹き出しの見出し。並べた数（条件に合う全部の数ではない）
  const [title, setTitle] = useState('');
  const [guide, setGuide] = useState(false);
  const [history, setHistory] = useState<{ e: CalendarEvent; dir: 1 | -1 }[]>([]);

  const over = useRef(false);
  const done = () => { if (over.current) return; over.current = true; onDone(deck ?? []); };

  useEffect(() => {
    if (ready) return;
    let alive = true;
    void loadExploreRange().then((es) => { if (alive) setEvents(es); });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!user || picked) return;
    let alive = true;
    void listAllParticipatedWorks(user.id).then((ws) => { if (alive) setWorks(inPickOrder(ws, saved.works)); }).catch(() => { if (alive) setWorks([]); });
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 並べるカードは1度だけ決める（読み直しで順番が変わらないように）
  useEffect(() => {
    if (deck || !user || !works || !events) return;
    let list: CalendarEvent[];
    if (saved.ids) {
      const byId = new Map(events.map((e) => [e.id, e]));
      list = saved.ids.map((id) => byId.get(id)).filter((e): e is CalendarEvent => !!e);
      setTitle(`予定が${list.length}件あります`);
    } else {
      const liked = new Set(getCached<string[]>(`liked:${user.id}`) ?? []);
      const made = buildRuleDeck(poolOf(events, works, user.id, isHidden), works, saved.rule, liked, todayStr());
      list = made.list;
      setTitle(made.filled ? `予定が${list.length}件あります` : `${list.length}件 届いています`);
      patch({ ids: list.map((e) => e.id) });
    }
    setGuide(!saved.cardsGuided && !saved.done.length && list.length > 0);
    setDeck(list);
  }, [user, works, events]); // eslint-disable-line react-hooks/exhaustive-deps

  const colors = useMemo(() => buildWorkColorMap(works ?? []), [works]);
  const left = useMemo(() => (deck ?? []).filter((e) => !saved.done.includes(e.id)), [deck, saved.done]);
  const goal = Math.min(LIKES_GOAL, deck?.length ?? LIKES_GOAL);
  const full = saved.likes.length >= LIKES_GOAL;
  const out = !!deck && !left.length;

  // 3つ埋まった・全部決めたら、♡ が飛び込むのとカードが飛んでいくのを見せてから次へ。カードが1枚も無ければすぐ
  useEffect(() => {
    if (!full && !out) return;
    logMoment(`/tour/cards/${!deck?.length ? 'none' : full ? 'liked' : 'end'}`);
    const t = setTimeout(done, !deck?.length ? 0 : full || history[history.length - 1]?.dir === 1 ? 900 : 380);
    return () => clearTimeout(t);
  }, [full, out]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (deck) return;
    const t = setTimeout(() => { logMoment('/tour/cards/slow'); done(); }, WAIT_MS);
    return () => clearTimeout(t);
  }, [!deck]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2枚先の絵を先に読んでおく（次の1枚は下に描いてあるので、もう読んでいる）
  const third = left[2];
  useEffect(() => {
    const src = third && displayImageUrls(third.imageUrl, third.authorId)[0];
    if (src) { const im = new Image(); im.src = optimizedImage(src, 828); }
  }, [third?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const touch = () => { if (!saved.touched) patch({ touched: true }); };
  // 吹き出しは「次へ」を置かず、カードに触る・暗い所や吹き出しを押すと閉じる（2027-01-02）。軽く触っただけなら手本はこのあと見せる（払った・決めたなら、もう分かっている）
  const closing = useRef<{ x: number; y: number } | null>(null);
  const closeGuide = () => { haptic.select(); setGuide(false); patch({ cardsGuided: true }); };
  const deckDown = (ev: React.PointerEvent) => { closing.current = guide ? { x: ev.clientX, y: ev.clientY } : null; };
  const deckUp = (ev: React.PointerEvent) => {
    const from = closing.current;
    if (!from || !guide) return;
    closeGuide();
    if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > 10) touch();
  };
  const rootClick = () => { if (closing.current) { closing.current = null; return; } if (!guide) touch(); };
  const onDecide = (e: CalendarEvent, dir: 1 | -1) => {
    if (!user) return;
    touch();
    const now = loadTourCards();
    patch({ done: [...now.done, e.id], likes: dir > 0 ? [...now.likes, e.id] : now.likes });
    setHistory((h) => [...h, { e, dir }]);
    addSeenEventId(seenKeyOf(e));
    if (dir < 0) { passEvent(e.id); return; }
    void sendLike(e, true, false, (w) => toggleLike(e.id, user.id, w)).then((ok) => {
      if (ok) return;
      // 保存できなかった ♡ は数えない。次の段へ移ったあとでも外れるように、覚え書きの方を直す
      setSaved(patchTourCards({ likes: loadTourCards().likes.filter((id) => id !== e.id) }));
      toast('カレンダーに入れられませんでした', 'error');
    });
  };
  const onUndo = () => {
    const last = history[history.length - 1];
    if (!last || !user) return;
    const drop = (ids: string[]) => ids.filter((id) => id !== last.e.id);
    patch({ done: drop(saved.done), likes: drop(saved.likes) });
    setHistory((h) => h.slice(0, -1));
    if (last.dir > 0) void sendLike(last.e, false, true, (w) => toggleLike(last.e.id, user.id, w)); else restorePassed(last.e.id);
  };

  return (
    <div className="fixed inset-0 z-[300] max-w-app mx-auto flex flex-col" onPointerDownCapture={() => { if (!guide) touch(); }} onClickCapture={rootClick}
      style={{ backgroundColor: 'var(--bg-primary)', touchAction: 'none', animation: 'fadeIn .2s ease both', paddingTop: 'max(22px, calc(var(--sat) + 4px))', paddingBottom: 'max(20px, calc(var(--sab) + 12px))' }}>
      <div className="relative flex items-center justify-center gap-2.5 h-11 mb-2 flex-shrink-0">
        {/* data-nav-cal: ♡ した予定が飛び込む先（lib/likeFly）。下のタブはこの画面の裏に隠れている */}
        <span data-nav-cal="" className="flex"><CalendarDays size={24} aria-hidden /></span>
        <span role="img" aria-label={`いいね ${Math.min(saved.likes.length, goal)} / ${goal}`} className="flex items-center gap-1">
          {Array.from({ length: goal }, (_, i) => (
            <span key={i} className="relative flex text-label-tertiary">
              <Heart size={18} />
              {i < saved.likes.length && <Heart size={18} fill="currentColor" className="absolute inset-0" style={{ color: 'var(--accent-color)', animation: 'swipePop .4s ease .45s both' }} />}
            </span>
          ))}
        </span>
        <span className="absolute right-2 inset-y-0 flex items-center">
          <button onClick={() => { haptic.select(); logMoment('/tour/cards/later'); patch({ later: true }); done(); }}
            className="pressable tap-44 h-9 px-3 text-[13px] font-bold text-label-secondary">あとで</button>
        </span>
      </div>
      <Guide show={guide} title={title} onClose={closeGuide} />
      {deck?.length ? (
        // 次へ移る間は触れない（4つ目の ♡ や「戻す」が入らないように）
        <div data-tour="cards-deck" className="flex-1 min-h-0 flex flex-col" onPointerDownCapture={deckDown} onPointerUpCapture={deckUp} onPointerCancelCapture={deckUp} style={{ pointerEvents: full || out ? 'none' : undefined }}>
          <CandidateDeck events={left} colors={colors} canUndo={history.length > 0} onDecide={onDecide} onUndo={onUndo} full coach={!saved.touched} />
        </div>
      ) : !deck && (
        <div aria-label="読み込み中" className="flex-1 min-h-0 mx-4 mb-[108px] rounded-[24px] animate-pulse" style={{ backgroundColor: 'var(--fill-tertiary)' }} />
      )}
    </div>
  );
}

/** 初めの吹き出し。カードに重ならないように場所を空けて置き、閉じるとカードが画面いっぱいに広がる */
function Guide({ show, title, onClose }: { show: boolean; title: string; onClose: () => void }) {
  const deck = useRect(useCallback(() => (show ? document.querySelector('[data-tour="cards-deck"]') : null), [show]));
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => { setH(show ? ref.current?.offsetHeight ?? 0 : 0); }, [show]);
  // 吹き出しの分のうち、上の行（カレンダーの印と ♡）の高さは暗くして使う
  const space = Math.max(0, h - 40);
  return (
    <>
      <div className="flex-shrink-0" style={{ height: space, transition: show ? undefined : 'height .32s cubic-bezier(0.32,0.72,0,1)' }} />
      {show && (
        <div className="fixed inset-0 z-10 pointer-events-none" style={{ animation: 'fadeIn .2s ease both' }} onClick={onClose}>
          {deck && <Spotlight hole={{ top: deck.top - 6, left: deck.left + 6, width: deck.width - 12, height: deck.height + 12 }} radius={24} />}
          <div ref={ref} className="absolute inset-x-0 max-w-app mx-auto px-4" style={{ top: 'max(12px, calc(var(--sat) + 4px))' }}>
            <TourBubble icon={Heart} title={title} body="♡ でカレンダーへ" arrow="down" />
          </div>
        </div>
      )}
    </>
  );
}
