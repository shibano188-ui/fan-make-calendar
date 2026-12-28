import { useEffect, useMemo, useRef, useState } from 'react';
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
import CandidateDeck from './autoadd/CandidateDeck';
import { poolOf } from './autoadd/ruleDraft';
import { buildTourDeck, LIKES_GOAL } from './autoadd/tourDeck';
import { inPickOrder, loadTourCards, patchTourCards } from '../lib/tourCards';
import type { CalendarEvent } from '../types';

// 最初の案内の主役: 選んだ作品の今ある予定を、画面いっぱいのカードで1枚ずつ（2026-12-28 柴野「没入感が減った。
// いいね・スワイプができることが伝わらない」。前は先に「何を」の表を選ばせ、おまかせの画面の小さなカードに ♡ させていた）。
//   ・説明は書かない。1枚目のカードが自分で左右へ傾いて見せる（CandidateDeck の coach）。触ったら2度と出さない
//   ・♡ すると、上のカレンダーの印へ予定が飛び込み、♡ が1つ埋まる。3つ埋まるか、全部決めたら次へ
//   ・ここでは毎朝9時を待たせない（今ある予定を全部使う）
//   ・決めたことは端末に覚えておき、途中で閉じても続きから（autoadd/tourDeck.ts）

/** 予定が読めないとき、待つのはここまで（閉じ込めない） */
const WAIT_MS = 10000;

export default function OnboardingCards({ picked, events: ready, onDone }: {
  /** 作品選びで選んだ作品（選んだ順）と、そこで読み終えていた予定。途中で開き直したときは無い（読み直す） */
  picked: Work[] | null;
  events: CalendarEvent[] | null;
  onDone: () => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const { isHidden } = useHiddenContent(user?.id);
  const [saved, setSaved] = useState(loadTourCards);
  const patch = (p: Parameters<typeof patchTourCards>[0]) => setSaved(patchTourCards(p));
  const [works, setWorks] = useState<Work[] | null>(picked);
  const [events, setEvents] = useState<CalendarEvent[] | null>(ready);
  const [deck, setDeck] = useState<CalendarEvent[] | null>(null);
  const [history, setHistory] = useState<{ e: CalendarEvent; dir: 1 | -1 }[]>([]);

  const over = useRef(false);
  const done = () => { if (over.current) return; over.current = true; onDone(); };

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
    } else {
      const liked = new Set(getCached<string[]>(`liked:${user.id}`) ?? []);
      list = buildTourDeck(poolOf(events, works, user.id, isHidden), works, liked, todayStr());
      patch({ ids: list.map((e) => e.id) });
    }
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
  const onDecide = (e: CalendarEvent, dir: 1 | -1) => {
    if (!user) return;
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
    <div className="fixed inset-0 z-[300] max-w-app mx-auto flex flex-col" onPointerDownCapture={touch} onClickCapture={touch}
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
      {deck?.length ? (
        // 次へ移る間は触れない（4つ目の ♡ や「戻す」が入らないように）
        <div className="flex-1 min-h-0 flex flex-col" style={{ pointerEvents: full || out ? 'none' : undefined }}>
          <CandidateDeck events={left} colors={colors} canUndo={history.length > 0} onDecide={onDecide} onUndo={onUndo} full coach={!saved.touched} />
        </div>
      ) : !deck && (
        <div aria-label="読み込み中" className="flex-1 min-h-0 mx-4 mb-[108px] rounded-[24px] animate-pulse" style={{ backgroundColor: 'var(--fill-tertiary)' }} />
      )}
    </div>
  );
}
