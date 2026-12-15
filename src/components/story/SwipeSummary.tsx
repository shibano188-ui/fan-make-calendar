import { useEffect, useMemo, useState } from 'react';
import { Heart, Undo2, ChevronRight, Bell } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import { itemDateLines, todayStr } from '../../design/tokens';
import { displayImageUrls } from '../../lib/image';
import { NOTIFY_CHANGE_EVENT, isNotifyActive, setNotifyOn, setMutedEventId } from '../../lib/constants';
import { notificationsSupported, ensurePermission, scheduleForEvent } from '../../lib/notifications';
import { useFeature } from '../../lib/premium';
import { getLike, useLike, type LikeState } from '../../lib/likeStore';
import { sendLike } from '../../lib/likeQueue';
import { likeEffect } from '../../lib/likeEffect';
import { passEvent, restorePassed } from '../../lib/passed';
import { haptic } from '../../lib/haptics';
import { useToast } from '../ui/Toast';
import OptImg from '../ui/OptImg';
import Sheet from '../ui/Sheet';
import NoImageArt from '../item/NoImageArt';
import { useAuth } from '../../contexts/AuthContext';
import { listAutoAddRules, EMPTY_RULE } from '../../lib/autoAdd';
import { matchesRule, eventCategories, ruleSummary, AUTO_ADD_GOODS_CATEGORIES, type AutoAddRule } from '../../lib/autoAddMatch';

// カードを見終えたあとのまとめと、スキップした予定の一覧（2026-12-16 柴野）

type ColorOf = (e: CalendarEvent) => string;

/** 小さな画像。無い・読めないときは作品の色の絵 */
function Thumb({ event, color, size }: { event: CalendarEvent; color: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const src = displayImageUrls(event.imageUrl, event.authorId)[0];
  return (
    <span className="rounded-[8px] overflow-hidden bg-fill-3 flex-shrink-0 flex items-center justify-center" style={{ width: size, height: size }}>
      {src && !failed
        ? <OptImg src={src} w={192} alt="" loading="lazy" className="w-full h-full object-contain" onError={() => setFailed(true)} />
        : <NoImageArt category={event.category} color={color} size="sm" />}
    </span>
  );
}

/** ♡した予定に通知が入っているか（入っているときだけ「お知らせします」と書く。
 *  無料の人は ♡ だけでは通知が入らない設定が既定なので、書くと嘘になる） */
function useNotifying(events: CalendarEvent[]): boolean {
  const instantAlerts = useFeature('instantAlerts');
  const [, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(NOTIFY_CHANGE_EVENT, on);
    return () => window.removeEventListener(NOTIFY_CHANGE_EVENT, on);
  }, []);
  return notificationsSupported() && events.length > 0 && events.every((e) => isNotifyActive(e.id, instantAlerts));
}

/** この回に ♡ した中に、同じ作品・同じ種類のグッズが2件以上あれば、その条件をおまかせ登録にすすめる（2026-12-16）。
 *  同じ種類を1件ずつ ♡ している人が、いちばん「自動で入れてほしい」と思う所なので、ここにだけ出す */
function suggestRule(liked: CalendarEvent[]): { rule: AutoAddRule; workName: string; events: CalendarEvent[] } | null {
  const groups = new Map<string, CalendarEvent[]>();
  for (const e of liked) {
    if (!e.workId || !e.workName) continue;
    for (const c of eventCategories(e.category)) {
      if (!AUTO_ADD_GOODS_CATEGORIES.includes(c)) continue;
      const key = `${e.workId}|${c}`;
      groups.set(key, [...(groups.get(key) ?? []), e]);
    }
  }
  let best: [string, CalendarEvent[]] | null = null;
  for (const g of groups) if (g[1].length >= 2 && (!best || g[1].length > best[1].length)) best = g;
  if (!best) return null;
  const [workId, category] = best[0].split('|');
  return { rule: { ...EMPTY_RULE, workId, categories: [category] }, workName: best[1][0].workName!, events: best[1] };
}

export function SwipeSummary({ liked, passedCount, colorOf, onUndo, onCalendar, onClose, onShowPassed, onAutoAdd }: {
  /** この回に ♡ した予定（カードの順） */
  liked: CalendarEvent[];
  /** スキップした予定の数（前の回までの分も含む） */
  passedCount: number;
  colorOf: ColorOf;
  onUndo: () => void;
  onCalendar: () => void;
  onClose: () => void;
  onShowPassed: () => void;
  /** すすめた条件で、おまかせ登録を開く */
  onAutoAdd: (rule: AutoAddRule) => void;
}) {
  const { user } = useAuth();
  const suggested = useMemo(() => suggestRule(liked), [liked]);
  // プレミアムの人には「自動で入れる」、無料の人には「候補にまとめる」（できることをそのまま言う）
  const autoAdd = useFeature('autoAdd');
  // もう同じ条件を持っている人には、すすめない（条件が読めるまでは出さない）
  const [covered, setCovered] = useState<boolean | null>(null);
  useEffect(() => {
    if (!suggested || !user) return;
    let alive = true;
    const today = todayStr();
    listAutoAddRules(user.id)
      .then((rs) => { if (alive) setCovered(suggested.events.every((e) => rs.some((r) => r.enabled && matchesRule(r.rule, e, today)))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [suggested, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const notifying = useNotifying(liked);
  const instantAlerts = useFeature('instantAlerts');
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  // ♡ だけでは通知が入らない人（無料の既定）に、ここで1回押すだけで全部の通知を入れてもらう（2026-12-16）。
  // カードを払うたびに通知の許可を聞くと流れが止まるので、選び終えたここでまとめて聞く
  const notifyAll = async () => {
    if (asking) return;
    setAsking(true);
    try {
      if (!(await ensurePermission())) { toast('通知が許可されていません。端末の設定から許可してください', 'error'); return; }
      for (const e of liked) {
        if (instantAlerts) setMutedEventId(e.id, false);
        setNotifyOn(e.id, true);
        await scheduleForEvent(e);
      }
      haptic.success();
    } finally { setAsking(false); }
  };
  const canNotify = notificationsSupported() && liked.length > 0 && !notifying;
  return (
    <div data-no-swipe className="absolute inset-0 z-[2] flex flex-col" style={{ backgroundColor: 'var(--bg-primary)', animation: 'fadeIn .2s ease both' }}>
      <div className="mx-auto w-full max-w-app flex-1 min-h-0 flex flex-col px-5"
        style={{ paddingTop: 'calc(var(--sat) + 8px)', paddingBottom: 'calc(var(--sab) + 14px)' }}>
        {/* 最後の1枚を間違えたときのために、ここからも戻せる */}
        <div className="h-11 flex items-center">
          <button onClick={onUndo} aria-label="戻す" className="pressable tap-44 -ml-1 p-1 text-label-secondary"><Undo2 size={22} /></button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col justify-center" style={{ animation: 'slideUpIn .35s cubic-bezier(0.22,1,0.36,1) both' }}>
          <span className="self-start" style={{ animation: 'swipePop .45s cubic-bezier(0.34,1.56,0.64,1) .1s both' }}>
            <Heart size={40} fill="var(--accent-color)" style={{ color: 'var(--accent-color)' }} aria-hidden />
          </span>
          <h2 className="mt-3 text-[22px] font-extrabold leading-snug">
            <span className="num">{liked.length}</span>件をカレンダーに入れました
          </h2>
          {notifying && <p className="mt-1 text-[14px] text-label-secondary">締め切りの前にお知らせします</p>}
          <div className="mt-4 overflow-y-auto" style={{ maxHeight: '36vh', touchAction: 'pan-y' }}>
            {liked.map((e) => (
              <div key={e.id} className="flex items-center gap-3 py-2" style={{ borderBottom: '0.5px solid var(--separator)' }}>
                <Thumb event={e} color={colorOf(e)} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold leading-snug truncate">{e.title}</span>
                  <span className="block text-[12px] text-label-secondary truncate">{itemDateLines(e).join(' / ')}</span>
                </span>
              </div>
            ))}
          </div>
          {suggested && covered === false && (
            <button onClick={() => { haptic.select(); onAutoAdd(suggested.rule); }}
              className="pressable mt-3 w-full flex items-center gap-2 pl-3.5 pr-2.5 py-2.5 rounded-[14px] text-left"
              style={{ backgroundColor: 'var(--bg-secondary)', animation: 'fadeIn .25s ease both' }}>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-semibold" style={{ color: 'var(--accent-text)' }}>おまかせ登録</span>
                <span className="block text-[14px] font-semibold leading-snug">{ruleSummary(suggested.rule, suggested.workName)}{autoAdd ? 'は、次から自動で入れる' : 'を、候補にまとめる'}</span>
              </span>
              <ChevronRight size={18} className="text-label-tertiary flex-shrink-0" />
            </button>
          )}
        </div>
        {canNotify && (
          <button onClick={() => { haptic.select(); void notifyAll(); }} disabled={asking}
            className="pressable w-full mb-2 py-3 rounded-full text-[15px] font-semibold flex items-center justify-center gap-1.5"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
            <Bell size={17} aria-hidden />締め切りの前に知らせる
          </button>
        )}
        <button onClick={() => { haptic.select(); onCalendar(); }}
          className="pressable w-full py-3 rounded-full text-[15px] font-semibold"
          style={canNotify ? { backgroundColor: 'var(--bg-secondary)' } : { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          カレンダーを見る
        </button>
        <button onClick={() => { haptic.select(); onClose(); }} className="pressable w-full mt-1 py-3 text-[15px] font-semibold text-label-secondary">
          ホームに戻る
        </button>
        {passedCount > 0 && (
          <button onClick={() => { haptic.select(); onShowPassed(); }}
            className="pressable self-center flex items-center gap-0.5 py-1.5 text-[13px] text-label-secondary">
            スキップした{passedCount}件を見る<ChevronRight size={14} className="text-label-tertiary" />
          </button>
        )}
      </div>
    </div>
  );
}

/** スキップした予定の一覧。♡ を押すとカレンダーに入り、ここから消える。行を押すと詳細へ */
export function PassedSheet({ open, events, likedIds, colorOf, onClose, onOpen, onLike, onLiked }: {
  open: boolean;
  /** スキップした予定（新しい順） */
  events: CalendarEvent[];
  likedIds: Set<string>;
  colorOf: ColorOf;
  onClose: () => void;
  onOpen: (e: CalendarEvent) => void;
  onLike: (e: CalendarEvent, want: boolean) => Promise<LikeState | void>;
  /** ♡ を押したとき（カードのまとめの件数に足す）。保存できなかったら ok＝false でもう一度呼ぶ */
  onLiked?: (e: CalendarEvent, ok: boolean) => void;
}) {
  const toast = useToast();
  const like = (e: CalendarEvent, el: HTMLElement) => {
    restorePassed(e.id);
    // ♡ したままスキップしていた予定は、一覧から戻すだけ
    if (getLike(e.id)?.liked ?? likedIds.has(e.id)) { haptic.select(); return; }
    likeEffect(el);
    onLiked?.(e, true);
    void sendLike(e, true, false, (want) => onLike(e, want)).then((ok) => {
      if (ok) return;
      passEvent(e.id);
      onLiked?.(e, false);
      toast('カレンダーに入れられませんでした', 'error');
    });
  };
  return (
    <Sheet open={open && events.length > 0} onClose={onClose} title={<b className="text-[16px]">スキップした予定 {events.length}件</b>}>
      <div className="flex flex-col pb-6">
        {events.map((e) => (
          <PassedRow key={e.id} event={e} likedInit={likedIds.has(e.id)} color={colorOf(e)} onOpen={() => { haptic.select(); onOpen(e); }} onLike={(el) => like(e, el)} />
        ))}
      </div>
    </Sheet>
  );
}

function PassedRow({ event: e, likedInit, color, onOpen, onLike }: {
  event: CalendarEvent; likedInit: boolean; color: string; onOpen: () => void; onLike: (el: HTMLElement) => void;
}) {
  const { liked } = useLike(e.id, { liked: likedInit, count: e.likes ?? 0 });
  return (
    <div className="flex items-center gap-3 py-2.5" style={{ borderBottom: '0.5px solid var(--separator)' }}>
      <button className="pressable flex-1 min-w-0 flex items-center gap-3 text-left" onClick={onOpen}>
        <Thumb event={e} color={color} size={44} />
        <span className="min-w-0 flex-1">
          {e.workName && <span className="block text-[11px] text-label-secondary truncate">{e.workName}</span>}
          <span className="block text-[14px] font-semibold leading-snug line-clamp-2">{e.title}</span>
        </span>
      </button>
      <button onClick={(ev) => onLike(ev.currentTarget)} aria-label="いいね" aria-pressed={liked}
        className="pressable flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center"
        style={{ backgroundColor: 'var(--fill-tertiary)' }}>
        <Heart size={20} fill={liked ? 'var(--accent-color)' : 'none'} style={{ color: liked ? 'var(--accent-color)' : 'var(--label-primary)' }} />
      </button>
    </div>
  );
}
