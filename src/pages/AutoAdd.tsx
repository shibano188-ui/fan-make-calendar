import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowUp, ChevronDown, ChevronRight, Crown, Heart, Plus, Trash2, X } from 'lucide-react';
import { listAllParticipatedWorks, listExploreEvents, listLikedEventIds, type Work } from '../lib/api';
import { listAutoAddRules, saveAutoAddRule, setAutoAddRuleEnabled, deleteAutoAddRule, listAutoAdded, likeMany, ruleFromText, loadAutoAddDraft, saveAutoAddDraft, EMPTY_RULE, type SavedRule } from '../lib/autoAdd';
import { matchesRule, eventCategories, ruleSummary, AUTO_ADD_GOODS_CATEGORIES, AUTO_ADD_EVENT_CATEGORIES, AUTO_ADD_MAX_KEYWORDS, AUTO_ADD_MAX_KEYWORD_LENGTH, AUTO_ADD_MAX_RULES, type AutoAddRule } from '../lib/autoAddMatch';
import { getCached, setCached, EXPLORE_EVENTS_KEY } from '../lib/swrCache';
import { loadHiddenWorkIds, loadMutedWorkIds } from '../lib/constants';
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
import { SkeletonList } from '../components/ui/Skeleton';
import { haptic } from '../lib/haptics';
import type { CalendarEvent } from '../types';

// おまかせ登録（プレミアム・2026-12-16 柴野）。先に決めた条件に合う新しい予定が、自動でカレンダーに入る（♡ が付く）。
// アンケートで「条件を決めて自動で入れてほしい」が35%。フォローが増えると1件ずつ ♡ を押すのが面倒になるので、そこを課金で解決してもらう。
//
// 画面は2つ: 条件の一覧（要約とオン・オフ）と、条件を作る所（絞り込みのように押して選ぶ・言葉でも伝えられる）。
// 作っている間、今ある予定のうち当たるものを下に出す（説明を読まなくても、何が入るかが見て分かるように）。
// 無料の人も作って当たる予定まで見られる。保存を押したときに初めてプレミアムの案内を出す。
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

type Editing = { id?: string; rule: AutoAddRule };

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

  useEffect(() => {
    if (!user) { setRules([]); return; }
    let alive = true;
    listAutoAddRules(user.id).then((rs) => {
      if (!alive) return;
      setRules(rs);
      // 作りかけ（プレミアムの案内へ行く前に覚えたもの）があれば続きから。無ければ、最初の1つをすぐ作れるように開く
      const draft = loadAutoAddDraft();
      if (draft) setEditing({ rule: draft });
      else if (!rs.length) setEditing({ rule: EMPTY_RULE });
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
    // 条件が1つも無いときは一覧に戻っても何も無いので、前の画面へ
    if (rules?.length) setEditing(null); else navigate(-1);
  };
  useBackToClose(!!editing && !!rules?.length, () => { saveAutoAddDraft(null); setEditing(null); });

  const onToggle = async (r: SavedRule, next: boolean) => {
    haptic.select();
    if (next && await gate('autoAdd')) return;
    setRules((rs) => (rs ?? []).map((x) => (x.id === r.id ? { ...x, enabled: next } : x)));
    if (!(await setAutoAddRuleEnabled(r.id, next))) {
      setRules((rs) => (rs ?? []).map((x) => (x.id === r.id ? { ...x, enabled: !next } : x)));
      toast('変更できませんでした。時間をおいてお試しください', 'error');
    }
  };

  const onSaved = (saved: SavedRule, addedNow: CalendarEvent[]) => {
    setRules((rs) => { const list = rs ?? []; return list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved]; });
    if (addedNow.length) {
      setLikedIds((s) => new Set([...s, ...addedNow.map((e) => e.id)]));
      setRecent((es) => [...addedNow.map((e) => ({ ...e, likedByMe: true })), ...es.filter((e) => !addedNow.some((a) => a.id === e.id))]);
    }
    saveAutoAddDraft(null);
    setEditing(null);
    haptic.success();
    toast(addedNow.length ? `${addedNow.length}件をカレンダーに入れました` : '保存しました');
  };

  const onDelete = async (id: string) => {
    haptic.select();
    if (!(await confirm({ title: 'この条件を消しますか？', confirmLabel: '消す', destructive: true }))) return;
    if (!(await deleteAutoAddRule(id))) { toast('消せませんでした。時間をおいてお試しください', 'error'); return; }
    const left = (rules ?? []).filter((x) => x.id !== id);
    setRules(left);
    setEditing(left.length ? null : { rule: EMPTY_RULE });
  };

  if (editing) {
    return (
      <Editor key={editing.id ?? 'new'} editing={editing} works={works} pool={pool} likedIds={likedIds} today={today} premium={premium}
        onClose={closeEditor} onSaved={onSaved} onDelete={editing.id ? () => void onDelete(editing.id!) : undefined} gate={() => gate('autoAdd')} />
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
                    <button onClick={() => { haptic.select(); setEditing({ id: r.id, rule: r.rule }); }} className="pressable flex-1 min-w-0 text-left">
                      <span className="text-[14px] font-semibold leading-snug line-clamp-2" style={{ opacity: r.enabled ? 1 : 0.5 }}>{ruleSummary(r.rule, workName(r.rule.workId))}</span>
                    </button>
                    <Toggle checked={r.enabled && premium} onChange={(v) => void onToggle(r, v)} />
                  </div>
                ))}
              </div>
              {rules.length < AUTO_ADD_MAX_RULES && (
                <button onClick={() => { haptic.select(); setEditing({ rule: EMPTY_RULE }); }}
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

/** 条件を作る・直す所。押して選ぶと、下の「◯件が当たります」と予定がその場で変わる */
function Editor({ editing, works, pool, likedIds, today, premium, onClose, onSaved, onDelete, gate }: {
  editing: Editing; works: Work[]; pool: CalendarEvent[]; likedIds: Set<string>; today: string; premium: boolean;
  onClose: () => void; onSaved: (saved: SavedRule, addedNow: CalendarEvent[]) => void; onDelete?: () => void; gate: () => Promise<boolean>;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const [rule, setRule] = useState<AutoAddRule>(editing.rule);
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  const [word, setWord] = useState('');
  const [prefOpen, setPrefOpen] = useState(false);
  // 今ある分も入れるか。自分で切り替えるまでは、少ないとき（30件まで）だけ入にしておく（広い条件で、保存しただけで100件入らないように）
  const [addPicked, setAddPicked] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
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
  const toAdd = useMemo(() => matches.filter((e) => !likedIds.has(e.id)).slice(0, 100), [matches, likedIds]);
  const addNow = addPicked ?? toAdd.length <= 30;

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
    // 無料の人はここで初めて止める。作った条件は覚えておき、入ったあとに続きから保存できるようにする
    if (!premium) { if (!editing.id) saveAutoAddDraft(rule); if (await gate()) return; }
    setSaving(true);
    try {
      const saved = await saveAutoAddRule(user.id, rule, editing.id);
      if (!saved) { toast('保存できませんでした。時間をおいてお試しください', 'error'); return; }
      const picked = addNow ? toAdd : [];
      const n = picked.length ? await likeMany(user.id, picked.map((e) => e.id), saved.id) : 0;
      onSaved(saved, n ? picked : []);
    } finally {
      setSaving(false);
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
          {/* 言葉で伝える。読み取った条件は下の選ぶ所に入るだけで、保存は人が確かめてから */}
          <div className="flex items-center gap-2 rounded-[14px] pl-3.5 pr-1.5 py-1.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={100} enterKeyHint="send" aria-label="言葉で伝える"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void onTell(); }}
              placeholder="研磨のアクスタと缶バッジだけ" disabled={thinking}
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

          {/* 今ある予定のうち、この条件に当たるもの。選ぶたびにここが変わる */}
          {matches.length > 0 && (
            <div className="mt-6">
              {matches.slice(0, 5).map((e) => (
                <EventRow key={e.id} e={e} liked={likedIds.has(e.id)} onOpen={() => { haptic.select(); navigate(`/item/${e.id}`); }} />
              ))}
              {matches.length > 5 && <div className="text-[12px] text-label-tertiary pt-1.5 pl-[64px]">ほか{matches.length - 5}件</div>}
            </div>
          )}
        </div>

        {/* 下に貼りつく帯: 当たる数（選ぶたびに跳ねる）と保存 */}
        <div className="sticky bottom-0 z-20 px-3 pt-2.5 material-bar" style={{ paddingBottom: 'max(12px, var(--sab))', borderTop: '0.5px solid var(--separator)' }}>
          <div className="flex items-center min-h-[34px]">
            {matches.length > 0 && (
              <div className="flex items-center mr-2 flex-shrink-0">
                {matches.slice(0, 3).map((e, i) => (
                  <div key={e.id} className="rounded-[9px]" style={{ marginLeft: i ? -10 : 0, border: '2px solid var(--bg-primary)', animation: 'swipePop 0.2s ease-out' }}><Thumb e={e} size={30} /></div>
                ))}
              </div>
            )}
            <span className="text-[13px] truncate">
              今ある予定だと
              <b key={matches.length} className="inline-block text-[17px] mx-1" style={{ color: 'var(--accent-text)', animation: 'countPop 0.25s ease-out' }}>{matches.length}件</b>
              が当たります
            </span>
          </div>
          <div className="flex items-center gap-3 mt-2">
            {toAdd.length > 0 && (
              <label className="flex items-center gap-2 flex-1 min-w-0">
                <Toggle checked={addNow} onChange={(v) => { haptic.select(); setAddPicked(v); }} />
                <span className="text-[13px] truncate">今ある{toAdd.length}件も入れる</span>
              </label>
            )}
            <button onClick={() => void onSave()} disabled={saving}
              className={`pressable px-7 py-3 rounded-full text-[15px] font-bold disabled:opacity-50 ${toAdd.length > 0 ? 'flex-shrink-0' : 'flex-1'}`}
              style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
