import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import SubPageHeader from '../components/SubPageHeader';
import Chip from '../components/ui/Chip';
import Toggle from '../components/ui/Toggle';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';
import CardActions from '../components/card/CardActions';
import CardImage from '../components/card/CardImage';
import CardTop from '../components/card/CardTop';
import { Field, PhotoField, Row, StylePicker, TextRow, toCard } from '../components/card/CardControls';
import { useAuth } from '../contexts/AuthContext';
import { getProfileExtras, getUserPublicProfile, listAllParticipatedWorks, saveProfileExtras } from '../lib/api';
import { useBackToClose } from '../lib/backStack';
import { removePhoto } from '../lib/card';
import { artOf, CARD_MAX, cardName, GOODS_MAX, isBlank, LEN, loadCards, lookOf, monthGoods, newCard, pickedGoods, POINT_MAX, profileOf, removeCard, saveCard, saveCardName, WORKS_MAX, type OshiCard } from '../lib/card/cards';
import { useTryInk } from '../lib/card/tryInk';
import { haptic } from '../lib/haptics';
import { peekFollows, peekMine } from '../lib/mineCache';
import { loadSaved, peekSaved } from '../lib/savedStore';
import { logMoment } from '../lib/screenLog';
import type { CalendarEvent } from '../types';

// 推しカードを作る・直す（2026-12-28 柴野「推しカードと日めくりのデザインは良さげ。複数作りたい人も多そう」）。
// 開いた時点で1枚出来ていて、変えたい所だけ変える。中身は端末の中に保存し、1枚目の 作品・推し・推しポイント・いつから だけを
// 公開プロフィール（名前を押した窓）に写す

const YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: YEAR - 1979 }, (_, i) => String(YEAR - i));
const POINT_HINT = ['声', '笑い方', '髪型'];
const selectStyle = { backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' };

export default function OshiCardEdit() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const confirm = useConfirm();
  const toast = useToast();
  const [cards, setCards] = useState(loadCards);
  const id = params.get('id');
  // 新しい1枚も、プロフィールとフォロー中の控えが両方あれば待たずに出す
  const [mine] = useState(() => (user ? peekMine(user.id) : null)), [follows] = useState(() => (user ? peekFollows(user.id)?.map((w) => w.name) ?? null : null));
  const [card, setCard] = useState<OshiCard | null>(() => cards.find((c) => c.id === id) ?? (mine && follows ? newCard({ oshi: mine.oshi, favWorks: mine.favWorks, works: follows }, cards) : null));
  const saved = cards.find((c) => c.id === card?.id) ?? null;
  // 開いた時・最後に保存した時の中身。ここから変わっていれば、出る時に保存する
  const base = useRef(JSON.stringify(card));
  // 読めたプロフィール。読めなかった時（圏外など）に、前に書いた物を空で上書きしないため
  const known = useRef({ read: false, oshi: false, favWorks: false });
  const [name, setName] = useState(() => mine?.name || cardName());
  const [works, setWorks] = useState<string[]>(follows ?? []);
  const [events, setEvents] = useState<CalendarEvent[] | null>(() => (user ? peekSaved(user.id) : null));
  const [blob, setBlob] = useState<Blob | null>(null);
  const [other, setOther] = useState('');

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void loadSaved(user.id).then((e) => { if (alive) setEvents(e); }).catch(() => {});
    void Promise.all([
      getUserPublicProfile(user.id).then((p) => p.displayName).catch(() => null),
      // 読めなくても札は作れるように（known が立たないので、書いてある推しを空で上書きしない）
      getProfileExtras(user.id).catch(() => null),
      listAllParticipatedWorks(user.id).then((w) => w.map((x) => x.name)).catch(() => null),
    ]).then(([n, x, w]) => {
      if (!alive) return;
      if (n) { setName(n); saveCardName(n); }
      if (w) setWorks(w);
      known.current = { read: !!x, oshi: !!x?.oshi, favWorks: !!x?.favWorks };
      const was = base.current;
      setCard((c) => {
        // 控えから出した1枚は、まだ触っていなければ、読めた中身にする
        if (c && !(x && w && JSON.stringify(c) === was && !loadCards().some((s) => s.id === c.id))) return c;
        const made = { ...newCard({ oshi: x?.oshi ?? '', favWorks: x?.favWorks ?? '', works: w ?? [] }, cards), ...(c && { id: c.id }) };
        base.current = JSON.stringify(made); return made;
      });
    });
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const goods = useMemo(() => monthGoods(events ?? []), [events]);
  const art = useMemo(() => (card && !isBlank(card) ? artOf(card, name, events) : null), [card, name, events]);
  const first = !!card && (cards.length === 0 || cards[0].id === card.id);
  const dirty = !!card && JSON.stringify(card) !== base.current;
  // リンクから直接開いた時は戻り先が無いので、マイページへ
  const back = () => { if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1); else navigate('/mypage', { replace: true }); };
  const set = (p: Partial<OshiCard>) => setCard((c) => (c ? { ...c, ...p } : c));

  const ink = useTryInk(card ? lookOf(card) : { style: 'nifuda', ink: 'kinari' }, (style, ink) => set({ style, ink }));

  const gone = useRef(false);
  const writing = useRef<Promise<void>>(Promise.resolve());
  const save = (): boolean => {
    if (!card || isBlank(card)) return false;
    if (!saveCard(card)) { toast('保存できませんでした', 'error'); return false; }
    if (saved?.photo && saved.photo !== card.photo) removePhoto(saved.photo);
    if (!saved) logMoment(`/card/new/${card.kind}`);
    // プロフィールに写せなくても（圏外など）、カードの保存は出来ている
    if (first && user) {
      const p = profileOf(card);
      if (!p.oshi && !known.current.oshi) delete p.oshi;
      if (!p.favWorks && !known.current.favWorks) delete p.favWorks;
      // この2つは新しい札に写さないので、札に書いてあった物を消した時だけ、空で書く
      if (!known.current.read && !p.points?.length && !saved?.points.length) delete p.points;
      if (!known.current.read && !p.since && !saved?.since) delete p.since;
      writing.current = saveProfileExtras(user.id, p, { late: true }).catch(() => {});
    }
    base.current = JSON.stringify(card);
    setCards(loadCards());
    return true;
  };
  // 「完了」。戻る矢印も同じで、直した中身は保存して出る（見ただけの新しい札は足さない）
  const leave = async (add = false) => {
    let kept = true;
    if ((dirty || (add && !saved)) && !save()) {
      // 作品も推しも空にした時・端末がいっぱいの時だけ、保存できずに出る事になる
      if (!(await confirm({ title: '保存せずに戻りますか？', confirmLabel: '戻る' }))) return;
      kept = false;
      gone.current = true;
      if (card?.photo && card.photo !== saved?.photo) removePhoto(card.photo);
    }
    // 戻った先のマイページが書く前のプロフィールを読まないように、少しだけ待つ
    await Promise.race([writing.current, new Promise((r) => setTimeout(r, 1200))]);
    // ホームの「つぎの1つ」から作った時は、押した所ではなく、カードのあるマイページへ（「X で共有」もそこにある）
    if (add && kept && (location.state as { from?: string } | null)?.from === 'next') navigate('/mypage', { replace: true });
    else back();
  };
  // 矢印を通らずに出る時（ブラウザの戻る・通知から別の画面・アプリを閉じる）も保存する
  const flush = useRef(() => {});
  flush.current = () => { if (dirty && !gone.current) save(); };
  useEffect(() => {
    const now = () => flush.current(), hide = () => { if (document.visibilityState === 'hidden') now(); };
    // 戻った先が読む前に書けるよう、ルーターより先に受ける
    window.addEventListener('popstate', now, true); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('popstate', now, true); document.removeEventListener('visibilitychange', hide); now(); };
  }, []);
  useBackToClose(dirty, () => void leave());
  const remove = async () => {
    if (!saved || !(await confirm({ title: 'この推しカードを消しますか？', confirmLabel: '消す', destructive: true }))) return;
    gone.current = true;
    const rest = removeCard(saved.id);
    for (const p of new Set([saved.photo, card?.photo])) if (p) removePhoto(p);
    // 1枚目を消したら、窓には次の1枚目を出す。もう無ければ、推しカードで足した分だけを消す
    if (first && user) void saveProfileExtras(user.id, rest[0] ? profileOf(rest[0]) : { points: [], since: null }, { late: true }).catch(() => {});
    back();
  };

  if (!saved && cards.length >= CARD_MAX) return (
    <div className="min-h-[100dvh]"><SubPageHeader title="推しカード" /><p className="px-4 pt-10 text-center text-[15px] text-label-secondary">推しカードは{CARD_MAX}枚までです</p></div>
  );
  const picked = card ? pickedGoods(card, goods) : [];
  const toggleWork = (w: string) => card && set({ works: card.works.includes(w) ? card.works.filter((x) => x !== w) : [...card.works, w].slice(0, WORKS_MAX) });
  const addOther = () => { const w = other.trim(); if (!card || !w || card.works.length >= WORKS_MAX) return; if (!card.works.includes(w)) toggleWork(w); setOther(''); };

  return (
    <div className="min-h-[100dvh] pb-12" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <SubPageHeader title="推しカード" onBack={() => void leave()} right={
        <button onClick={() => { haptic.select(); void leave(true); }} disabled={!card || isBlank(card)} className="pressable tap-h44 mr-2 rounded-full px-4 h-[34px] text-[13px] font-bold disabled:opacity-40"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>完了</button>
      } />
      <CardTop><CardImage art={art} look={ink.look} alt="推しカード" onDraw={setBlob} /></CardTop>
      {card && (
        <>
          <div className="mt-2"><CardActions art={art} look={ink.look} ready={!!art && !!blob} from="edit" onBefore={save} buy={ink.buy} /></div>
          <div className="mt-5 px-4"><StylePicker art={art} look={ink.look} onChange={ink.pick} /></div>
          {first && <p className="mt-4 px-4 text-[11px] text-label-secondary">プロフィールに表示されます</p>}

          <div className="px-4 mt-3">
            <div role="radiogroup" aria-label="形" className="flex gap-2 pb-3">
              <Chip active={card.kind === 'oshi'} onClick={() => { haptic.select(); set({ kind: 'oshi' }); }}>推しを1人</Chip>
              <Chip active={card.kind === 'works'} onClick={() => { haptic.select(); set({ kind: 'works' }); }}>作品をならべる</Chip>
            </div>

            {card.kind === 'oshi' ? (
              <>
                <TextRow label="作品" value={card.work} max={LEN.work} placeholder="作品名" onChange={(work) => set({ work })} />
                {works.length > 0 && (
                  <div className="-mx-4 px-4 pb-3 flex gap-1.5 overflow-x-auto no-scrollbar">
                    {works.map((w) => <Chip key={w} active={w === card.work} onClick={() => { haptic.select(); set({ work: w.slice(0, LEN.work) }); }}>{w}</Chip>)}
                  </div>
                )}
                <TextRow label="推し" value={card.oshi} max={LEN.oshi} placeholder="名前" onChange={(oshi) => set({ oshi })} onDone={toCard} />
                <Row>
                  <div data-field>
                    <span className="block text-[15px]">推しポイント</span>
                    <div className="mt-2 flex gap-2">
                      {Array.from({ length: POINT_MAX }, (_, i) => (
                        <Field key={i} aria-label={`推しポイント${i + 1}`} value={card.points[i] ?? ''} maxLength={LEN.point} placeholder={POINT_HINT[i]}
                          onChange={(v) => set({ points: Array.from({ length: POINT_MAX }, (_x, n) => (n === i ? v : card.points[n] ?? '')) })} />
                      ))}
                    </div>
                  </div>
                </Row>
              </>
            ) : (
              <Row>
                <div className="flex items-baseline gap-2"><span className="text-[15px]">作品</span><span className="text-[11px] text-label-secondary">複数選択可（{WORKS_MAX}つまで）</span></div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[...new Set([...card.works, ...works])].map((w) => <Chip key={w} active={card.works.includes(w)} onClick={() => { haptic.select(); toggleWork(w); }}><span className="max-w-[280px] truncate leading-tight">{w}</span></Chip>)}
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <Field aria-label="ほかの作品" value={other} maxLength={LEN.work} placeholder="ほかの作品" enterKeyHint="enter" onChange={setOther} onEnter={addOther} />
                  <button onClick={addOther} disabled={!other.trim() || card.works.length >= WORKS_MAX} className="pressable tap-h44 flex-shrink-0 rounded-full px-3.5 h-[34px] text-[13px] font-bold disabled:opacity-40" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>足す</button>
                </div>
              </Row>
            )}

            <div className="flex items-center gap-3 py-2" style={{ borderTop: '0.5px solid var(--separator)' }}>
              <span className="w-[72px] flex-shrink-0 text-[15px]">いつから</span>
              <select aria-label="年" value={card.since.slice(0, 4)} onChange={(e) => set({ since: e.target.value ? `${e.target.value}-${card.since.slice(5) || '01'}` : '' })} className="h-11 rounded-[12px] px-3 text-[16px] outline-none" style={selectStyle}>
                <option value="">なし</option>
                {YEARS.map((y) => <option key={y} value={y}>{y}年</option>)}
              </select>
              {card.since && (
                <select aria-label="月" value={card.since.slice(5)} onChange={(e) => set({ since: `${card.since.slice(0, 4)}-${e.target.value}` })} className="h-11 rounded-[12px] px-3 text-[16px] outline-none" style={selectStyle}>
                  {Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1).padStart(2, '0')}>{i + 1}月</option>)}
                </select>
              )}
            </div>

            {card.kind === 'oshi' && (
              <>
                {goods.length > 0 && (
                  <Row>
                    <div className="flex items-center gap-3">
                      <span className="flex-1"><span className="block text-[15px]">買う物</span><span className="block text-[11px] text-label-secondary">今月の ♡ から{GOODS_MAX}つまで</span></span>
                      <Toggle checked={card.goods.on} onChange={(on) => { haptic.select(); set({ goods: { ...card.goods, on } }); }} />
                    </div>
                    {card.goods.on && (
                      <div className="mt-2">
                        {goods.slice(0, 30).map((g) => {
                          const on = picked.includes(g.e.id), full = !on && picked.length >= GOODS_MAX;
                          return (
                            <button key={g.e.id} role="checkbox" aria-checked={on} disabled={full || (on && picked.length === 1)}
                              onClick={() => { haptic.select(); set({ goods: { on: true, ids: on ? picked.filter((x) => x !== g.e.id) : [...picked, g.e.id] } }); }}
                              className="pressable flex w-full items-center gap-2 min-h-[44px] text-left" style={{ opacity: full ? .4 : 1 }}>
                              <Check size={16} style={{ visibility: on ? 'visible' : 'hidden' }} />
                              <span className="min-w-0 flex-1 truncate text-[15px]">{g.name}</span>
                              <span className="num text-[13px] text-label-secondary">{g.price ?? g.date}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </Row>
                )}
                <Row><PhotoField photo={card.photo} at={card.at} keepOld={saved?.photo} onChange={(photo, at) => set({ photo, at })} /></Row>
              </>
            )}
            {saved && <Row><button onClick={() => void remove()} className="pressable tap-44 py-1 text-[15px]" style={{ color: 'var(--color-destructive)' }}>この推しカードを消す</button></Row>}
          </div>
        </>
      )}
    </div>
  );
}
