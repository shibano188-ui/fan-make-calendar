import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { listAllParticipatedWorks, type Work } from '../lib/api';
import { listAutoAddRules, saveAutoAddRule } from '../lib/autoAdd';
import { eventCategories, matchesRule } from '../lib/autoAddMatch';
import { loadExploreRange } from '../lib/onboardingPreload';
import { displayImageUrls, optimizedImage } from '../lib/image';
import { buildWorkColorMap } from '../lib/workColors';
import { inPickOrder, loadTourCards, patchTourCards } from '../lib/tourCards';
import { logMoment } from '../lib/screenLog';
import { usePremium } from '../lib/premium';
import { FEATURE_PREMIUM } from '../lib/constants';
import { haptic } from '../lib/haptics';
import { todayStr } from '../design/tokens';
import { useAuth } from '../contexts/AuthContext';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { SkeletonList } from './ui/Skeleton';
import TrayIcon from './nav/TrayIcon';
import TourBubble, { Spotlight, useRect } from './TourBubble';
import { CrownBadge, tintOf } from './autoadd/parts';
import { Sentence, WhatPage } from './autoadd/RuleEditor';
import { buildRuleDeck } from './autoadd/tourDeck';
import { blankDraft, eventsInWorks, hasWhat, poolOf, toRules } from './autoadd/ruleDraft';
import type { CalendarEvent } from '../types';

// 最初の案内: 作品を選んだすぐあとに、おまかせの条件を1つ決める（2026-12-28。作品選び → ここ → カード）。
//   ・聞くのは「何を」だけ。ふつうの条件のページ（autoadd/RuleEditor）と同じ部品で、選ばなければ「ぜんぶ」
//   ・初めに吹き出しを1つ（2026-12-29 柴野「唐突だから、これから何するのかをガイドしつつ」）
//   ・作品を2つ以上選んだ人は、上の札でどの作品の条件にするかを選ぶ。無料の条件は1つなので、札の終わりの「ほかの作品も」は
//     プレミアムの案内へ（戻ると続きから）
//   ・保存できなくても止めない（6秒で先へ）

/** これより待たせるなら、保存を待たずに先へ進む */
const SAVE_WAIT_MS = 6000;
/** 予定が読めないとき、種類の数を待つのはここまで */
const EVENTS_WAIT_MS = 6000;

export default function OnboardingRule({ picked, events: ready, onDone }: {
  /** 作品選びで選んだ作品（選んだ順）と、読み終えていた予定。途中で開き直したときは無い（読み直す） */
  picked: Work[] | null;
  events: CalendarEvent[] | null;
  onDone: () => void;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const premium = usePremium();
  const { isHidden } = useHiddenContent(user?.id);
  const today = todayStr();
  const [saved, setSaved] = useState(loadTourCards);
  const patch = (p: Parameters<typeof patchTourCards>[0]) => setSaved(patchTourCards(p));
  const [works, setWorks] = useState<Work[] | null>(picked);
  const [events, setEvents] = useState<CalendarEvent[] | null>(ready);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (ready) return;
    let alive = true;
    void loadExploreRange().then((es) => { if (alive) setEvents(es); });
    const t = setTimeout(() => { if (alive) setEvents((es) => es ?? []); }, EVENTS_WAIT_MS);
    return () => { alive = false; clearTimeout(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!user) return;
    let alive = true;
    // もう条件がある人（保存したところで閉じた・前から使っている）には聞かない
    void listAutoAddRules(user.id).then((rs) => { if (!alive || !rs.length) return; patchTourCards({ rule: rs[0].rule, ruleSaved: true }); onDone(); }).catch(() => {});
    if (!picked) listAllParticipatedWorks(user.id).then((ws) => { if (alive) { if (ws.length) setWorks(inPickOrder(ws, saved.works)); else onDone(); } }).catch(() => { if (alive) onDone(); });
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const colors = useMemo(() => buildWorkColorMap(works ?? []), [works]);
  const work = works?.find((w) => w.id === saved.draft?.work) ?? works?.[0];
  const d = useMemo(() => blankDraft({ works: work ? [work.id] : [], whole: saved.draft ? saved.draft.whole : 'all', categories: saved.draft?.categories ?? [] }), [work, saved.draft]);
  const rule = useMemo(() => toRules(d)[0], [d]);
  const pool = useMemo(() => poolOf(events ?? [], works ?? [], user?.id, isHidden), [events, works, user?.id, isHidden]);
  const inWorks = useMemo(() => eventsInWorks(pool, d, today), [pool, d, today]);
  const matches = useMemo(() => pool.filter((e) => matchesRule(rule, e, today)), [pool, rule, today]);
  const color = work && colors.get(work.id);

  // 次に出るカードの絵を先に読んでおく
  useEffect(() => {
    if (!pool.length || !works) return;
    const t = setTimeout(() => {
      for (const e of buildRuleDeck(pool, works, rule, new Set(), today).list.slice(0, 2)) {
        const src = displayImageUrls(e.imageUrl, e.authorId)[0];
        if (src) { const im = new Image(); im.src = optimizedImage(src, 828); }
      }
    }, 300);
    return () => clearTimeout(t);
  }, [pool, works, rule, today]);

  const pickWork = (id: string) => {
    if (id === work?.id) return;
    haptic.select();
    // 選んだ種類は、その作品にもある物だけ持っていく
    const have = new Set(pool.filter((e) => e.workId === id).flatMap((e) => eventCategories(e.category)));
    const categories = d.categories.filter((c) => have.has(c));
    patch({ draft: { work: id, whole: d.categories.length && !categories.length ? 'all' : d.whole, categories } });
  };

  const start = async () => {
    if (!user || !work || saving) return;
    haptic.select();
    setSaving(true);
    patchTourCards({ rule, ruleSaved: false });
    await Promise.race([
      // 待ちきれずに先へ進んだあとで保存できたときも、覚え書きには残す
      saveAutoAddRule(user.id, rule, 'add').then((r) => { if (r) patchTourCards({ ruleSaved: true }); }).catch(() => {}),
      new Promise<void>((r) => setTimeout(r, SAVE_WAIT_MS)),
    ]);
    onDone();
  };

  const loaded = !!works && !!events;
  // 吹き出しは「次へ」を置かず、どこかを押したら閉じる（2027-01-02。種類を選ぶ・「はじめる」は、押した事もそのまま効く）。表を送った時も
  const closeGuide = () => { if (loaded && !saved.ruleGuided) patch({ ruleGuided: true }); };
  const barRef = useRef<HTMLDivElement>(null);
  return (
    <div className="fixed inset-0 z-[300] max-w-app mx-auto" style={{ backgroundColor: 'var(--bg-primary)' }} onClickCapture={closeGuide}>
      <div onScroll={closeGuide} className="absolute inset-x-0 top-0 px-4" style={{ bottom: 'calc(max(40px, var(--sab)) + 68px)', paddingTop: 'max(16px, calc(var(--sat) + 8px))', overflowY: 'scroll', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>
        {!loaded ? <SkeletonList count={4} /> : (
          <div className="pb-6">
            {works.length > 1 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {works.map((w) => {
                  const on = w.id === work?.id, c = colors.get(w.id);
                  return (
                    <button key={w.id} onClick={() => pickWork(w.id)} aria-pressed={on}
                      className="pressable max-w-full h-9 px-3.5 rounded-full flex items-center gap-2 text-[13px] font-bold"
                      style={on ? { backgroundColor: tintOf(c), boxShadow: `inset 0 0 0 1.5px ${c ?? 'var(--label-primary)'}` } : { boxShadow: 'inset 0 0 0 1px var(--border-default)', color: 'var(--label-secondary)' }}>
                      <i className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: c }} /><span className="truncate">{w.name}</span>
                    </button>
                  );
                })}
                {!premium && FEATURE_PREMIUM && (
                  <button onClick={() => { logMoment('/tour/rule/premium'); navigate('/premium?from=autoAdd'); }}
                    className="pressable h-9 px-1.5 flex items-center gap-1.5 text-[13px] font-bold">
                    <CrownBadge size={20} />ほかの作品も
                  </button>
                )}
              </div>
            )}
            <Sentence d={d} page="what" color={color} works={work ? [work.name] : []} matches={matches} ready />
            <div data-tour="rule-what">
              {/* 何も選んでいなければ「ぜんぶ」に戻す */}
              <WhatPage d={d} color={color} inWorks={inWorks} kindsOnly
                set={(p) => { if (!work) return; const n = { whole: d.whole, categories: d.categories, ...p }; patch({ draft: { work: work.id, ...(hasWhat({ ...d, ...n }) ? { whole: n.whole, categories: n.categories } : { whole: 'all' as const, categories: [] }) } }); }} />
            </div>
          </div>
        )}
      </div>
      <div ref={barRef} className="absolute inset-x-0 bottom-0 px-8 pt-4" style={{ paddingBottom: 'max(40px, var(--sab))', backgroundColor: 'var(--bg-primary)' }}>
        <button onClick={() => void start()} disabled={!user || !work || saving}
          className="w-full py-3.5 rounded-full text-[15px] font-bold pressable disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          はじめる
        </button>
      </div>
      {loaded && !saved.ruleGuided && <Guide bar={barRef} />}
    </div>
  );
}

/** 初めの吹き出し。「何を」の表を明るく残して、その下から指す。暗くするのは「はじめる」の帯より上だけ（すぐ始められる） */
function Guide({ bar }: { bar: RefObject<HTMLDivElement | null> }) {
  const table = useRect(useCallback(() => document.querySelector('[data-tour="rule-what"]'), []));
  const start = useRect(useCallback(() => bar.current, [bar]));
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => { setH(ref.current?.offsetHeight ?? 0); }, []);
  const ready = table && start;
  const top = ready ? table.top - 10 : 0;
  const bottom = ready ? Math.min(table.top + table.height + 4, start.top - h - 24) : 0;
  return (
    <div className="fixed inset-x-0 top-0 z-10 overflow-hidden pointer-events-none" style={{ height: start ? start.top : '100%', animation: 'fadeIn .2s ease both' }}>
      {ready ? <Spotlight hole={{ top, left: table.left - 8, width: table.width + 16, height: bottom - top }} /> : <div className="absolute inset-0 pointer-events-auto" />}
      <div ref={ref} className="absolute inset-x-0 max-w-app mx-auto px-4" style={{ top: bottom + 12, visibility: ready ? undefined : 'hidden' }}>
        {/* 3行目は、種類を絞ると他がもう見られないと思わせないため */}
        <TourBubble icon={TrayIcon} title="好きな種類を選ぶだけ" arrow="up"
          body={<>合う予定が届きます<span className="block">ほかの予定も <Search size={13} role="img" aria-label="探す" aria-hidden={false} className="inline-block align-[-2px]" /> でいつでも探せます</span></>} />
      </div>
    </div>
  );
}
