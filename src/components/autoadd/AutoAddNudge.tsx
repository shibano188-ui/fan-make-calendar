import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarCheck, X } from 'lucide-react';
import { useAutoAddRules } from '../../hooks/useAutoAddRules';
import { suggestRules } from '../../lib/autoAddSuggest';
import { useToast } from '../ui/Toast';
import { haptic } from '../../lib/haptics';
import { logMoment } from '../../lib/screenLog';
import type { CalendarEvent } from '../../types';

// カレンダーの上の、おまかせ登録のはじめかた（2026-12-16 大型アップデート）。
// 入口がマイページの奥と探すの絞り込みだけで、プレミアムの人にも気づかれていなかった（柴野）。
// 2026-12-17 柴野「入口が埋もれている」→ ホーム（新着を見終えたあと）と探す（一覧の途中）にも出す。閉じた日は3か所で共通。
// 条件が1つも無い人にだけ、♡ から作った条件を1つ見せて、押すだけで始められるようにする。閉じたら14日は出さない

const KEY = 'fan_autoadd_nudge_closed_at';
const REST = 14 * 86400000;
const rested = () => { try { return Date.now() - Number(localStorage.getItem(KEY) ?? 0) >= REST; } catch { return false; } };

export default function AutoAddNudge({ events, fallback, workIds, userId, premium, place = 'saved' }: {
  /** カレンダーに入っている予定 */
  events: CalendarEvent[];
  /** ♡ がまだ少ない人に、代わりに条件を作る元（フォロー中の作品の予定） */
  fallback?: CalendarEvent[];
  /** 出している画面（どこから始めたかを数える） */
  place?: 'saved' | 'home' | 'explore';
  /** フォロー中の作品（フォローしていない作品の条件は効かない） */
  workIds: Set<string>;
  userId?: string;
  premium: boolean;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const { rules, add } = useAutoAddRules(userId);
  const [closed, setClosed] = useState(() => !rested());
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const pick = useMemo(() => suggestRules(events, { works: workIds })[0] ?? (fallback ? suggestRules(fallback, { works: workIds, min: 3, goodsOnly: true })[0] : null) ?? null, [events, fallback, workIds]);
  if (closed || !pick || !rules || (rules.length > 0 && !started)) return null;

  const close = () => { haptic.select(); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* noop */ } setClosed(true); };
  const start = async () => {
    if (busy) return;
    haptic.select();
    logMoment(place === 'saved' ? '/autoadd/nudge' : `/autoadd/nudge-${place}`);
    setBusy(true);
    const saved = await add(pick.rule);
    setBusy(false);
    if (!saved) { toast('登録できませんでした。時間をおいてお試しください', 'error'); return; }
    haptic.success();
    // 無料の人は候補に並ぶだけなので、その候補をすぐ見せる
    if (premium) setStarted(true); else navigate('/auto-add');
  };

  return (
    <section data-autoadd-nudge className="mt-3 flex items-center gap-3 rounded-[16px] pl-3.5 pr-1.5 py-3" style={{ border: '1px solid var(--border-default)' }}>
      {started ? (
        <>
          <CalendarCheck size={22} aria-hidden className="flex-shrink-0" />
          <p className="flex-1 min-w-0 text-[13px] font-bold leading-snug">次の{pick.category}から自動で入ります</p>
          <button onClick={() => { haptic.select(); navigate('/auto-add'); }} className="pressable flex-shrink-0 h-9 px-3 text-[13px] font-bold text-label-secondary">条件を見る</button>
        </>
      ) : (
        <>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-bold text-label-secondary truncate">おまかせ登録・{pick.workName}</p>
            <p className="mt-0.5 text-[15px] font-bold leading-snug">{premium ? `新しい${pick.category}を自動で入れる` : `新しい${pick.category}を集めておく`}</p>
          </div>
          <button onClick={() => void start()} disabled={busy} className="pressable flex-shrink-0 h-9 px-4 rounded-full text-[13px] font-bold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>はじめる</button>
          <button onClick={close} aria-label="閉じる" className="pressable tap-44 flex-shrink-0 w-8 h-9 flex items-center justify-center text-label-tertiary"><X size={16} /></button>
        </>
      )}
    </section>
  );
}
