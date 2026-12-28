import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { listAllParticipatedWorks, type Work } from '../lib/api';
import { listAutoAddRules, saveAutoAddRule } from '../lib/autoAdd';
import { matchesRule } from '../lib/autoAddMatch';
import { isBirthdayEvent } from '../lib/birthday';
import { loadExploreRange } from '../lib/onboardingPreload';
import { buildWorkColorMap } from '../lib/workColors';
import { useBackToClose } from '../lib/backStack';
import { logMoment } from '../lib/screenLog';
import { usePremium } from '../lib/premium';
import { FEATURE_PREMIUM } from '../lib/constants';
import { haptic } from '../lib/haptics';
import { todayStr } from '../design/tokens';
import { useAuth } from '../contexts/AuthContext';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { SkeletonList } from './ui/Skeleton';
import TrayIcon from './nav/TrayIcon';
import { CrownBadge, RuleSentence, Thumb } from './autoadd/parts';
import { Sentence, WhatPage } from './autoadd/RuleEditor';
import { draftFromLikes } from './autoadd/tourDeck';
import { inPickOrder, loadTourCards } from '../lib/tourCards';
import { eventsInWorks, hasWhat, poolOf, toRules, type RuleDraft } from './autoadd/ruleDraft';
import type { CalendarEvent } from '../types';

// 最初の案内: カード（OnboardingCards）に付けた ♡ から、おまかせの条件を1つ作って見せる1枚（2026-12-28）。
//   ・前は「何を」の表を先に選ばせていて、何のためか分からなかった（柴野「おまかせが急に始まるので困惑しそう」）。
//     先に ♡ してもらい、その結果を条件として見せる。直したい人だけ「変える」で表を開く
//   ・作品を2つ以上選んだ人には「ほかの作品も」（無料の条件は1つなので、押すとプレミアムの案内へ。戻るとここから）
//   ・保存できなくても止めない（6秒で先へ）

/** これより待たせるなら、保存を待たずに先へ進む */
const SAVE_WAIT_MS = 6000;
/** 予定が読めないとき、♡ の中身を待つのはここまで */
const EVENTS_WAIT_MS = 6000;

export default function OnboardingRule({ picked, events: ready, onDone }: {
  /** 作品選びで選んだ作品（選んだ順）と、読み終えていた予定。途中で開き直したときは無い（読み直す） */
  picked: Work[] | null;
  events: CalendarEvent[] | null;
  /** 次へ。カレンダーで見せる1件を選べるように、読んだ予定も渡す */
  onDone: (events: CalendarEvent[] | null) => void;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const premium = usePremium();
  const { isHidden } = useHiddenContent(user?.id);
  const today = todayStr();
  const [saved] = useState(loadTourCards);
  const [works, setWorks] = useState<Work[] | null>(picked);
  const [events, setEvents] = useState<CalendarEvent[] | null>(ready);
  // 「変える」で選び直した種類（作品は ♡ から決まる）
  const [what, setWhat] = useState<Pick<RuleDraft, 'whole' | 'categories'> | null>(null);
  const [editing, setEditing] = useState(false);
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
    void listAutoAddRules(user.id).then((rs) => { if (alive && rs.length) onDone(events); });
    if (!picked) listAllParticipatedWorks(user.id).then((ws) => { if (!alive) return; if (ws.length) setWorks(inPickOrder(ws, saved.works)); else onDone(events); }).catch(() => { if (alive) onDone(events); });
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useBackToClose(editing, () => setEditing(false));

  const colors = useMemo(() => buildWorkColorMap(works ?? []), [works]);
  // ♡ があるのに予定がまだ読めていないとき（開き直した直後）だけ、少し待つ
  const loading = !works || (!events && saved.likes.length > 0);
  const d = useMemo(() => {
    const byId = new Map((events ?? []).map((e) => [e.id, e]));
    const likes = saved.likes.map((id) => byId.get(id)).filter((e): e is CalendarEvent => !!e);
    return { ...draftFromLikes(likes, works ?? []), ...what };
  }, [events, works, saved, what]);
  const rule = useMemo(() => toRules(d)[0], [d]);
  const pool = useMemo(() => poolOf(events ?? [], works ?? [], user?.id, isHidden), [events, works, user?.id, isHidden]);
  const inWorks = useMemo(() => eventsInWorks(pool, d, today), [pool, d, today]);
  const matches = useMemo(() => pool.filter((e) => matchesRule(rule, e, today)), [pool, rule, today]);
  const color = d.works.length ? colors.get(d.works[0]) : undefined;
  const name = works?.find((w) => w.id === rule.workId)?.name ?? null;
  const others = (works ?? []).filter((w) => w.id !== rule.workId);
  // 届く様子の見本。まだカードで見ていない予定があれば、そちらで。誕生日は「新しく出る」物ではないので使わない
  const samples = matches.filter((e) => !isBirthdayEvent(e));
  const sample = samples.find((e) => !saved.done.includes(e.id)) ?? samples[0];

  const start = async () => {
    if (!user || loading || saving) return;
    haptic.select();
    setSaving(true);
    await Promise.race([
      saveAutoAddRule(user.id, rule, 'add').catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), SAVE_WAIT_MS)),
    ]);
    onDone(events);
  };
  const button = (
    <button onClick={() => void start()} disabled={!user || loading || saving}
      className="w-full py-3.5 rounded-full text-[15px] font-bold pressable disabled:opacity-60"
      style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
      はじめる
    </button>
  );
  const page = { backgroundColor: 'var(--bg-primary)' };

  if (editing) {
    return (
      <div className="fixed inset-0 z-[300] max-w-app mx-auto" style={page}>
        <div className="absolute inset-x-0 top-0 z-10 px-2" style={{ paddingTop: 'calc(var(--sat) + 6px)' }}>
          <button onClick={() => { haptic.select(); setEditing(false); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
        </div>
        <div className="absolute inset-x-0 px-4" style={{ top: 'calc(var(--sat) + 48px)', bottom: 'calc(max(40px, var(--sab)) + 68px)', overflowY: 'scroll', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>
          {!events ? <SkeletonList count={4} /> : (
            <div className="pb-6">
              <Sentence d={d} page="what" color={color} works={name ? [name] : []} matches={matches} ready />
              {/* 何も選んでいなければ「ぜんぶ」に戻す */}
              <WhatPage d={d} color={color} inWorks={inWorks} kindsOnly
                set={(p) => { const n = { whole: d.whole, categories: d.categories, ...p }; setWhat(hasWhat({ ...d, ...n }) ? { whole: n.whole, categories: n.categories } : { whole: 'all', categories: [] }); }} />
            </div>
          )}
        </div>
        <div className="absolute inset-x-0 bottom-0 px-8 pt-4" style={{ ...page, paddingBottom: 'max(40px, var(--sab))' }}>{button}</div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[300] max-w-app mx-auto flex flex-col px-8" style={{ ...page, paddingTop: 'max(24px, calc(var(--sat) + 16px))', paddingBottom: 'max(40px, var(--sab))', animation: 'fadeIn .2s ease both' }}>
      {!loading && (
        <div className="flex-1 min-h-0 flex flex-col justify-center text-center" style={{ animation: 'introText .42s cubic-bezier(0.32,0.72,0,1) both' }}>
          <RuleSentence rule={rule} workName={name} className="text-[26px] font-extrabold" />
          <p className="mt-2.5 text-[15px] text-label-secondary">{premium ? '新しく出たら、カレンダーに入ります' : '新しく出たら、ここに届きます'}</p>
          <Arrival sample={sample} name={name} color={color} />
          <button onClick={() => { haptic.select(); logMoment('/tour/offer/change'); setEditing(true); }}
            className="pressable tap-44 mt-4 mx-auto h-9 px-4 text-[13px] font-bold text-label-secondary underline underline-offset-4">変える</button>
        </div>
      )}
      <div className="mt-auto flex-shrink-0">
        {button}
        {!loading && !premium && FEATURE_PREMIUM && others.length > 0 && (
          <button onClick={() => { haptic.select(); logMoment('/tour/offer/premium'); navigate('/premium?from=autoAdd'); }}
            className="pressable w-full mt-4 pt-3.5 flex items-center gap-3 text-left border-t border-subtle">
            <CrownBadge size={28} />
            <span className="flex-1 min-w-0">
              <span className="block text-[15px] font-bold leading-snug">ほかの作品も</span>
              <span className="block mt-0.5 text-[13px] text-label-secondary truncate">{others.map((w) => w.name).join('・')}</span>
            </span>
            <ChevronRight size={18} className="text-label-tertiary flex-shrink-0" />
          </button>
        )}
      </div>
    </div>
  );
}

/** おまかせに、予定が1つ届く様子。1度すべり込んだら止まる */
function Arrival({ sample, name, color }: { sample?: CalendarEvent; name: string | null; color?: string }) {
  return (
    <div aria-hidden className="mt-7 rounded-[20px] px-3.5 pt-3 pb-3.5 text-left overflow-hidden" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
      <span className="flex items-center gap-1.5 text-[13px] font-bold"><TrayIcon size={18} />おまかせ</span>
      <span className="mt-2.5 flex items-center gap-3 rounded-[14px] p-2.5" style={{ backgroundColor: 'var(--bg-secondary)', animation: 'tourArrive .6s cubic-bezier(0.32,0.72,0,1) .55s both' }}>
        {sample ? <Thumb e={sample} size={52} radius={12} /> : <span className="w-[52px] h-[52px] rounded-[12px] flex-shrink-0" style={{ backgroundColor: `color-mix(in srgb, ${color ?? 'var(--accent-color)'} 20%, var(--bg-primary))` }} />}
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2">
            <span className="flex-1 min-w-0 text-[13px] text-label-secondary truncate">{name}</span>
            <span className="flex-shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold" style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }}>新着</span>
          </span>
          {sample && <span className="block mt-0.5 text-[15px] font-bold leading-snug truncate">{sample.title}</span>}
        </span>
      </span>
    </div>
  );
}
