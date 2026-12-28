import { useEffect, useMemo, useState } from 'react';
import { listAllParticipatedWorks, type Work } from '../lib/api';
import { listAutoAddRules, saveAutoAddRule } from '../lib/autoAdd';
import { matchesRule } from '../lib/autoAddMatch';
import { loadExploreRange } from '../lib/onboardingPreload';
import { buildWorkColorMap } from '../lib/workColors';
import { usePremium } from '../lib/premium';
import { haptic } from '../lib/haptics';
import { todayStr } from '../design/tokens';
import { useAuth } from '../contexts/AuthContext';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { SkeletonList } from './ui/Skeleton';
import { Sentence, WhatPage } from './autoadd/RuleEditor';
import { blankDraft, eventsInWorks, hasWhat, poolOf, toRules, type RuleDraft } from './autoadd/ruleDraft';
import type { CalendarEvent } from '../types';

// 最初の案内: おまかせの条件を1つ作る1枚（2026-12-28。触ってほしい物を「おまかせ」に絞る）。
//   ・聞くのは「何を」だけ。はじめは「ぜんぶ」が選んであるので、「はじめる」を1回押せば進める
//   ・作品は、1つだけ選んだ人はその作品、複数選んだ人は「フォロー中すべて」。入れ方は聞かない（無料は「候補に出す」）
//   ・保存できなくても止めない。候補のカードが無い人は、今までの「探すで ♡」へ（onDone(false)）

/** これより待たせるなら、保存を待たずに先へ進む */
const SAVE_WAIT_MS = 6000;

export default function OnboardingRule({ picked, onDone }: {
  /** 作品選びで選んだ作品。途中で開き直したときは無い（読み直す） */
  picked: Work[] | null;
  /** cards: おまかせに、♡ できる候補のカードが出るか */
  onDone: (cards: boolean) => void;
}) {
  const { user } = useAuth();
  const premium = usePremium();
  const { isHidden } = useHiddenContent(user?.id);
  const today = todayStr();
  const [works, setWorks] = useState<Work[] | null>(picked);
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  // 選んだ種類だけを持つ（作品は works から決まる）
  const [what, setWhat] = useState<Pick<RuleDraft, 'whole' | 'categories'>>({ whole: 'all', categories: [] });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadExploreRange().then((es) => { if (alive) setEvents(es); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    // もう条件がある人（保存したところで閉じた・前から使っている）には聞かない
    void listAutoAddRules(user.id).then((rs) => { if (alive && rs.length) onDone(!premium); });
    if (!picked) listAllParticipatedWorks(user.id).then((ws) => { if (!alive) return; if (ws.length) setWorks(ws); else onDone(false); }).catch(() => { if (alive) onDone(false); });
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const colors = useMemo(() => buildWorkColorMap(works ?? []), [works]);
  const d = useMemo(() => blankDraft({ ...(works?.length === 1 ? { works: [works[0].id] } : { allWorks: true }), ...what }), [works, what]);
  const pool = useMemo(() => poolOf(events ?? [], works ?? [], user?.id, isHidden), [events, works, user?.id, isHidden]);
  const inWorks = useMemo(() => eventsInWorks(pool, d, today), [pool, d, today]);
  const matches = useMemo(() => { const [rule] = toRules(d); return pool.filter((e) => matchesRule(rule, e, today)); }, [pool, d, today]);
  const color = d.works.length ? colors.get(d.works[0]) : undefined;

  const start = async () => {
    if (!user || !works || saving) return;
    haptic.select();
    setSaving(true);
    const saved = await Promise.race([
      saveAutoAddRule(user.id, toRules(d)[0], 'add').catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), SAVE_WAIT_MS)),
    ]);
    // 予定がまだ読めていないときは、おまかせの画面に任せる（候補が無ければ、そこから探すへ回る）
    onDone(!!saved && !premium && (events === null || matches.length > 0));
  };

  return (
    <div className="fixed inset-0 z-[300] max-w-app mx-auto" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="absolute inset-x-0 top-0 px-4" style={{ bottom: 'calc(max(40px, var(--sab)) + 68px)', paddingTop: 'max(16px, calc(var(--sat) + 8px))', overflowY: 'scroll', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>
        {!works || !events ? <SkeletonList count={4} /> : (
          <div className="pb-6">
            <Sentence d={d} page="what" color={color} works={d.works.map((id) => works.find((w) => w.id === id)?.name ?? '作品')} matches={matches} ready />
            {/* 何も選んでいなければ「ぜんぶ」に戻す */}
            <WhatPage d={d} color={color} inWorks={inWorks} kindsOnly
              set={(p) => setWhat(() => { const n = { whole: d.whole, categories: d.categories, ...p }; return hasWhat({ ...d, ...n }) ? { whole: n.whole, categories: n.categories } : { whole: 'all', categories: [] }; })} />
          </div>
        )}
      </div>
      <div className="absolute inset-x-0 bottom-0 px-8 pt-4" style={{ paddingBottom: 'max(40px, var(--sab))', backgroundColor: 'var(--bg-primary)' }}>
        <button onClick={() => void start()} disabled={!user || !works || saving}
          className="w-full py-3.5 rounded-full text-[15px] font-bold pressable disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          はじめる
        </button>
      </div>
    </div>
  );
}
