import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../ui/Toast';
import { FEATURE_PREMIUM } from '../../lib/constants';
import { haptic } from '../../lib/haptics';
import { getLike } from '../../lib/likeStore';
import { canExclude, excludeFromRule, listAutoAddHistory, saveAutoAddRule, setAutoAddRuleEnabled, type SavedRule } from '../../lib/autoAdd';
import { ASK_AFTER, askedOf, dirKey, findAsk, listDecided, markAsked, streakOf, type AskDir, type LearnEntry } from '../../lib/autoAddLearn';
import type { CalendarEvent } from '../../types';
import { CrownBadge, UndoPill } from './parts';
import { draftFromRule, namesFor } from './ruleDraft';

// 続けて外した種類・名前を、次から入れないかを聞く1行（2026-12-28 柴野）。おまかせの画面の、条件の一覧の上にだけ出す。
//   プレミアム … 自動で入った予定を同じ向きで3回続けて外したら聞く。「このまま」なら、そこからまた3回続けて外すまで聞かない（端末に覚える）
//   無料 … 候補のカードを同じ向きで3回続けてスキップしたら、王冠つきで1回だけ見せる（押すとプレミアムの案内）

type Ask = { rule: SavedRule; dir: AskDir; entries: LearnEntry[] };

export default function NextTimeAsk({ userId, premium, rules, events, likedIds, decided, workName, onSaved, onPremium, children }: {
  userId: string; premium: boolean;
  /** 効いている条件 */
  rules: SavedRule[];
  /** 読んだ予定ぜんぶ（キャラの名前を拾う） */
  events: CalendarEvent[];
  likedIds: Set<string> | null;
  /** 候補のカードで決めた数（変わったら数え直す） */
  decided: number;
  workName: (id: string | null) => string | null;
  onSaved: (saved: SavedRule[]) => void;
  onPremium: () => void;
  /** この行が出ていない間、同じ場所に出す物 */
  children?: React.ReactNode;
}) {
  const toast = useToast();
  const [history, setHistory] = useState<LearnEntry[]>([]);
  const [busy, setBusy] = useState(false);
  // 1度開いて聞くのは1つだけ。答えたら、次に開くまで出さない
  const [answered, setAnswered] = useState(false);
  const [shown, setShown] = useState<{ ruleId: string; dir: AskDir } | null>(null);

  useEffect(() => {
    if (!premium) return;
    let alive = true;
    listAutoAddHistory(userId).then((h) => { if (alive) setHistory(h); }).catch(() => {});
    return () => { alive = false; };
  }, [userId, premium]);

  const ask = useMemo<Ask | null>(() => {
    if (answered) return null;
    for (const rule of rules) {
      if (premium && rule.mode !== 'add') continue;
      // この画面で外した・戻した分もすぐ数える
      // 入ったばかりの人は、無料の間に候補のカードで決めた分も数える（王冠の行から入って、そのまま「入れない」を押せるように）
      const entries = !premium ? listDecided()
        : [...history.filter((h) => h.ruleId === rule.id), ...(rule === rules[0] ? listDecided().filter((h) => (!rule.rule.workId || h.workId === rule.rule.workId) && !history.some((x) => x.id === h.id)) : [])]
          .map((h) => ({ ...h, kept: getLike(h.id)?.liked ?? h.kept }));
      if (!premium && shown) {
        if (shown.ruleId !== rule.id) continue;
        return streakOf(rule.rule, shown.dir, entries) >= ASK_AFTER ? { rule, dir: shown.dir, entries } : null;
      }
      if (entries.length < ASK_AFTER) continue;
      const asked = askedOf(premium ? 'ask' : 'skip', rule.id);
      const dir = findAsk(rule.rule, entries, {
        names: namesFor(events, entries, draftFromRule(rule.rule, rule.mode)).map((x) => x.name),
        canExclude: canExclude(), allowOff: premium, asked: premium ? [] : asked.dirs, since: [rule.updatedAt, asked.after],
      });
      if (dir) return { rule, dir, entries };
    }
    return null;
  }, [answered, rules, premium, history, events, likedIds, decided, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  // 無料の人には、同じ向きで1回だけ。小さい画面では下に隠れているので、目に入ってから覚える
  const crownRow = useRef<HTMLButtonElement>(null);
  const crownKey = !premium && ask ? `${ask.rule.id}|${dirKey(ask.dir)}` : '';
  useEffect(() => {
    if (!crownKey || !ask || !crownRow.current) return;
    setShown({ ruleId: ask.rule.id, dir: ask.dir });
    // 下のタブに隠れている分は見えていない
    const io = new IntersectionObserver(([x]) => { if (!x.isIntersecting) return; io.disconnect(); markAsked('skip', ask.rule.id, ask.dir, ask.entries); }, { rootMargin: '0px 0px -84px 0px', threshold: 0.6 });
    io.observe(crownRow.current);
    return () => io.disconnect();
  }, [crownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ask || (!premium && !FEATURE_PREMIUM)) return <>{children}</>;
  const { rule, dir } = ask;

  if (!premium) {
    return (
      <button ref={crownRow} onClick={onPremium} className="pressable w-full mt-5 min-h-[52px] flex items-center gap-2 text-left border-y border-subtle" style={{ animation: 'fadeIn 0.18s ease-out' }}>
        <span className="flex-1 min-w-0 text-[15px] leading-snug"><b>{dir.value}</b>を、次から出さない</span>
        <CrownBadge />
      </button>
    );
  }

  const onStop = async () => {
    if (busy) return;
    haptic.select();
    setBusy(true);
    const saved = await excludeFromRule(rule, dir).catch(() => null);
    setBusy(false);
    if (!saved) { toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
    setAnswered(true);
    onSaved([saved]);
    // 押し間違えた時に、その場で取り消せるように
    toast('保存しました', 'success', { label: '戻す', onClick: () => {
      const back = saved.enabled === false && rule.enabled !== false
        ? setAutoAddRuleEnabled(rule.id, true).then((ok) => (ok ? rule : null))
        : saveAutoAddRule(userId, rule.rule, rule.mode, rule.id);
      void back.catch(() => null).then((r) => { if (r) onSaved([r]); else toast('変更できませんでした。時間をおいてお試しください', 'error'); });
    } });
  };
  const onKeep = () => { haptic.select(); markAsked('ask', rule.id, dir, ask.entries); setAnswered(true); };
  const pill = 'pressable tap-44 flex-shrink-0 h-9 px-3.5 rounded-full text-[13px] font-bold disabled:opacity-50';
  return (
    <div className="mt-5 py-2.5 min-h-[52px] flex items-center gap-2 border-y border-subtle" style={{ animation: 'fadeIn 0.18s ease-out' }}>
      <p className="flex-1 min-w-0 text-[15px] leading-snug">
        {/* 条件が2つ以上あるときは、どれの話か */}
        {rules.length > 1 && <span className="block truncate text-[13px] text-label-secondary">{workName(rule.rule.workId) ?? 'フォロー中の作品'}</span>}
        <span className="inline-block"><b>{dir.value}</b>は、</span><span className="inline-block">次から入れない？</span>
      </p>
      <button onClick={onKeep} disabled={busy} className={pill} style={{ backgroundColor: 'var(--fill-tertiary)' }}>このまま</button>
      <button onClick={() => void onStop()} disabled={busy} className={pill} style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }}>入れない</button>
    </div>
  );
}

/** 条件を直す画面に出す、外した種類・名前。「戻す」でまた入る */
export function ExcludedRows({ names, onBack }: { names?: string[]; onBack: (name: string) => void }) {
  if (!names?.length) return null;
  return (
    <div className="mt-4">
      <p className="mb-1 text-[13px] font-bold text-label-secondary">入れない</p>
      {names.map((n) => (
        <div key={n} className="flex items-center gap-2 min-h-[48px] border-b border-subtle">
          <span className="flex-1 min-w-0 text-[15px] font-bold break-words">{n}</span>
          <UndoPill onClick={() => { haptic.select(); onBack(n); }} />
        </div>
      ))}
    </div>
  );
}
