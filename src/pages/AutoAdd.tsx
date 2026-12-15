import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowUp, Bell, CalendarDays, Check, ChevronDown, ChevronRight, Crown, Heart, Plus, Trash2, X } from 'lucide-react';
import { listAllParticipatedWorks, listExploreEvents, listLikedEventIds, type Work } from '../lib/api';
import { listAutoAddRules, saveAutoAddRule, setAutoAddRuleEnabled, deleteAutoAddRule, listAutoAdded, likeMany, ruleFromText, loadAutoAddDraft, saveAutoAddDraft, EMPTY_RULE, type SavedRule, type AutoAddMode } from '../lib/autoAdd';
import { matchesRule, eventCategories, ruleSummary, cleanRule, AUTO_ADD_GOODS_CATEGORIES, AUTO_ADD_EVENT_CATEGORIES, AUTO_ADD_MAX_KEYWORDS, AUTO_ADD_MAX_KEYWORD_LENGTH, AUTO_ADD_MAX_RULES, type AutoAddRule } from '../lib/autoAddMatch';
import { getCached, setCached, EXPLORE_EVENTS_KEY } from '../lib/swrCache';
import { loadHiddenWorkIds, loadMutedWorkIds, FEATURE_PREMIUM } from '../lib/constants';
import { REGIONS } from '../lib/prefectures';
import { displayImageUrls } from '../lib/image';
import { deriveStatus, formatItemDate, todayStr } from '../design/tokens';
import { usePremium } from '../lib/premium';
import { usePremiumGate } from '../hooks/usePremiumGate';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { useBackToClose } from '../lib/backStack';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import { useConfirm } from '../components/ui/ConfirmDialog';
import Chip from '../components/ui/Chip';
import Toggle from '../components/ui/Toggle';
import OptImg from '../components/ui/OptImg';
import NoImageArt from '../components/item/NoImageArt';
import { buildWorkColorMap, eventColorFrom } from '../lib/workColors';
import LineLoader from '../components/ui/LineLoader';
import AutoAddDemo from '../components/autoadd/AutoAddDemo';
import { SkeletonList } from '../components/ui/Skeleton';
import { haptic } from '../lib/haptics';
import type { CalendarEvent } from '../types';

// おまかせ登録（プレミアム・2026-12-16 柴野）。先に決めた条件に合う新しい予定が、自動でカレンダーに入る（♡ が付く）。
// アンケートで「条件を決めて自動で入れてほしい」が35%。フォローが増えると1件ずつ ♡ を押すのが面倒になるので、そこを課金で解決してもらう。
//
// 画面は2つ: 条件の一覧（要約とオン・オフ）と、条件を作る所（絞り込みのように押して選ぶ・言葉でも伝えられる）。
// 2026-12-17 柴野「無料でも使える感じに見える」「ただの絞り込みでは？と思われそう」で見せ方を変えた:
//   ・頭にプレミアムの印と一言「新しい予定を、自動でカレンダーに」
//   ・この30日に出た予定が、カレンダーへ吸い込まれていく絵（AutoAddDemo）で「出るたびに勝手に入る」を見せる
//   ・入れ方は「自動で入れる」と「候補だけ知らせる」（♡ は付けず通知だけ）から選べる
// 2026-12-17（続き）柴野「無料で手動を繰り返せばやれてしまう」「絞り込み（プレミアム）の代わりに使われそう」で、無料とプレミアムの線を引き直した:
//   ・無料の人に見せるのは件数まで（今ある予定 ◯件・この30日なら◯件）。当たる予定の一覧と「まとめて入れる」はプレミアム。
//     条件を作って件数を見る所までは触れる（体験）。作った条件は覚えておき、入ったあとに続きから登録できる
//   ・探すの絞り込みから、その条件のままここを開ける（Explore.tsx → ruleFromFilters）。絞り込み＝今ある予定、おまかせ＝これから出る予定
// 実際に入れるのはボット（api/_autoadd.ts・10分おき）。当たるかどうかは同じ関数（lib/autoAddMatch.ts）で決める

function shiftMonths(base: string, n: number): string {
  const d = new Date(base + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return todayStr(d);
}

function Thumb({ e, size }: { e: CalendarEvent; size: number }) {
  const [bad, setBad] = useState(false);
  const img = displayImageUrls(e.imageUrl, e.authorId)[0];
  const show = !!img && !bad;
  // 画像の無い予定は、作品の色と種類のアイコンの絵にする（カレンダーの行と同じ）
  const color = useMemo(() => (show ? '' : eventColorFrom(buildWorkColorMap(), e)), [show, e]);
  return (
    <div className="rounded-[8px] overflow-hidden bg-fill-3 flex items-center justify-center flex-shrink-0" style={{ width: size, height: size }}>
      {show
        ? <OptImg src={img} w={192} alt="" loading="lazy" onError={() => setBad(true)} className="w-full h-full object-contain" />
        : <NoImageArt category={e.category} color={color} size="sm" />}
    </div>
  );
}

function EventRow({ e, liked, onOpen }: { e: CalendarEvent; liked?: boolean; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="pressable w-full flex items-center gap-3 text-left py-1.5">
      <Thumb e={e} size={52} />
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-semibold leading-snug line-clamp-2">{e.title}</div>
        <div className="text-[11px] text-label-secondary truncate mt-0.5">{formatItemDate(e, deriveStatus(e))}{e.workName ? `・${e.workName}` : ''}</div>
      </div>
      {liked && <Heart size={14} fill="currentColor" className="flex-shrink-0" style={{ color: 'var(--accent-color)' }} />}
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="text-[12px] font-semibold text-label-secondary mb-1.5 px-1">{title}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

type Editing = { id?: string; rule: AutoAddRule; mode: AutoAddMode };

const DAY_MS = 86400000;
/** 「今ある◯件を入れる」を出す上限（広い条件で何百件も入らないように） */
const ADD_NOW_MAX = 50;

/** 頭の一言。プレミアムの機能だと分かるように王冠を付ける */
function Hero({ premium, compact }: { premium: boolean; compact?: boolean }) {
  return (
    <div className={compact ? 'px-1 pt-1 pb-3' : 'px-1 pt-2 pb-4'}>
      {FEATURE_PREMIUM && (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full"
          style={{ color: 'var(--accent-on)', backgroundColor: 'var(--accent-color)' }}>
          <Crown size={12} strokeWidth={2.5} />{premium ? 'プレミアム' : 'プレミアムの機能'}
        </span>
      )}
      <h1 className={`${compact ? 'text-[20px]' : 'text-[23px]'} font-extrabold leading-snug mt-2`}>新しい予定を、<br />自動でカレンダーに</h1>
      {!compact && <p className="text-[13px] text-label-secondary mt-1.5 leading-relaxed">条件を登録しておくと、新しい予定が出るたびにカレンダーに入ります</p>}
    </div>
  );
}

export default function AutoAdd() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const premium = usePremium();
  const gate = usePremiumGate();
  const { isHidden } = useHiddenContent(user?.id);
  const today = todayStr();

  const [rules, setRules] = useState<SavedRule[] | null>(null);
  const [works, setWorks] = useState<Work[]>(() => (user ? getCached<Work[]>(`follows:${user.id}`) ?? [] : []));
  const [events, setEvents] = useState<CalendarEvent[]>(() => getCached<CalendarEvent[]>(EXPLORE_EVENTS_KEY) ?? []);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<CalendarEvent[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  // 探すの絞り込みから来たとき（Explore.tsx）。その条件で作る所を開き、閉じたら探すへ戻る
  const location = useLocation();
  const [passed, setPassed] = useState<AutoAddRule | null>(() => {
    const r = (location.state as { rule?: unknown } | null)?.rule;
    return r && typeof r === 'object' ? cleanRule(r) : null;
  });

  useEffect(() => {
    if (!user) { setRules([]); return; }
    let alive = true;
    listAutoAddRules(user.id).then((rs) => {
      if (!alive) return;
      setRules(rs);
      // 作りかけ（プレミアムの案内へ行く前に覚えたもの）があれば続きから。無ければ、最初の1つをすぐ作れるように開く
      const draft = loadAutoAddDraft();
      if (draft) setEditing({ rule: draft.rule, mode: draft.mode });
      else if (passed) setEditing({ rule: passed, mode: 'add' });
      else if (!rs.length) setEditing({ rule: EMPTY_RULE, mode: 'add' });
    });
    listAllParticipatedWorks(user.id).then((ws) => { if (alive) { setWorks(ws); setCached(`follows:${user.id}`, ws); } }).catch(() => {});
    listLikedEventIds(user.id).then((ids) => { if (alive) setLikedIds(ids); }).catch(() => {});
    listAutoAdded(user.id).then((es) => { if (alive) setRecent(es); }).catch(() => {});
    // 探すと同じ期間・同じ覚え書き（すでに探すを開いていれば取り直さない）
    listExploreEvents(shiftMonths(today, -12), shiftMonths(today, 18)).then((es) => { if (alive) setEvents(es); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const workName = (id: string | null) => (id ? works.find((w) => w.id === id)?.name ?? '作品' : null);

  // 今ある予定のうち、おまかせの対象になりうるもの（ボットと同じ: フォロー中・非表示やミュートでない・自分の投稿でない）
  const pool = useMemo(() => {
    const followed = new Set(works.map((w) => w.id));
    const hidden = loadHiddenWorkIds(), muted = loadMutedWorkIds();
    return events.filter((e) => e.workId && followed.has(e.workId) && !hidden.has(e.workId) && !muted.has(e.workId)
      && !e.pending && !e.personal && e.authorId !== user?.id && !isHidden(e));
  }, [events, works, user?.id, isHidden]);

  const closeEditor = () => {
    saveAutoAddDraft(null);
    // 条件が1つも無いときは一覧に戻っても何も無いので、前の画面へ。探すから来たときも探すへ
    if (rules?.length && !passed) setEditing(null); else navigate(-1);
  };
  useBackToClose(!!editing && (!!rules?.length || !!passed), closeEditor);

  const onToggle = async (r: SavedRule, next: boolean) => {
    haptic.select();
    if (next && await gate('autoAdd')) return;
    setRules((rs) => (rs ?? []).map((x) => (x.id === r.id ? { ...x, enabled: next } : x)));
    if (!(await setAutoAddRuleEnabled(r.id, next))) {
      setRules((rs) => (rs ?? []).map((x) => (x.id === r.id ? { ...x, enabled: !next } : x)));
      toast('変更できませんでした。時間をおいてお試しください', 'error');
    }
  };

  // 「今ある◯件をまとめて入れる」で入れた分を、一覧と「入った予定」に映す
  const onLiked = (addedNow: CalendarEvent[]) => {
    if (!addedNow.length) return;
    setLikedIds((s) => new Set([...s, ...addedNow.map((e) => e.id)]));
    setRecent((es) => [...addedNow.map((e) => ({ ...e, likedByMe: true })), ...es.filter((e) => !addedNow.some((a) => a.id === e.id))]);
  };
  const onSaved = (saved: SavedRule) => {
    setRules((rs) => { const list = rs ?? []; return list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved]; });
    saveAutoAddDraft(null);
    setPassed(null);
    setEditing(null);
    haptic.success();
    toast('登録しました');
  };

  const onDelete = async (id: string) => {
    haptic.select();
    if (!(await confirm({ title: 'この条件を消しますか？', confirmLabel: '消す', destructive: true }))) return;
    if (!(await deleteAutoAddRule(id))) { toast('消せませんでした。時間をおいてお試しください', 'error'); return; }
    const left = (rules ?? []).filter((x) => x.id !== id);
    setRules(left);
    setEditing(left.length ? null : { rule: EMPTY_RULE, mode: 'add' });
  };

  if (editing) {
    return (
      <Editor key={editing.id ?? 'new'} editing={editing} works={works} pool={pool} likedIds={likedIds} today={today} premium={premium}
        onClose={closeEditor} onSaved={onSaved} onLiked={onLiked} onDelete={editing.id ? () => void onDelete(editing.id!) : undefined} gate={() => gate('autoAdd')} />
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col">
        <div className="sticky top-0 z-20 flex items-center gap-1 px-2 py-2 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
          <button onClick={() => { haptic.select(); navigate(-1); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
          <span className="text-[16px] font-bold flex-1">おまかせ登録</span>
        </div>

        <div className="px-3 pt-2 pb-10">
          {rules === null ? <SkeletonList count={3} /> : (
            <>
              <Hero premium={premium} compact />
              {/* 期限が切れた人の条件は残っているが、動いていない。入り直す入口だけ出す */}
              {!premium && rules.length > 0 && (
                <button onClick={() => { haptic.select(); navigate('/premium?from=autoAdd'); }}
                  className="pressable w-full flex items-center gap-2 mb-3 px-3.5 py-3 rounded-[12px] text-left" style={{ border: '1.5px solid var(--accent-color)' }}>
                  <Crown size={16} style={{ color: 'var(--accent-color)' }} />
                  <span className="text-[14px] font-semibold flex-1">プレミアムで再開</span>
                  <ChevronRight size={16} className="text-label-tertiary" />
                </button>
              )}
              <div className="flex flex-col gap-2" style={{ opacity: premium ? 1 : 0.55 }}>
                {rules.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 rounded-[12px] pl-3.5 pr-3 py-3" style={{ backgroundColor: 'var(--bg-secondary)', animation: 'slideUpIn 0.25s ease-out' }}>
                    <button onClick={() => { haptic.select(); setEditing({ id: r.id, rule: r.rule, mode: r.mode }); }} className="pressable flex-1 min-w-0 text-left" style={{ opacity: r.enabled ? 1 : 0.5 }}>
                      <span className="text-[14px] font-semibold leading-snug line-clamp-2">{ruleSummary(r.rule, workName(r.rule.workId))}</span>
                      <span className="flex items-center gap-1 text-[11px] text-label-secondary mt-0.5">
                        {r.mode === 'suggest' ? <><Bell size={11} />候補を知らせる</> : <><CalendarDays size={11} />自動で入れる</>}
                      </span>
                    </button>
                    <Toggle checked={r.enabled && premium} onChange={(v) => void onToggle(r, v)} />
                  </div>
                ))}
              </div>
              {rules.length < AUTO_ADD_MAX_RULES && (
                <button onClick={() => { haptic.select(); setEditing({ rule: EMPTY_RULE, mode: 'add' }); }}
                  className="pressable w-full flex items-center justify-center gap-1.5 mt-3 py-3 rounded-full text-[14px] font-bold"
                  style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                  <Plus size={17} /> 条件を足す
                </button>
              )}

              {recent.length > 0 && (
                <>
                  <p className="text-[12px] font-semibold text-label-secondary px-1 mt-7 mb-1">おまかせで入った予定</p>
                  <div className="flex flex-col">
                    {recent.map((e) => <EventRow key={e.id} e={e} onOpen={() => { haptic.select(); navigate(`/item/${e.id}`); }} />)}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** 条件を作る・直す所。押して選ぶと、下の「この30日なら」の絵と今ある予定がその場で変わる */
function Editor({ editing, works, pool, likedIds, today, premium, onClose, onSaved, onLiked, onDelete, gate }: {
  editing: Editing; works: Work[]; pool: CalendarEvent[]; likedIds: Set<string>; today: string; premium: boolean;
  onClose: () => void; onSaved: (saved: SavedRule) => void; onLiked: (addedNow: CalendarEvent[]) => void; onDelete?: () => void; gate: () => Promise<boolean>;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const [rule, setRule] = useState<AutoAddRule>(editing.rule);
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  const [word, setWord] = useState('');
  const [prefOpen, setPrefOpen] = useState(false);
  const [mode, setMode] = useState<AutoAddMode>(editing.mode);
  const [saving, setSaving] = useState(false);
  // 「今ある◯件をまとめて入れる」を押した。入れた数（続けて「これからの分も自動で」をすすめる）
  const [liking, setLiking] = useState(false);
  const [likedNow, setLikedNow] = useState(0);
  const set = (patch: Partial<AutoAddRule>) => setRule((r) => ({ ...r, ...patch }));
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  useEffect(() => { window.scrollTo(0, 0); }, []);

  // 種類で選べるカテゴリが変わる。グッズ／イベントを切り替えたら、もう選べないカテゴリは外す
  const categoryOptions = useMemo(
    () => (rule.kind === 'goods' ? AUTO_ADD_GOODS_CATEGORIES : rule.kind === 'event' ? AUTO_ADD_EVENT_CATEGORIES : [...new Set([...AUTO_ADD_GOODS_CATEGORIES, ...AUTO_ADD_EVENT_CATEGORIES])]),
    [rule.kind],
  );
  const setKind = (k: AutoAddRule['kind']) => {
    haptic.select();
    const kind = rule.kind === k ? null : k;
    const allowed = kind === 'goods' ? AUTO_ADD_GOODS_CATEGORIES : kind === 'event' ? AUTO_ADD_EVENT_CATEGORIES : null;
    set({ kind, categories: allowed ? rule.categories.filter((c) => allowed.includes(c)) : rule.categories, prefectures: kind === 'goods' ? [] : rule.prefectures });
  };

  const matches = useMemo(() => pool.filter((e) => matchesRule(rule, e, today)), [pool, rule, today]);
  // カテゴリの横の数: ほかの項目はそのままで、そのカテゴリを選んだら当たる数
  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of pool) {
      if (!matchesRule({ ...rule, categories: [] }, e, today)) continue;
      for (const c of eventCategories(e.category)) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return m;
  }, [pool, rule, today]);
  const toAdd = useMemo(() => matches.filter((e) => !likedIds.has(e.id)), [matches, likedIds]);
  // この30日に出た予定のうち当たるもの（体験の絵。古い順）。30日に1件も無い狭い条件は90日で見せる
  const recent = useMemo(() => {
    const within = (days: number) => {
      const from = Date.now() - days * DAY_MS;
      return matches.filter((e) => e.createdAt && Date.parse(e.createdAt) >= from)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    };
    const short = within(30);
    return short.length ? { days: 30, events: short } : { days: 90, events: within(90) };
  }, [matches]);

  const addWord = () => {
    const w = word.normalize('NFKC').trim().slice(0, AUTO_ADD_MAX_KEYWORD_LENGTH);
    setWord('');
    if (!w || rule.keywords.includes(w) || rule.keywords.length >= AUTO_ADD_MAX_KEYWORDS) return;
    haptic.select();
    set({ keywords: [...rule.keywords, w] });
  };

  const onTell = async () => {
    const t = text.trim();
    if (!t || thinking) return;
    haptic.select();
    setThinking(true);
    try {
      const r = await ruleFromText(t, works);
      if (r === 'busy') toast('少し時間をおいてお試しください');
      else if (!r) toast('読み取れませんでした', 'error');
      else { setRule(r); setText(''); haptic.success(); }
    } catch {
      toast('読み取れませんでした。電波のよいところでお試しください', 'error');
    } finally {
      setThinking(false);
    }
  };

  const onSave = async () => {
    if (!user || saving) return;
    haptic.select();
    // 無料の人はここで止める。作った条件は覚えておき、入ったあとに続きから登録できるようにする
    if (!premium && await toPremium()) return;
    setSaving(true);
    try {
      const saved = await saveAutoAddRule(user.id, rule, mode, editing.id);
      if (!saved) { toast('登録できませんでした。時間をおいてお試しください', 'error'); return; }
      onSaved(saved);
    } finally {
      setSaving(false);
    }
  };

  // 無料の人が「まとめて入れる」「登録」を押したとき。作った条件を覚えて、プレミアムの案内へ
  const toPremium = async () => {
    if (!editing.id) saveAutoAddDraft(rule, mode);
    return gate();
  };

  // 今ある分をまとめて入れる（プレミアム。無料で使えると、絞り込みの代わり・手動の繰り返しになる）
  const onAddNow = async () => {
    if (!user || liking || !toAdd.length || toAdd.length > ADD_NOW_MAX) return;
    haptic.select();
    if (!premium) { await toPremium(); return; }
    setLiking(true);
    try {
      const picked = toAdd;
      const n = await likeMany(user.id, picked.map((e) => e.id), editing.id ?? null);
      if (!n) { toast('入れられませんでした。時間をおいてお試しください', 'error'); return; }
      haptic.success();
      onLiked(picked);
      setLikedNow(n);
    } finally {
      setLiking(false);
    }
  };

  const regionOn = (r: { prefectures: readonly string[] }) => r.prefectures.every((p) => rule.prefectures.includes(p));
  const toggleRegion = (r: { prefectures: readonly string[] }) => {
    haptic.select();
    set({ prefectures: regionOn(r) ? rule.prefectures.filter((p) => !r.prefectures.includes(p)) : [...new Set([...rule.prefectures, ...r.prefectures])] });
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col">
        <div className="sticky top-0 z-20 flex items-center gap-1 px-2 py-2 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
          <button onClick={() => { haptic.select(); onClose(); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
          <span className="text-[16px] font-bold flex-1">{editing.id ? '条件' : 'おまかせ登録'}</span>
          {onDelete && <button onClick={onDelete} aria-label="この条件を消す" className="pressable tap-44 p-2 text-label-secondary"><Trash2 size={19} /></button>}
        </div>

        <div className="px-3 pt-1 pb-6 flex-1">
          {!editing.id && <Hero premium={premium} />}
          {/* この30日（少なければ90日）に出た予定が、カレンダーへ吸い込まれていく（絞り込みではなく、出るたびに入ることを見せる）。
              いちばん先に目に入るよう、条件を選ぶ所より上に置く */}
          <AutoAddDemo events={recent.events} days={recent.days} mode={mode} renderThumb={(e, size) => <Thumb e={e} size={size} />} />

          {/* 入れ方 */}
          <div className="mt-3 mb-5 grid grid-cols-2 gap-2">
            {([['add', CalendarDays, '自動で入れる'], ['suggest', Bell, '候補だけ知らせる']] as const).map(([m, Icon, label]) => (
              <button key={m} onClick={() => { haptic.select(); setMode(m); }} aria-pressed={mode === m}
                className="pressable flex items-center justify-center gap-1.5 py-2.5 rounded-[12px] text-[13px] font-semibold"
                style={mode === m
                  ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
                  : { backgroundColor: 'var(--bg-secondary)', color: 'var(--label-secondary)' }}>
                <Icon size={15} />{label}
              </button>
            ))}
          </div>

          {/* 言葉で伝える。読み取った条件は下の選ぶ所に入るだけで、保存は人が確かめてから */}
          <div className="flex items-center gap-2 rounded-[14px] pl-3.5 pr-1.5 py-1.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={100} enterKeyHint="send" aria-label="言葉で伝える"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void onTell(); }}
              placeholder="アクスタだけ" disabled={thinking}
              className="flex-1 min-w-0 bg-transparent text-[15px] py-2 outline-none text-input-text placeholder:text-input-placeholder" />
            <button onClick={() => void onTell()} disabled={!text.trim() || thinking} aria-label="条件にする"
              className="pressable w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 disabled:opacity-30"
              style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              <ArrowUp size={18} strokeWidth={2.5} />
            </button>
          </div>
          {thinking && <div className="pt-4"><LineLoader /></div>}

          <Section title="作品">
            <Chip active={!rule.workId} onClick={() => { haptic.select(); set({ workId: null }); }}>フォロー中すべて</Chip>
            {works.map((w) => (
              <Chip key={w.id} active={rule.workId === w.id} onClick={() => { haptic.select(); set({ workId: rule.workId === w.id ? null : w.id }); }}>{w.name}</Chip>
            ))}
          </Section>

          <Section title="種類">
            <Chip active={rule.kind === 'goods'} onClick={() => setKind('goods')}>グッズ</Chip>
            <Chip active={rule.kind === 'event'} onClick={() => setKind('event')}>イベント</Chip>
          </Section>

          <Section title="カテゴリ">
            {categoryOptions.map((c) => (
              <Chip key={c} active={rule.categories.includes(c)} onClick={() => { haptic.select(); set({ categories: toggleIn(rule.categories, c) }); }}>
                {c}{categoryCounts.get(c) ? <span className="opacity-60">{categoryCounts.get(c)}</span> : null}
              </Chip>
            ))}
          </Section>

          <Section title="言葉">
            {rule.keywords.map((k) => (
              <button key={k} onClick={() => { haptic.select(); set({ keywords: rule.keywords.filter((x) => x !== k) }); }} aria-label={`${k} を外す`}
                className="pressable inline-flex items-center gap-1 rounded-full text-[13px] leading-none pl-3 pr-2 py-2"
                style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', animation: 'swipePop 0.2s ease-out' }}>
                {k}<X size={13} />
              </button>
            ))}
            {rule.keywords.length < AUTO_ADD_MAX_KEYWORDS && (
              <span className="inline-flex items-center rounded-full pl-3 pr-1 py-0.5" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                <input value={word} onChange={(e) => setWord(e.target.value)} maxLength={AUTO_ADD_MAX_KEYWORD_LENGTH} enterKeyHint="done" aria-label="言葉を足す"
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addWord(); }} onBlur={addWord}
                  placeholder="キャラの名前など" className="w-[8.5em] bg-transparent text-[13px] py-1.5 outline-none text-input-text placeholder:text-input-placeholder" />
                <button onClick={addWord} disabled={!word.trim()} aria-label="足す" className="pressable p-1.5 disabled:opacity-30"><Plus size={15} /></button>
              </span>
            )}
          </Section>

          <div className="mt-4 flex items-center gap-2 rounded-[12px] px-3.5 py-2.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <span className="text-[14px] flex-1">受注・予約のあるものだけ</span>
            <Toggle checked={rule.preorderOnly} onChange={(v) => { haptic.select(); set({ preorderOnly: v }); }} />
          </div>

          {/* 地域はイベントにだけ効く。グッズだけの条件では出さない */}
          {rule.kind !== 'goods' && (
            <Section title="イベントの地域">
              {REGIONS.map((r) => <Chip key={r.name} active={regionOn(r)} onClick={() => toggleRegion(r)}>{r.name}</Chip>)}
              <div className="w-full mt-1">
                <button onClick={() => { haptic.select(); setPrefOpen((o) => !o); }} aria-expanded={prefOpen}
                  className="pressable flex items-center gap-1 text-[12px] font-medium px-2.5 py-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>
                  都道府県
                  {rule.prefectures.length > 0 && <span style={{ color: 'var(--accent-text)' }}>{rule.prefectures.length}</span>}
                  <ChevronDown size={14} className={`transition-transform ${prefOpen ? 'rotate-180' : ''}`} />
                </button>
                {prefOpen && (
                  <div className="mt-2 flex flex-col gap-2">
                    {REGIONS.filter((r) => r.prefectures.length > 1).map((r) => (
                      <div key={r.name}>
                        <div className="text-[11px] text-label-tertiary mb-1">{r.name}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {r.prefectures.map((p) => (
                            <Chip key={p} active={rule.prefectures.includes(p)} onClick={() => { haptic.select(); set({ prefectures: toggleIn(rule.prefectures, p) }); }}>{p}</Chip>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* 今ある予定のうち、この条件に当たるもの。無料の人には件数だけ（一覧とまとめて入れるはプレミアム） */}
          {matches.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center gap-2 px-1 mb-1">
                <span className="text-[13px] font-bold flex-1">今ある予定 <span style={{ color: 'var(--accent-text)' }}>{matches.length}件</span></span>
                {toAdd.length > ADD_NOW_MAX ? (
                  // 広い条件で何百件もカレンダーに入らないように、まとめて入れるのは少ないときだけ
                  premium ? <span className="text-[12px] text-label-tertiary">しぼると、まとめて入れられます</span> : null
                ) : toAdd.length > 0 ? (
                  <button onClick={() => void onAddNow()} disabled={liking}
                    className="pressable flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-bold disabled:opacity-50"
                    style={{ border: '1.5px solid var(--accent-color)', color: 'var(--accent-text)' }}>
                    {premium ? <Heart size={13} /> : <Crown size={13} strokeWidth={2.5} />}
                    {toAdd.length === matches.length ? `${toAdd.length}件を入れる` : `残り${toAdd.length}件を入れる`}
                  </button>
                ) : (
                  <span className="flex items-center gap-1 text-[12px] font-semibold" style={{ color: 'var(--accent-text)' }}><Check size={14} />入っています</span>
                )}
              </div>
              {premium && matches.slice(0, 5).map((e) => (
                <EventRow key={e.id} e={e} liked={likedIds.has(e.id)} onOpen={() => { haptic.select(); navigate(`/item/${e.id}`); }} />
              ))}
              {premium && matches.length > 5 && <div className="text-[12px] text-label-tertiary pt-1.5 pl-[64px]">ほか{matches.length - 5}件</div>}
            </div>
          )}
        </div>

        {/* 下に貼りつく帯: これから出る予定の登録（プレミアム）。今ある分を入れたあとは、続けてここをすすめる */}
        <div className="sticky bottom-0 z-20 px-3 pt-2.5 material-bar" style={{ paddingBottom: 'max(12px, var(--sab))', borderTop: '0.5px solid var(--separator)' }}>
          {likedNow > 0 && (
            <div className="flex items-center gap-1.5 text-[13px] font-semibold mb-2" style={{ animation: 'slideUpIn 0.3s ease-out both' }}>
              <Check size={15} style={{ color: 'var(--accent-text)' }} />{likedNow}件をカレンダーに入れました
            </div>
          )}
          <button onClick={() => void onSave()} disabled={saving}
            className="pressable w-full flex items-center justify-center gap-1.5 py-3.5 rounded-full text-[15px] font-bold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', animation: likedNow > 0 && !editing.id ? 'countPop 0.4s 0.2s ease-out both' : undefined }}>
            {!premium && FEATURE_PREMIUM && <Crown size={16} strokeWidth={2.5} />}
            {editing.id ? '登録' : likedNow > 0
              ? (mode === 'suggest' ? 'これから出る予定も知らせる' : 'これから出る予定も自動で入れる')
              : (mode === 'suggest' ? 'これから出る予定を知らせる' : 'これから出る予定を自動で入れる')}
          </button>
        </div>
      </div>
    </div>
  );
}
