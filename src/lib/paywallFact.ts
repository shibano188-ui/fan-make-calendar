import { useEffect, useState } from 'react';
import type { CalendarEvent } from '../types';
import type { Work } from './api';
import { deriveItemType, deriveStatus, todayStr } from '../design/tokens';
import { getCached, loadCachedLarge, EXPLORE_EVENTS_KEY } from './swrCache';
import { loadMoments } from './moments';
import { freeFollowLimit, isPreorderSoon } from './premium';

// 課金の案内（/premium）に出す「その人の数字」の1行（2026-12-17 柴野: 無料の不便と課金の機能を結びつける）。
// 103人が案内を見て課金0人だった。絵は全員同じなので、自分のこととして読める数字を1つだけ添える。
// 通信はしない。ホーム・探すが端末に置いている一覧（swrCache）と、きっかけの数（moments）から数える。
// 数えられない・0 のときは何も出さない（無い数字を作らない・大げさに言わない）。

type Data = { items: CalendarEvent[]; follows: Work[]; liked: Set<string>; eventId?: string | null; late?: number };

function factFor(from: string | null, d: Data): string | null {
  const today = todayStr();
  const m = loadMoments();
  const followIds = new Set(d.follows.map((w) => w.id));
  const upcoming = (e: CalendarEvent) => (e.endDate || e.date || e.preorderEnd || '') >= today;
  const likedUpcoming = d.items.filter((e) => d.liked.has(e.id) && upcoming(e));
  const lateLine = (n: number) => `新着${n}件を、いますぐ見られます`;
  const late = m.lateNew && m.lateNew.day === today && m.lateNew.n > 0 ? lateLine(m.lateNew.n) : null;
  const followLine = d.follows.length >= 1 ? `フォロー中 ${d.follows.length}／${freeFollowLimit()}作品` : null;

  switch (from) {
    case 'newEventDigest':
      // moments の数はホームを開いた時だけ書かれる。押した行に数があれば、その数のまま
      return d.late ? lateLine(d.late) : late;
    case 'follow':
    case 'unlimitedFollow':
      // 上限より多くフォローしている前からの人には、分数にしない
      return d.follows.length > freeFollowLimit() ? null : followLine;
    case 'instantAlerts': {
      const n = likedUpcoming.filter((e) => isPreorderSoon({ type: deriveItemType(e), preorderStart: e.preorderStart }, today)).length;
      return n > 0 ? `♡ した予定のうち${n}件が、まだ受付前です` : null;
    }
    case 'calendarAutoSync':
      return likedUpcoming.length > 0 ? `♡ した予定 ${likedUpcoming.length}件が、いつものカレンダーにも入ります` : null;
    case 'filters': {
      const n = d.items.filter((e) => e.workId && followIds.has(e.workId) && upcoming(e)).length;
      return n >= 10 ? `フォロー中の作品の予定は ${n}件` : null;
    }
    case 'priceAlerts': {
      // 売り切れの予定の「再入荷したら通知」から来たとき（12/19 点検: 再入荷を目当てに来た人に、その商品の話が出なかった）
      const ev = d.eventId ? d.items.find((e) => e.id === d.eventId) : undefined;
      if (ev) return `「${ev.title}」が再入荷したら、すぐお知らせします`;
      const n = d.items.filter((e) => d.liked.has(e.id) && deriveStatus(e, today) === 'soldout').length;
      return n > 0 ? `♡ したグッズのうち${n}件が売り切れ中` : null;
    }
    case 'noAds': case 'customLook': case 'eventStyle': case 'visits':
      return null;
    default: {
      // 入口が機能でないとき（最初の案内の最後・マイページなど）。今いちばん身近な数字を1つ
      if (late) return late;
      const month = today.slice(0, 7);
      const n = d.items.filter((e) => e.workId && followIds.has(e.workId) && (e.createdAt ?? '').slice(0, 7) === month).length;
      return n > 0 ? `フォロー中の作品に、今月${n}件の新着` : null;
    }
  }
}

/** 案内に出す1行。出すものが無ければ null。late は、押した行に出ていた新着の数 */
export function usePaywallFact(from: string | null, userId: string | undefined, eventId?: string | null, late?: number): string | null {
  const [fact, setFact] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!userId) return;
        const follows = getCached<Work[]>(`follows:${userId}`) ?? [];
        const liked = new Set(getCached<string[]>(`liked:${userId}`) ?? []);
        const items = getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY) ?? (await loadCachedLarge<CalendarEvent[]>(EXPLORE_EVENTS_KEY)) ?? [];
        if (alive) setFact(factFor(from, { items, follows, liked, eventId, late }));
      } catch { /* 行が出ないだけ */ }
    })();
    return () => { alive = false; };
  }, [from, userId, eventId, late]);
  return fact;
}
