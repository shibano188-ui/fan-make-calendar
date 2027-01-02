import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarCheck, X } from 'lucide-react';
import { useAutoAddRules } from '../../hooks/useAutoAddRules';
import { useHiddenContent } from '../../hooks/useHiddenContent';
import { matchesRule } from '../../lib/autoAddMatch';
import { openEvents } from '../../lib/autoAddSuggest';
import { starterRule } from '../../lib/nextOne';
import { peekFollows, peekLikedIds } from '../../lib/mineCache';
import { EXPLORE_EVENTS_KEY, loadCachedLarge } from '../../lib/swrCache';
import { loadExploreRange } from '../../lib/onboardingPreload';
import { getLike } from '../../lib/likeStore';
import { usePassed } from '../../lib/passed';
import { freeCutoff } from '../../lib/story';
import { todayStr } from '../../design/tokens';
import { useToast } from '../ui/Toast';
import { haptic } from '../../lib/haptics';
import { logMoment } from '../../lib/screenLog';
import { RuleOffer, kindsText } from './parts';
import { poolOf } from './ruleDraft';
import type { CalendarEvent } from '../../types';

// カレンダーの上の、おまかせ登録のはじめかた（2026-12-16 大型アップデート）。
// 入口がマイページの奥と探すの絞り込みだけで、プレミアムの人にも気づかれていなかった（柴野）。
// 2026-12-17 柴野「入口が埋もれている」→ ホーム（新着を見終えたあと）と探す（一覧の途中）にも出す。閉じた日は3か所で共通。
// 条件が1つも無い人にだけ、条件を1つ見せて、押すだけで始められるようにする。閉じたら14日は出さない。
// 2027-01-02 見せる条件は、おまかせの画面の箱と同じ決め方にする（lib/autoAddSuggest の firstRuleFor）。前は残りを見ずに選んでいて、
// 始めると「候補はまだありません」に着き、無料の1つの枠を使ってしまっていた。材料は端末の控えから集める

const KEY = 'fan_autoadd_nudge_closed_at';
const REST = 14 * 86400000;
const rested = () => { try { return Date.now() - Number(localStorage.getItem(KEY) ?? 0) >= REST; } catch { return false; } };

export default function AutoAddNudge({ userId, premium, place = 'saved' }: {
  userId?: string;
  premium: boolean;
  /** 出している画面（どこから始めたかを数える） */
  place?: 'saved' | 'explore';
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const { isHidden } = useHiddenContent(userId);
  const passed = usePassed();
  const { rules, add } = useAutoAddRules(userId);
  const [closed, setClosed] = useState(() => !rested());
  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  const [started, setStarted] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  // 予定の一覧は大きいので、出す見込みのある人だけ読む
  const wants = !!userId && !closed && rules?.length === 0;
  useEffect(() => {
    if (!wants) return;
    let alive = true;
    // 控えがまだ無い端末では、枠（AppShell）が読み始める一覧に乗る
    void loadCachedLarge<CalendarEvent[]>(EXPLORE_EVENTS_KEY).then((v) => v ?? loadExploreRange()).then((v) => { if (alive && v.length) setEvents(v); });
    return () => { alive = false; };
  }, [wants]);
  const pick = useMemo(() => {
    const works = userId && peekFollows(userId), likedIds = userId && peekLikedIds(userId);
    if (!userId || !events || !works || !likedIds) return null;
    const today = todayStr(), pool = poolOf(events, works, userId, isHidden);
    const src = { events, pool, works, likedIds, premium, today, cutoff: premium ? null : freeCutoff(),
      decided: (e: CalendarEvent) => (getLike(e.id)?.liked ?? likedIds.has(e.id)) || passed.has(e.id) };
    const best = starterRule(src);
    // 無料の人は、はじめてすぐ候補が並ぶ時だけ
    return best && (premium || openEvents(src).some((e) => matchesRule(best.rule, e, today))) ? best : null;
  }, [userId, events, premium, passed, isHidden]);
  if (closed || !rules || !(started || (pick && !rules.length))) return null;

  const close = () => { haptic.select(); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* noop */ } setClosed(true); };
  const start = async () => {
    // 描き直しの前に続けて押されても、2つ作らない
    if (busyNow.current || !pick) return;
    busyNow.current = true;
    haptic.select();
    logMoment(place === 'saved' ? '/autoadd/nudge' : `/autoadd/nudge-${place}`);
    setBusy(true);
    const saved = await add(pick.rule);
    busyNow.current = false;
    setBusy(false);
    if (!saved) { toast('登録できませんでした。時間をおいてお試しください', 'error'); return; }
    haptic.success();
    // 無料の人は候補に並ぶだけなので、その候補をすぐ見せる
    if (premium) setStarted(true); else navigate('/auto-add');
  };

  return (
    <section data-autoadd-nudge className="mt-3 flex items-center gap-3 rounded-[16px] pl-3.5 pr-1.5 py-3" style={{ border: '1px solid var(--border-default)' }}>
      {started || !pick ? (
        <>
          <CalendarCheck size={22} aria-hidden className="flex-shrink-0" />
          <p className="flex-1 min-w-0 text-[13px] font-bold leading-snug">次の{kindsText(rules.map((r) => r.rule))}から自動で入ります</p>
          <button onClick={() => { haptic.select(); navigate('/auto-add'); }} className="pressable flex-shrink-0 h-9 px-3 text-[13px] font-bold text-label-secondary">条件を見る</button>
        </>
      ) : (
        <>
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-bold">おまかせ</p>
            <p className="text-[13px] text-label-secondary leading-snug line-clamp-2"><RuleOffer rule={pick.rule} workName={pick.workName} auto={premium} /></p>
          </div>
          <button onClick={() => void start()} disabled={busy} className="pressable flex-shrink-0 h-9 px-4 rounded-full text-[13px] font-bold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>はじめる</button>
          <button onClick={close} aria-label="閉じる" className="pressable tap-44 flex-shrink-0 w-8 h-9 flex items-center justify-center text-label-tertiary"><X size={16} /></button>
        </>
      )}
    </section>
  );
}
