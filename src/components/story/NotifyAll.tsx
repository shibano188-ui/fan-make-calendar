import { useCallback, useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import { NOTIFY_CHANGE_EVENT, isNotifyActive, isNotifyOn, loadBellPrefs, setMutedEventId, setNotifyOn } from '../../lib/constants';
import { NOTIFY_PERMISSION_EVENT, ensurePermission, notificationPermission, noticeWord, notificationsSupported, scheduleForEvent, upcomingNotices } from '../../lib/notifications';
import { useFeature } from '../../lib/premium';
import { haptic } from '../../lib/haptics';
import { useToast } from '../ui/Toast';

// 見終えた所（新着のカードの後・おまかせの候補の後）で、この回に ♡ した予定の通知をまとめて入れる（2026-12-16。2027-01-02 に1つにした）。
// ♡ だけでは通知が入らない人（無料の既定）に、1回押すだけで全部入れてもらう。カードを払うたびに許可を聞くと流れが止まるので、ここでまとめて聞く。
// これから鳴る通知が1つも無ければ何も出さない。「お知らせします」は、許可があって、鳴る物が全部 ON の時だけ言う

type Notices = {
  /** 「◯◯の前に」の◯◯ */
  word: string;
  /** もう全部入っている */
  on: boolean;
  asking: boolean;
  ask: () => void;
};

/** 出す物が無い（鳴る物が無い・端末が対応していない・許可の状態がまだ分からない）時は null */
export function useNotifyAll(events: CalendarEvent[]): Notices | null {
  const premium = useFeature('instantAlerts');
  const toast = useToast();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  const [, setTick] = useState(0);
  // 許可は見るだけ（聞くのは押した時）。端末の設定で変えて戻ってきた時も見直す
  const look = useCallback(() => { if (notificationsSupported()) void notificationPermission().then((p) => setAllowed(p === 'granted')); }, []);
  useEffect(() => {
    look();
    const on = () => setTick((t) => t + 1);
    window.addEventListener(NOTIFY_CHANGE_EVENT, on);
    window.addEventListener(NOTIFY_PERMISSION_EVENT, look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener(NOTIFY_CHANGE_EVENT, on);
      window.removeEventListener(NOTIFY_PERMISSION_EVENT, look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [look]);

  const word = events.length ? noticeWord(events) : null;
  if (!word || allowed === null) return null;
  const ring = events.filter((e) => upcomingNotices(e).length);
  // 「ベルを押したときにONにするもの」で端末の通知を外した会員は、♡ だけでは組まれない（lib/notifications の rescheduleAll）
  const reminder = loadBellPrefs().reminder;
  const on = allowed && ring.every((e) => isNotifyActive(e.id, premium) && (reminder || isNotifyOn(e.id)));
  const ask = async () => {
    if (asking) return;
    setAsking(true);
    try {
      if (!(await ensurePermission())) { toast('通知が許可されていません。端末の設定から許可してください', 'error'); return; }
      for (const e of ring) {
        if (premium) setMutedEventId(e.id, false);
        setNotifyOn(e.id, true);
        await scheduleForEvent(e);
      }
      setAllowed(true);
      haptic.success();
    } finally { setAsking(false); }
  };
  return { word, on, asking, ask: () => void ask() };
}

export function NotifyAllButton({ notices: n, className = '' }: { notices: Notices; className?: string }) {
  return (
    <button onClick={() => { haptic.select(); n.ask(); }} disabled={n.asking}
      className={`pressable w-full py-3 rounded-full text-[15px] font-bold flex items-center justify-center gap-1.5 ${className}`}
      style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
      <Bell size={17} aria-hidden />{n.word}の前に知らせる
    </button>
  );
}

export function NotifyAllText({ notices: n, className = '' }: { notices: Notices; className?: string }) {
  return <p className={`text-[15px] text-label-secondary ${className}`}>{n.word}の前にお知らせします</p>;
}
