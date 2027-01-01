import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useTourStep } from '../components/OnboardingTour';
import { poolOf } from '../components/autoadd/ruleDraft';
import { useHiddenContent } from './useHiddenContent';
import { AUTO_ADD_FREE_RULES, askedAutoAddRules, listAutoAddRules, peekAutoAddRules } from '../lib/autoAdd';
import { OMA_EVENT, hasFreshOma, sinceOmaSeen } from '../lib/omaFresh';
import { getLike } from '../lib/likeStore';
import { loadExploreRange } from '../lib/onboardingPreload';
import { usePassed } from '../lib/passed';
import { usePremium } from '../lib/premium';
import { peekSaved } from '../lib/savedStore';
import { freeCutoff } from '../lib/story';
import { EXPLORE_EVENTS_KEY, getCached, loadCachedLarge } from '../lib/swrCache';
import { todayStr } from '../design/tokens';
import type { CalendarEvent } from '../types';

/** 予定の一覧を待ち始めるまで。枠（AppShell）が先に読み始めるので、その読み込みに乗るだけになる */
const WAIT_MS = 1200;

// バーは予定の詳細などへ行くと消えて、戻ると作り直される。前の答えから始めて、♡ が何度も落ちてこないようにする
let last = false;

/** 下のバーの受け皿に ♡ を乗せるか。最初の案内の途中は、いつも乗せておく（「ここに届きます」の絵） */
export function useOmaFresh(): boolean {
  const { user } = useAuth();
  const userId = user?.id;
  const premium = usePremium();
  const touring = useTourStep() !== null;
  const { isHidden } = useHiddenContent(userId);
  const passed = usePassed();
  const { pathname } = useLocation();
  const [fresh, setFresh] = useState(last);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const again = () => { if (alive) setTick((n) => n + 1); };
    const t = setTimeout(() => { void loadCachedLarge(EXPLORE_EVENTS_KEY).then(() => loadExploreRange()).then(again).catch(() => {}); }, WAIT_MS);
    const onShow = () => { if (document.visibilityState === 'visible') again(); };
    window.addEventListener(OMA_EVENT, again);
    document.addEventListener('visibilitychange', onShow);
    return () => { alive = false; clearTimeout(t); window.removeEventListener(OMA_EVENT, again); document.removeEventListener('visibilitychange', onShow); };
  }, []);
  // 条件は、開いた画面がたいてい読んでいる。どこも読んでいなければ、ここで1回だけ読む（控えが古いままにならないように）
  useEffect(() => {
    if (!userId) return;
    const t = setTimeout(() => { if (!askedAutoAddRules(userId)) void listAutoAddRules(userId).catch(() => {}); }, WAIT_MS);
    return () => clearTimeout(t);
  }, [userId]);

  useEffect(() => {
    const events = getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY);
    if (!userId || !events) return;
    const rules = (peekAutoAddRules(userId) ?? []).slice(0, premium ? undefined : AUTO_ADD_FREE_RULES).filter((r) => r.enabled);
    const works = getCached<{ id: string }[]>(`follows:${userId}`) ?? [];
    let next = false;
    // ♡ した予定をまだ一度も読んでいない間は数えない（♡ 済みの物まで新しい候補に見える）
    const liked = peekSaved(userId);
    if (rules.length && works.length && liked) {
      const pool = poolOf(sinceOmaSeen(userId, events, premium ? null : freeCutoff()), works, userId, isHidden);
      if (pool.length) {
        const saved = new Set(liked.map((e) => e.id));
        next = hasFreshOma({ events: pool, rules, premium, passed, today: todayStr(), isLiked: (id) => getLike(id)?.liked ?? saved.has(id) });
      }
    }
    last = next;
    setFresh(next);
  }, [tick, pathname, userId, premium, passed, isHidden]);

  return touring || fresh;
}
