import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUp, Bell, CalendarDays, Check, ChevronDown, ChevronRight, Heart, Plus, Trash2, X } from 'lucide-react';
import { saveAutoAddRule, saveAutoAddDraft, likeMany, ruleFromText, type AutoAddMode, type SavedRule } from '../../lib/autoAdd';
import { AUTO_ADD_MAX_KEYWORDS, AUTO_ADD_MAX_KEYWORD_LENGTH, matchesRule, normPrefecture } from '../../lib/autoAddMatch';
import { GOODS_SHAPES } from '../item/goodsShapes';
import GoodsShape from '../item/GoodsShape';
import Toggle from '../ui/Toggle';
import Chip from '../ui/Chip';
import LineLoader from '../ui/LineLoader';
import { useToast } from '../ui/Toast';
import { useBackToClose } from '../../lib/backStack';
import { setStoryAdsSuppressed } from '../../lib/adSuppress';
import { logMoment } from '../../lib/screenLog';
import { useTyping } from '../../hooks/useTyping';
import { FEATURE_PREMIUM } from '../../lib/constants';
import { haptic } from '../../lib/haptics';
import type { Work } from '../../lib/api';
import type { CalendarEvent } from '../../types';
import { CrownBadge, RuleSentence, RuleThumb, Thumb, howText, inkOf, tailText, tintOf } from './parts';
import { AREAS } from './areas';
import { ExcludedRows } from './NextTimeAsk';
import { blankDraft, countKinds, draftFromRule, eventsInWorks, hasWhat, hasWork, namesFor, pagesOf, toRules, EVENT_CHOICES, GOODS_CHOICES, type EditorPage, type RuleDraft } from './ruleDraft';

// 条件を追加・直す所（2026-12-28 作り直し）。1ページに問いは1つ:
//   どの作品 → 何を →（グッズなら）だれの →（イベントなら）どこで → 入れ方 → はじめました（会員だけ）
// 上に「◯◯ の アクスタ・缶バッジ」の文が、選ぶたびに出来ていく。文の中を押すと、そのページへ戻れる。
// 前は全部の項目が1画面に並んでいて、何から選べばよいか分からなかった（柴野「条件を選ぶ所が複雑」）。
// 無料の人の2つ目の条件・「自動で入れる」は、選んだ内容を覚えてからプレミアムの案内へ（戻ると続きから）

/** 「今ある◯件も入れる」の上限（広い条件で何百件も入らないように） */
const ADD_NOW_MAX = 50;
const cardRadius = 'rounded-[18px]';

export default function RuleEditor({ start, page: startPage, works, colors, events, pool, likedIds, today, userId, premium, atLimit, onClose, onSaved, onLiked, onDelete, onPremium }: {
  start: RuleDraft; page: EditorPage;
  works: Work[]; colors: Map<string, string>;
  /** 読んだ予定ぜんぶ（名前を拾う）と、条件に当たりうる予定 */
  events: CalendarEvent[]; pool: CalendarEvent[];
  likedIds: Set<string>; today: string; userId: string; premium: boolean;
  /** 無料の人が2つ目を作ろうとしている（はじめる所でプレミアムの案内へ） */
  atLimit: (d: RuleDraft) => boolean;
  /** started: 新しい条件をはじめたあとに閉じた */
  onClose: (started: boolean) => void;
  onSaved: (saved: SavedRule[]) => void;
  onLiked: (added: CalendarEvent[]) => void;
  onDelete?: () => void;
  onPremium: () => void;
}) {
  const toast = useToast();
  const [d, setD] = useState<RuleDraft>(start);
  const [page, setPage] = useState<EditorPage>(startPage);
  const [dir, setDir] = useState<'fwd' | 'bwd'>('fwd');
  const [multi, setMulti] = useState(false);
  /** 今回の始まりのページ（ここで戻ると閉じる） */
  const [root, setRoot] = useState<EditorPage>(startPage);
  /** 「ほかの作品の ◯◯」で並べない作品（もうはじめた物） */
  const [skip, setSkip] = useState<string[]>([]);
  const [made, setMade] = useState<SavedRule[]>([]);
  const [addNow, setAddNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const typing = useTyping();
  const scroller = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<RuleDraft>) => setD((x) => ({ ...x, ...patch }));

  const pages = pagesOf(d);
  const rules = useMemo(() => toRules(d), [d]);
  const ready = hasWork(d) && hasWhat(d);
  const overLimit = !d.id && atLimit(d);
  const matches = useMemo(() => (ready ? pool.filter((e) => rules.some((r) => matchesRule(r, e, today))) : []), [pool, rules, today, ready]);
  const toAdd = useMemo(() => matches.filter((e) => !likedIds.has(e.id)), [matches, likedIds]);
  const inWorks = useMemo(() => eventsInWorks(pool, d, today), [pool, d.allWorks, d.works, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const color = !d.allWorks && d.works.length === 1 ? colors.get(d.works[0]) : undefined;
  const nameOf = (id: string | null) => (id ? works.find((w) => w.id === id)?.name ?? '作品' : null);

  // 開いている間はバナーを伏せ、下の画面がスクロールしないようにする
  useEffect(() => {
    setStoryAdsSuppressed(true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { setStoryAdsSuppressed(false); document.body.style.overflow = prev; };
  }, []);

  const go = (to: EditorPage) => {
    const order: EditorPage[] = ['work', 'what', 'who', 'where', 'how', 'done'];
    setDir(order.indexOf(to) < order.indexOf(page) ? 'bwd' : 'fwd');
    setPage(to);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  /** 開いたページより前には戻らず閉じる（条件を直すときは「何を」から始まる） */
  const back = () => {
    const at = pages.indexOf(page);
    if (page === 'done' || at <= 0 || page === root) onClose(made.length > 0); else go(pages[at - 1]);
  };
  useBackToClose(true, back);
  const next = () => { haptic.select(); go(pages[pages.indexOf(page) + 1] ?? 'how'); };

  // 選んだ内容を覚えて、プレミアムの案内へ。入ったあと（戻ったとき）に「入れ方」から続けられる
  const toPremium = (mode: AutoAddMode = 'add') => {
    haptic.select();
    logMoment('/gate/autoAdd');
    if (!d.id && ready) saveAutoAddDraft(rules[0], mode);
    onPremium();
  };

  const save = async () => {
    if (saving || !ready) return;
    if (overLimit) { toPremium(); return; }
    haptic.select();
    setSaving(true);
    try {
      const saved: SavedRule[] = [];
      for (const r of rules) {
        // 無料の人の新しい条件は「自動で入れる」で保存する（今は候補に並ぶだけ。プレミアムに入った時点から自動で入り始める）。
        // 前からある条件を直すときは、入れ方はそのまま（プレミアムだった頃の「候補だけ知らせる」を変えない）
        const s = await saveAutoAddRule(userId, r, premium ? d.mode : d.id ? start.mode : 'add', d.id).catch(() => null);
        if (!s) break;
        saved.push(s);
        if (premium && addNow) {
          const now = toAdd.filter((e) => matchesRule(r, e, today));
          if (now.length && await likeMany(userId, now.map((e) => e.id), s.id).catch(() => 0)) onLiked(now);
          else if (now.length) toast('今ある予定は入れられませんでした', 'error');
        }
      }
      if (!saved.length) { toast('登録できませんでした。時間をおいてお試しください', 'error'); return; }
      if (saved.length < rules.length) toast('登録できなかった作品があります', 'error');
      saveAutoAddDraft(null);
      haptic.success();
      onSaved(saved);
      if (d.id) { toast('保存しました'); onClose(false); return; }
      // 無料の人は条件が1つまでで、ここで続けて足す物が無い。候補の並ぶ所へすぐ戻す（「これではじめる」と同じ形）
      if (!premium) { toast('はじめました'); onClose(true); return; }
      setMade(saved);
      go('done');
    } finally {
      setSaving(false);
    }
  };

  /** はじめたあとの「もう1つ追加」 */
  const again = (patch: Partial<RuleDraft>, to: EditorPage, many = false) => {
    haptic.select();
    setAddNow(false); setMulti(many); setRoot(to);
    setSkip(patch.categories || patch.whole ? made.flatMap((r) => r.rule.workId ?? []) : []);
    setD(blankDraft(patch));
    go(to);
  };

  // 「ほかの作品の◯◯」は、作品を選んだらもう決める物が無いので、そこで始められる（直したい時は上の文を押す）
  const last = page === pages[pages.length - 1] || (page === 'work' && multi && hasWhat(d));
  const crown = overLimit && FEATURE_PREMIUM ? <CrownBadge size={20} /> : null;
  const showBar = page !== 'work' || multi;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={d.id ? '条件' : '条件を追加'} className="fixed inset-0 z-[110]" style={{ backgroundColor: 'var(--bg-primary)', animation: 'fadeIn 0.18s ease-out' }}>
      <div className="relative mx-auto h-full w-full max-w-app">
        <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-1 px-2" style={{ paddingTop: 'calc(var(--sat) + 6px)', height: 'calc(var(--sat) + 54px)' }}>
          <button onClick={() => { haptic.select(); back(); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
          <span className="text-[17px] font-bold flex-1">{d.id ? '条件' : '条件を追加'}</span>
          {page !== 'done' && (
            <span aria-hidden className="flex items-center gap-1.5 px-2">
              {pages.map((p) => <i key={p} className="h-1.5 rounded-full" style={{ width: p === page ? 18 : 6, backgroundColor: p === page ? 'var(--label-primary)' : 'var(--fill-secondary)', transition: 'width .2s' }} />)}
            </span>
          )}
          {d.id && onDelete && <button onClick={onDelete} aria-label="この条件を消す" className="pressable tap-44 p-2 text-label-secondary"><Trash2 size={19} /></button>}
        </div>

        <div ref={scroller} className="absolute inset-x-0 px-4 overflow-x-hidden"
          style={{ top: 'calc(var(--sat) + 54px)', bottom: 0, overflowY: 'scroll', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain', paddingBottom: `calc(var(--sab) + ${showBar ? 104 : 32}px)` }}>
          {page === 'done' ? (
            <Done made={made} colors={colors} nameOf={nameOf} onAgain={again} />
          ) : (
            <>
              <Sentence d={d} page={page} color={color} works={d.works.map((id) => nameOf(id)!)} matches={matches} ready={ready} small={page === 'work' && !hasWork(d)} go={(p) => { haptic.select(); go(p); }} />
              <div key={page} style={{ animation: `${dir === 'fwd' ? 'omaFwd' : 'omaBwd'} 0.24s cubic-bezier(.2,.8,.2,1)` }}>
                {page === 'work' && (
                  <WorkPage d={d} works={works.filter((w) => !skip.includes(w.id))} colors={colors} pool={pool} today={today} multi={multi}
                    onAll={() => { haptic.select(); set({ allWorks: true, works: [] }); go('what'); }}
                    onPick={(id) => {
                      haptic.select();
                      if (multi) { set({ allWorks: false, works: d.works.includes(id) ? d.works.filter((x) => x !== id) : [...d.works, id] }); return; }
                      set({ allWorks: false, works: [id] });
                      go('what');
                    }}
                    onRule={(r) => { setD(draftFromRule(r, d.mode, d.id)); go('how'); }} />
                )}
                {page === 'what' && <WhatPage d={d} color={color} inWorks={inWorks} set={set} />}
                {page === 'who' && <WhoPage d={d} color={color} events={events} pool={pool} today={today} set={set} />}
                {page === 'where' && <WherePage d={d} color={color} inWorks={inWorks} today={today} set={set} />}
                {page === 'how' && (
                  <HowPage d={d} premium={premium} sample={matches[0] ?? pool[0]} toAdd={toAdd.length <= ADD_NOW_MAX ? toAdd.length : 0} addNow={addNow} onAddNow={setAddNow}
                    onMode={(m) => { haptic.select(); set({ mode: m }); }} onAuto={() => toPremium('add')} />
                )}
              </div>
            </>
          )}
        </div>

        {/* 入力中はキーボードの上に乗ってしまうので隠す */}
        {showBar && !typing && (
          <div className="absolute inset-x-0 bottom-0 z-10 px-4 pt-2.5 flex gap-2.5" style={{ backgroundColor: 'var(--bg-primary)', borderTop: '0.5px solid var(--separator)', paddingBottom: 'calc(var(--sab) + 12px)' }}>
            {page === 'done' ? <BarButton main onClick={() => { haptic.select(); onClose(true); }}>おわる</BarButton> : (
              <>
                {(last || page !== 'work') && (
                  <BarButton main={last} disabled={!ready || saving} onClick={() => void save()}>{crown}{d.id ? '保存' : last ? 'はじめる' : 'これではじめる'}</BarButton>
                )}
                {!last && <BarButton main disabled={page === 'work' ? !hasWork(d) : !hasWhat(d)} onClick={next}>つぎへ</BarButton>}
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function BarButton({ main, disabled, onClick, children }: { main?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} className="pressable flex-1 h-[52px] rounded-full inline-flex items-center justify-center gap-1.5 text-[15px] font-bold whitespace-nowrap disabled:opacity-40"
      style={main ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
      {children}
    </button>
  );
}

/** 選ぶたびに出来ていく文と、いまある予定の数。文の中を押すと、そのページへ（go が無ければ見せるだけ。最初の案内） */
export function Sentence({ d, page, color, works, matches, ready, small, note, label = '今ある予定', go }: {
  d: RuleDraft; page: EditorPage; color?: string; works: string[]; matches: CalendarEvent[]; ready: boolean; small?: boolean; go?: (p: EditorPage) => void;
  /** 2行目の右端に添える字（受注・地域などがあれば、そちらを出す） */
  note?: string;
  /** 数の前の字。matches に何を渡したかに合わせる */
  label?: string;
}) {
  const n = d.categories.length;
  const what = d.whole === 'goods' ? 'グッズ' : d.whole === 'event' ? 'イベント' : d.whole === 'all' ? (d.keywords.length ? 'ぜんぶ' : '予定ぜんぶ')
    : n > 3 ? `${d.categories.slice(0, 2).join('・')}ほか${n - 2}種類` : d.categories.join('・');
  const slot = (p: EditorPage, text: string, empty: string) => (
    <button onClick={() => go?.(p)} disabled={!go || (!text && p !== 'work' && !hasWork(d))}
      className={`inline text-left font-extrabold leading-[1.5] ${p === 'work' ? 'mr-1.5' : ''}`}
      style={{
        color: text ? 'var(--label-primary)' : 'var(--label-tertiary)',
        textDecorationLine: go ? 'underline' : 'none', textDecorationStyle: text ? 'solid' : 'dashed', textDecorationThickness: 2, textUnderlineOffset: 6,
        textDecorationColor: page === p ? (color ?? 'var(--accent-color)') : 'var(--border-default)',
      }}>{text || empty}</button>
  );
  const tail = tailText(toRules(d)[0]) || note;
  return (
    <div className={`${cardRadius} px-4 ${small ? 'py-2.5' : 'pt-3 pb-3'} mt-1`} style={{ backgroundColor: tintOf(color), transition: 'background-color .2s' }}>
      <p className="text-[20px] break-words">
        {slot('work', d.allWorks ? 'フォロー中の作品' : works.join('・'), '作品')}
        <span className="text-[15px] font-bold mr-1.5" style={{ color: inkOf(color) }}>の</span>
        {d.keywords.length > 0 && <>{slot('who', d.keywords.join('・'), '')}<span className="inline-block w-2" /></>}
        {slot('what', what, '何を')}
      </p>
      {!small && (
        <div className="flex items-center gap-2 mt-2.5 min-h-[30px] text-[13px]" style={{ color: inkOf(color) }}>
          {ready && (
            <>
              {matches.length > 0 && <span className="flex flex-shrink-0">{matches.slice(0, tail && tail !== note ? 2 : 4).map((e, i) => <span key={e.id} className="rounded-[9px]" style={{ marginLeft: i ? -6 : 0, boxShadow: '0 0 0 1.5px var(--bg-primary)' }}><Thumb e={e} size={28} radius={9} /></span>)}</span>}
              <span className="flex-shrink-0">{label} <b className="num text-[15px]" style={{ color: 'var(--label-primary)' }}>{matches.length}</b>件</span>
            </>
          )}
          {tail && hasWhat(d) && <span className="ml-auto min-w-0 truncate font-bold">{tail}</span>}
        </div>
      )}
    </div>
  );
}

function Question({ title, sub }: { title: string; sub?: string }) {
  return <h2 className="mt-5 mb-3 text-[22px] font-extrabold leading-tight">{title}{sub && <span className="ml-2 text-[13px] font-bold text-label-secondary">{sub}</span>}</h2>;
}
const Label = ({ children }: { children: ReactNode }) => <p className="mt-4 mb-2 text-[13px] font-bold text-label-secondary">{children}</p>;

/** 選ぶ札。選ぶと作品の色の薄い面になる */
function Pick({ on, color, icon, dot, count, onClick, children }: {
  on: boolean; color?: string; icon?: string; dot?: string; count?: number; onClick: () => void; children: ReactNode;
}) {
  return (
    <button onClick={onClick} aria-pressed={on} className={`pressable w-full min-w-0 min-h-[52px] ${cardRadius} flex items-center gap-2.5 px-3.5 py-2 text-left`}
      style={on
        ? { backgroundColor: tintOf(color), boxShadow: `inset 0 0 0 1.5px ${color ?? 'var(--label-primary)'}` }
        : { boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
      {dot && <i className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: dot }} />}
      {icon && GOODS_SHAPES[icon] && <GoodsShape kind={icon} style={{ width: 22, height: 22, color: on ? inkOf(color) : 'var(--label-tertiary)' }} />}
      <span className="flex-1 min-w-0 text-[15px] font-bold leading-tight break-words">{children}</span>
      {!!count && <span className="num text-[15px] font-bold flex-shrink-0" style={{ color: on ? 'var(--label-primary)' : 'var(--label-secondary)' }}>{count}</span>}
    </button>
  );
}

function Fold({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={() => { haptic.select(); onClick(); }} aria-expanded={open} className="pressable tap-44 mt-3 py-2 inline-flex items-center gap-1 text-[13px] font-bold text-label-secondary">
      {children}<ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
  );
}

function WorkPage({ d, works, colors, pool, today, multi, onAll, onPick, onRule }: {
  d: RuleDraft; works: Work[]; colors: Map<string, string>; pool: CalendarEvent[]; today: string; multi: boolean;
  onAll: () => void; onPick: (id: string) => void; onRule: (r: Exclude<Awaited<ReturnType<typeof ruleFromText>>, 'busy' | null>) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  // 種類をもう選んでいるとき（ほかの作品の ◯◯）は、その種類の数
  const count = useMemo(() => {
    const m = new Map<string, number>();
    const rule = toRules({ ...d, allWorks: true })[0];
    for (const e of pool) if (e.workId && matchesRule(rule, e, today)) m.set(e.workId, (m.get(e.workId) ?? 0) + 1);
    return m;
  }, [pool, d, today]);
  // これからの予定がある作品を先に。無い作品はその下
  const have = works.filter((w) => count.get(w.id)), none = works.filter((w) => !count.get(w.id));

  // 言葉で伝える。読み取った条件は「入れ方」のページで見せて、はじめるのは人が確かめてから
  const onTell = async () => {
    const t = text.trim();
    if (!t || thinking) return;
    haptic.select();
    setThinking(true);
    try {
      const r = await ruleFromText(t, works);
      if (r === 'busy') toast('少し時間をおいてお試しください');
      else if (!r) toast('読み取れませんでした', 'error');
      else { haptic.success(); onRule(r); }
    } catch {
      toast('読み取れませんでした。通信を確かめてください', 'error');
    } finally {
      setThinking(false);
    }
  };
  const row = (w: Work) => <Pick key={w.id} on={!d.allWorks && d.works.includes(w.id)} color={colors.get(w.id)} dot={colors.get(w.id) ?? 'var(--accent-color)'} count={count.get(w.id)} onClick={() => onPick(w.id)}>{w.name}</Pick>;
  return (
    <>
      <Question title="どの作品" sub={multi ? '複数選択可' : undefined} />
      <div className="flex flex-col gap-2">
        {!multi && <Pick on={d.allWorks} onClick={onAll}>フォロー中すべて</Pick>}
        {have.map(row)}
      </div>
      {none.length > 0 && (have.length ? <><Label>ほかの作品</Label><div className="flex flex-col gap-2">{none.map(row)}</div></> : <div className="flex flex-col gap-2 mt-2">{none.map(row)}</div>)}
      {!multi && (
        <>
          <Label>言葉で伝える</Label>
          <div className={`flex items-center gap-2 ${cardRadius} pl-3.5 pr-1.5 py-1.5`} style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={100} enterKeyHint="send" aria-label="言葉で伝える"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void onTell(); }}
              placeholder="アクスタだけ" disabled={thinking}
              className="flex-1 min-w-0 bg-transparent text-[16px] py-2 outline-none text-input-text placeholder:text-input-placeholder" />
            <button onClick={() => void onTell()} disabled={!text.trim() || thinking} aria-label="条件にする"
              className="pressable w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 disabled:opacity-30" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              <ArrowUp size={18} strokeWidth={2.5} />
            </button>
          </div>
          {thinking && <div className="pt-4"><LineLoader /></div>}
        </>
      )}
    </>
  );
}

/** kindsOnly: 種類だけを選ばせる（最初の案内 OnboardingRule） */
export function WhatPage({ d, color, inWorks, set, kindsOnly }: { d: RuleDraft; color?: string; inWorks: CalendarEvent[]; set: (p: Partial<RuleDraft>) => void; kindsOnly?: boolean }) {
  const [more, setMore] = useState(false);
  const { count, goods, event, gourmetIsEvent } = useMemo(() => countKinds(inWorks), [inWorks]);
  const n = (c: string) => count.get(c) ?? 0;
  const goodsHave = GOODS_CHOICES.filter((c) => n(c) && !(c === 'グルメ' && gourmetIsEvent)).sort((a, b) => n(b) - n(a));
  const eventHave = [...EVENT_CHOICES, ...(gourmetIsEvent ? ['グルメ'] : [])].filter(n).sort((a, b) => n(b) - n(a));
  // いま予定の無い種類は畳む。選んでいる物が中にあれば開けておく（最初の案内は、1件も無くても畳んだまま）
  const none = [...GOODS_CHOICES, ...EVENT_CHOICES].filter((c) => !n(c));
  const open = more || (!kindsOnly && !goodsHave.length && !eventHave.length) || d.categories.some((c) => none.includes(c));
  const whole = (w: RuleDraft['whole']) => { haptic.select(); set({ whole: d.whole === w ? null : w, categories: [] }); };
  const allow = (c: string) => d.excludeCategories?.filter((x) => x !== c);
  const flip = (c: string) => { haptic.select(); set({ whole: null, categories: d.categories.includes(c) ? d.categories.filter((x) => x !== c) : [...d.categories, c], excludeCategories: allow(c) }); };
  const pick = (c: string) => <Pick key={c} on={d.categories.includes(c)} color={color} icon={c} count={n(c)} onClick={() => flip(c)}>{c}</Pick>;
  const showGoodsAll = goodsHave.length > 1 || d.whole === 'goods', showEventAll = eventHave.length > 1 || d.whole === 'event';
  return (
    <>
      <Question title="何を" sub="複数選択可" />
      <Pick on={d.whole === 'all'} color={color} count={inWorks.length} onClick={() => whole('all')}>ぜんぶ</Pick>
      {/* 種類を並べている条件では、戻すとまた並びに入る */}
      <ExcludedRows names={d.excludeCategories} onBack={(c) => set({ excludeCategories: allow(c), ...(d.categories.length ? { categories: [...d.categories, c] } : {}) })} />
      {(goodsHave.length > 0 || showGoodsAll) && (
        <>
          <Label>グッズ</Label>
          <div className="grid grid-cols-2 gap-2">
            {showGoodsAll && <div className="col-span-2"><Pick on={d.whole === 'goods'} color={color} icon="グッズ" count={goods} onClick={() => whole('goods')}>グッズぜんぶ</Pick></div>}
            {goodsHave.map(pick)}
          </div>
        </>
      )}
      {(eventHave.length > 0 || showEventAll) && (
        <>
          <Label>イベント</Label>
          <div className="grid grid-cols-2 gap-2">
            {showEventAll && <div className="col-span-2"><Pick on={d.whole === 'event'} color={color} count={event} onClick={() => whole('event')}>イベントぜんぶ</Pick></div>}
            {eventHave.map(pick)}
          </div>
        </>
      )}
      {none.length > 0 && <Fold open={open} onClick={() => setMore((o) => !o)}>ほかの種類</Fold>}
      {open && none.length > 0 && <div className="grid grid-cols-2 gap-2 mt-1">{none.map(pick)}</div>}
      {!kindsOnly && (
        <div className={`mt-4 flex items-center gap-2 ${cardRadius} px-3.5 py-2.5`} style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <span className="text-[15px] font-bold flex-1">受注・予約のあるものだけ</span>
          <Toggle checked={d.preorderOnly} onChange={(v) => { haptic.select(); set({ preorderOnly: v }); }} />
        </div>
      )}
    </>
  );
}

function WhoPage({ d, color, events, pool, today, set }: { d: RuleDraft; color?: string; events: CalendarEvent[]; pool: CalendarEvent[]; today: string; set: (p: Partial<RuleDraft>) => void }) {
  const [word, setWord] = useState('');
  // 名前の数は、いま選んでいる作品・種類の中で数える
  const names = useMemo(() => {
    const rules = toRules({ ...d, keywords: [] });
    return namesFor(events, pool.filter((e) => rules.some((r) => matchesRule(r, e, today))), d);
  }, [events, pool, today, d.works, d.allWorks, d.whole, d.categories, d.preorderOnly, d.prefectures, d.excludeCategories, d.excludeKeywords]); // eslint-disable-line react-hooks/exhaustive-deps
  const added = d.keywords.filter((k) => !names.some((x) => x.name === k));
  const full = d.keywords.length >= AUTO_ADD_MAX_KEYWORDS;
  const allow = (k: string) => d.excludeKeywords?.filter((x) => x !== k);
  const flip = (k: string) => {
    const on = d.keywords.includes(k);
    if (!on && full) return;
    haptic.select();
    set({ keywords: on ? d.keywords.filter((x) => x !== k) : [...d.keywords, k], excludeKeywords: allow(k) });
  };
  const add = () => {
    const w = word.normalize('NFKC').trim().slice(0, AUTO_ADD_MAX_KEYWORD_LENGTH);
    setWord('');
    if (w && !d.keywords.includes(w)) flip(w);
  };
  return (
    <>
      <Question title="だれの" sub="キャラの名前" />
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><Pick on={!d.keywords.length} color={color} onClick={() => { haptic.select(); set({ keywords: [] }); }}>だれでも</Pick></div>
        {names.map((x) => <Pick key={x.name} on={d.keywords.includes(x.name)} color={color} count={x.count} onClick={() => flip(x.name)}>{x.name}</Pick>)}
        {added.map((k) => <Pick key={k} on color={color} onClick={() => flip(k)}>{k}</Pick>)}
      </div>
      <ExcludedRows names={d.excludeKeywords} onBack={(k) => set({ excludeKeywords: allow(k), ...(d.keywords.length && !full ? { keywords: [...d.keywords, k] } : {}) })} />
      {!full && (
        <div className={`mt-2 flex items-center ${cardRadius} pl-3.5 pr-1.5 h-[52px]`} style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <input value={word} onChange={(e) => setWord(e.target.value)} maxLength={AUTO_ADD_MAX_KEYWORD_LENGTH} enterKeyHint="done" autoComplete="off" aria-label="名前を足す"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add(); }} onBlur={add} placeholder="名前を足す"
            className="flex-1 min-w-0 bg-transparent text-[16px] outline-none text-input-text placeholder:text-input-placeholder" />
          <button onClick={add} disabled={!word.trim()} aria-label="足す" className="pressable w-10 h-10 flex items-center justify-center disabled:opacity-30"><Plus size={20} /></button>
        </div>
      )}
    </>
  );
}

function WherePage({ d, color, inWorks, today, set }: { d: RuleDraft; color?: string; inWorks: CalendarEvent[]; today: string; set: (p: Partial<RuleDraft>) => void }) {
  const [prefOpen, setPrefOpen] = useState(false);
  const on = (r: { prefectures: readonly string[] }) => r.prefectures.every((p) => d.prefectures.includes(p));
  // 数は、選んだ種類のイベントのうち、その地域の物
  const counts = useMemo(() => {
    const rule = toRules({ ...d, keywords: [], prefectures: [] })[0];
    const m = new Map<string, number>();
    for (const e of inWorks) {
      const p = normPrefecture(e.prefecture);
      if (p && matchesRule({ ...rule, workId: null, kind: 'event' }, e, today)) m.set(p, (m.get(p) ?? 0) + 1);
    }
    return m;
  }, [inWorks, today, d.whole, d.categories, d.preorderOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const flipRegion = (r: { prefectures: readonly string[] }) => {
    haptic.select();
    set({ prefectures: on(r) ? d.prefectures.filter((p) => !r.prefectures.includes(p)) : [...new Set([...d.prefectures, ...r.prefectures])] });
  };
  const flipPref = (p: string) => { haptic.select(); set({ prefectures: d.prefectures.includes(p) ? d.prefectures.filter((x) => x !== p) : [...d.prefectures, p] }); };
  return (
    <>
      <Question title="どこで" sub="イベントの地域" />
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><Pick on={!d.prefectures.length} color={color} onClick={() => { haptic.select(); set({ prefectures: [] }); }}>どこでも</Pick></div>
        {AREAS.map((r) => <Pick key={r.name} on={on(r)} color={color} count={r.prefectures.reduce((s, p) => s + (counts.get(p) ?? 0), 0)} onClick={() => flipRegion(r)}>{r.name}</Pick>)}
      </div>
      <Fold open={prefOpen} onClick={() => setPrefOpen((o) => !o)}>都道府県</Fold>
      {prefOpen && (
        <div className="flex flex-col gap-3 mt-1">
          {AREAS.map((r) => (
            <div key={r.name}>
              <div className="text-[13px] text-label-secondary mb-1.5">{r.name}</div>
              <div className="flex flex-wrap gap-1.5">{r.prefectures.map((p) => <Chip key={p} active={d.prefectures.includes(p)} onClick={() => flipPref(p)}>{p}</Chip>)}</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** 入れ方。同じ大きさの札を2つ並べる。無料の人にも「自動で入れる」が同じ大きさで見える（押すとプレミアムの案内へ） */
function HowPage({ d, premium, sample, toAdd, addNow, onAddNow, onMode, onAuto }: {
  d: RuleDraft; premium: boolean; sample?: CalendarEvent;
  /** いま条件に合っていて、まだカレンダーに無い予定の数（多すぎるときは 0） */
  toAdd: number; addNow: boolean; onAddNow: (v: boolean) => void;
  onMode: (m: AutoAddMode) => void; onAuto: () => void;
}) {
  const card = (key: string, on: boolean, title: string, sub: string, pic: ReactNode, onClick: () => void, gold = false) => (
    <button key={key} onClick={onClick} aria-pressed={on} className="pressable rounded-[22px] p-2.5 text-left flex flex-col"
      style={{ boxShadow: on ? 'inset 0 0 0 2px var(--label-primary)' : 'inset 0 0 0 1px var(--border-default)' }}>
      <span aria-hidden className="w-full h-[104px] rounded-[14px] flex items-center justify-center gap-2"
        style={{ backgroundColor: gold ? 'color-mix(in srgb, var(--accent-color) 18%, var(--bg-primary))' : 'var(--bg-secondary)' }}>{pic}</span>
      <span className="mt-2.5 px-1 pb-1 flex items-center gap-1.5 w-full">
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-bold leading-tight whitespace-nowrap">{title}</span>
          <span className="block mt-1 text-[11px] text-label-secondary leading-tight">{sub}</span>
        </span>
        {gold ? <CrownBadge size={24} /> : (
          <span className="w-5 h-5 rounded-full flex-shrink-0 flex items-center justify-center" style={on ? { backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' } : { boxShadow: 'inset 0 0 0 1.5px var(--border-default)' }}>
            {on && <Check size={13} strokeWidth={3.2} />}
          </span>
        )}
      </span>
    </button>
  );
  const thumb = (size: number) => (sample ? <Thumb e={sample} size={size} radius={size * 0.24} /> : null);
  const calendar = <span className="w-[52px] h-[52px] rounded-[15px] flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}><CalendarDays size={26} /></span>;
  const byHand = (
    <span className="flex flex-col items-center gap-2">
      <span className="rounded-[13px]" style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}>{thumb(44)}</span>
      <span className="flex gap-3">
        <i className="w-5 h-5 rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--bg-primary)' }}><X size={12} strokeWidth={3} /></i>
        <i className="w-5 h-5 rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}><Heart size={12} fill="currentColor" /></i>
      </span>
    </span>
  );
  const auto = <>{thumb(34)}<ChevronRight size={16} className="text-label-tertiary" />{calendar}</>;
  return (
    <>
      <Question title="入れ方" />
      <div className="grid grid-cols-2 gap-2.5">
        {premium ? [
          card('add', d.mode === 'add', '自動で入れる', 'カレンダーに入る', auto, () => onMode('add')),
          card('suggest', d.mode === 'suggest', '候補だけ知らせる', '自分で選んで入れる', <><Bell size={28} className="text-label-secondary" />{thumb(34)}</>, () => onMode('suggest')),
        ] : [
          card('hand', true, '候補に出す', '出たらここに並ぶ', byHand, () => haptic.select()),
          ...(FEATURE_PREMIUM ? [card('add', false, '自動で入れる', 'カレンダーに入る', auto, onAuto, true)] : []),
        ]}
      </div>
      {premium && toAdd > 0 && (
        <div className={`mt-3 flex items-center gap-2 ${cardRadius} px-3.5 py-2.5`} style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <span className="text-[15px] font-bold flex-1">今ある{toAdd}件も入れる</span>
          <Toggle checked={addNow} onChange={(v) => { haptic.select(); onAddNow(v); }} />
        </div>
      )}
    </>
  );
}

/** はじめたあと（会員だけ）: 出来た条件と、もう1つ追加（同じ作品のほかの種類／ほかの作品の同じ種類／ほかの条件） */
function Done({ made, colors, nameOf, onAgain }: {
  made: SavedRule[]; colors: Map<string, string>; nameOf: (id: string | null) => string | null;
  onAgain: (patch: Partial<RuleDraft>, to: EditorPage, many?: boolean) => void;
}) {
  const first = made[0]?.rule;
  const cats = first?.categories ?? [];
  const what = cats.length > 3 ? `${cats.slice(0, 2).join('・')}など` : cats.length ? cats.join('・') : first?.kind === 'goods' ? 'グッズ' : first?.kind === 'event' ? 'イベント' : '';
  const row = (key: string, text: string, onClick: () => void, dot?: string) => (
    <button key={key} onClick={onClick} className="pressable w-full min-h-[58px] py-2 flex items-center gap-2.5 text-left border-b border-subtle">
      {dot && <i className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: dot }} />}
      <span className="flex-1 min-w-0 text-[15px] font-bold leading-snug">{text}</span>
      <ChevronRight size={18} className="text-label-tertiary flex-shrink-0" />
    </button>
  );
  return (
    <div style={{ animation: 'omaFwd 0.24s cubic-bezier(.2,.8,.2,1)' }}>
      <p className="mt-3 mb-4 flex items-center gap-2.5 text-[22px] font-extrabold">
        <span className="w-[30px] h-[30px] rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--color-success)', color: '#fff', animation: 'countPop 0.4s ease' }}><Check size={18} strokeWidth={3.2} /></span>
        はじめました
      </p>
      <div className="flex flex-col gap-2">
        {made.map((r) => {
          const c = r.rule.workId ? colors.get(r.rule.workId) : undefined;
          return (
            <div key={r.id} className="rounded-[20px] p-3 flex items-center gap-3" style={{ backgroundColor: tintOf(c) }}>
              <RuleThumb rule={r.rule} color={c} onTint />
              <span className="flex-1 min-w-0">
                <RuleSentence rule={r.rule} workName={nameOf(r.rule.workId)} className="text-[15px] font-bold" />
                <span className="block mt-0.5 text-[13px]" style={{ color: inkOf(c) }}>{[tailText(r.rule), howText(r, true)].filter(Boolean).join('・')}</span>
              </span>
            </div>
          );
        })}
      </div>
      {first && (
        <div className="mt-6">
          <p className="pb-2 text-[13px] font-bold text-label-secondary border-b border-subtle">もう1つ追加</p>
          {made.length === 1 && first.workId && what && row('kinds', `${nameOf(first.workId)}のほかの種類`, () => onAgain({ works: [first.workId!] }, 'what'), colors.get(first.workId))}
          {first.workId && what && row('works', `ほかの作品の${what}`, () => onAgain({ whole: cats.length ? null : first.kind, categories: cats, preorderOnly: first.preorderOnly, mode: made[0].mode }, 'work', true))}
          {row('new', 'ほかの条件', () => onAgain({}, 'work'))}
        </div>
      )}
    </div>
  );
}
