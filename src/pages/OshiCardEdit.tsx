import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import SubPageHeader from '../components/SubPageHeader';
import Chip from '../components/ui/Chip';
import Toggle from '../components/ui/Toggle';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';
import CardActions from '../components/card/CardActions';
import CardImage from '../components/card/CardImage';
import { PhotoField, Row, StylePicker, TextRow } from '../components/card/CardControls';
import { useAuth } from '../contexts/AuthContext';
import { getProfileExtras, getUserPublicProfile, listAllParticipatedWorks, saveProfileExtras } from '../lib/api';
import { useBackToClose } from '../lib/backStack';
import { removePhoto } from '../lib/card';
import { artOf, CARD_MAX, cardName, GOODS_MAX, isBlank, LEN, loadCards, lookOf, monthGoods, newCard, pickedGoods, POINT_MAX, profileOf, removeCard, saveCard, saveCardName, WORKS_MAX, type OshiCard } from '../lib/card/cards';
import { haptic } from '../lib/haptics';
import { loadSaved } from '../lib/savedStore';
import { logMoment } from '../lib/screenLog';
import type { CalendarEvent } from '../types';

// 推しカードを作る・直す（2026-12-28 柴野「推しカードと日めくりのデザインは良さげ。複数作りたい人も多そう」）。
// 開いた時点で1枚出来ていて、変えたい所だけ変える。中身は端末の中に保存し、1枚目の 作品・推し・推しポイント・いつから だけを
// 公開プロフィール（名前を押した窓）に写す

const YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: YEAR - 1979 }, (_, i) => String(YEAR - i));
const selectStyle = { backgroundColor: 'transparent', color: 'var(--input-text)' };

export default function OshiCardEdit() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const [cards, setCards] = useState(loadCards);
  const id = params.get('id');
  const [card, setCard] = useState<OshiCard | null>(() => cards.find((c) => c.id === id) ?? null);
  const saved = cards.find((c) => c.id === card?.id) ?? null;
  // 開いた時の中身。ここから変わっていれば、戻る前に確かめる
  const base = useRef(JSON.stringify(card));
  // 読めたプロフィール。読めなかった時（圏外など）に、前に書いた推し・作品を空で上書きしないため
  const known = useRef({ oshi: false, favWorks: false });
  const [name, setName] = useState(cardName);
  const [works, setWorks] = useState<string[]>([]);
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [other, setOther] = useState('');

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void loadSaved(user.id).then((e) => { if (alive) setEvents(e); }).catch(() => {});
    void Promise.all([
      getUserPublicProfile(user.id).then((p) => p.displayName).catch(() => null),
      getProfileExtras(user.id),
      listAllParticipatedWorks(user.id).then((w) => w.map((x) => x.name)).catch(() => [] as string[]),
    ]).then(([n, x, w]) => {
      if (!alive) return;
      if (n) { setName(n); saveCardName(n); }
      setWorks(w);
      known.current = { oshi: !!x.oshi, favWorks: !!x.favWorks };
      setCard((c) => { if (c) return c; const made = newCard({ oshi: x.oshi ?? '', favWorks: x.favWorks ?? '', works: w }, cards); base.current = JSON.stringify(made); return made; });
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
      writing.current = saveProfileExtras(user.id, p).catch(() => {});
    }
    base.current = JSON.stringify(card);
    setCards(loadCards());
    return true;
  };
  const done = async () => {
    haptic.select();
    if (!save()) return;
    // 戻った先のマイページが書く前のプロフィールを読まないように、少しだけ待つ
    await Promise.race([writing.current, new Promise((r) => setTimeout(r, 1200))]);
    back();
  };
  const leave = async () => {
    if (dirty && !(await confirm({ title: '保存せずに戻りますか？', confirmLabel: '戻る' }))) return;
    if (card?.photo && card.photo !== saved?.photo) removePhoto(card.photo);
    back();
  };
  useBackToClose(dirty, () => void leave());
  const remove = async () => {
    if (!saved || !(await confirm({ title: 'この推しカードを消しますか？', confirmLabel: '消す', destructive: true }))) return;
    const rest = removeCard(saved.id);
    for (const p of new Set([saved.photo, card?.photo])) if (p) removePhoto(p);
    // 1枚目を消したら、窓には次の1枚目を出す。もう無ければ、推しカードで足した分だけを消す
    if (first && user) void saveProfileExtras(user.id, rest[0] ? profileOf(rest[0]) : { points: [], since: null }).catch(() => {});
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
        <button onClick={() => void done()} disabled={!card || isBlank(card)} className="pressable mr-2 rounded-full px-4 h-[34px] text-[13px] font-bold disabled:opacity-40"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>保存</button>
      } />
      <div className="mx-auto mt-2 w-[64%] max-w-[280px]">
        <CardImage art={art} look={card ? lookOf(card) : { style: 'nifuda', ink: 'kinari' }} alt="推しカード" onDraw={setBlob} />
      </div>
      {card && (
        <>
          <div className="mt-2"><CardActions art={art} blob={blob} from="edit" onBefore={save} /></div>
          <div className="mt-3 px-4"><StylePicker style={card.style} ink={card.ink} onChange={(style, ink) => set({ style, ink })} /></div>
          {first && <p className="mt-4 px-4 text-[11px] text-label-secondary">プロフィールに表示されます</p>}

          <div className="px-4 mt-3">
            <div role="radiogroup" aria-label="形" className="flex gap-2 pb-3">
              <Chip active={card.kind === 'oshi'} onClick={() => { haptic.select(); set({ kind: 'oshi' }); }}>推しを1人</Chip>
              <Chip active={card.kind === 'works'} onClick={() => { haptic.select(); set({ kind: 'works' }); }}>作品をならべる</Chip>
            </div>

            {card.kind === 'oshi' ? (
              <>
                <TextRow label="作品" value={card.work} max={LEN.work} onChange={(work) => set({ work })} />
                {works.length > 0 && (
                  <div className="-mx-4 px-4 pb-3 flex gap-1.5 overflow-x-auto no-scrollbar">
                    {works.map((w) => <Chip key={w} active={w === card.work} onClick={() => { haptic.select(); set({ work: w.slice(0, LEN.work) }); }}>{w}</Chip>)}
                  </div>
                )}
                <TextRow label="推し" value={card.oshi} max={LEN.oshi} onChange={(oshi) => set({ oshi })} />
                <div className="flex items-center gap-3 min-h-[48px]" style={{ borderTop: '0.5px solid var(--separator)' }}>
                  <span className="w-[92px] flex-shrink-0 text-[15px]">推しポイント</span>
                  <div className="flex min-w-0 flex-1 gap-3">
                    {Array.from({ length: POINT_MAX }, (_, i) => (
                      <input key={i} aria-label={`推しポイント${i + 1}`} value={card.points[i] ?? ''} maxLength={LEN.point}
                        onChange={(e) => set({ points: Array.from({ length: POINT_MAX }, (_x, n) => (n === i ? e.target.value : card.points[n] ?? '')) })}
                        className="min-w-0 flex-1 bg-transparent py-1.5 text-[16px] font-bold outline-none" style={{ color: 'var(--input-text)', borderBottom: '1px solid var(--border-default)', borderRadius: 0 }} />
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <Row>
                <div className="flex items-baseline gap-2"><span className="text-[15px]">作品</span><span className="text-[11px] text-label-secondary">複数選択可（{WORKS_MAX}つまで）</span></div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[...new Set([...card.works, ...works])].map((w) => <Chip key={w} active={card.works.includes(w)} onClick={() => { haptic.select(); toggleWork(w); }}><span className="max-w-[280px] truncate leading-tight">{w}</span></Chip>)}
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <input aria-label="ほかの作品" value={other} maxLength={LEN.work} onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) addOther(); }}
                    className="min-w-0 flex-1 bg-transparent py-1.5 text-[16px] font-bold outline-none" style={{ color: 'var(--input-text)', borderBottom: '1px solid var(--border-default)', borderRadius: 0 }} />
                  <button onClick={addOther} disabled={!other.trim() || card.works.length >= WORKS_MAX} className="pressable tap-44 text-[13px] font-bold disabled:opacity-40">足す</button>
                </div>
              </Row>
            )}

            <div className="flex items-center gap-3 min-h-[48px]" style={{ borderTop: '0.5px solid var(--separator)' }}>
              <span className="w-[92px] flex-shrink-0 text-[15px]">いつから</span>
              <select aria-label="年" value={card.since.slice(0, 4)} onChange={(e) => set({ since: e.target.value ? `${e.target.value}-${card.since.slice(5) || '01'}` : '' })} className="py-2 text-[16px] font-bold outline-none" style={selectStyle}>
                <option value="">なし</option>
                {YEARS.map((y) => <option key={y} value={y}>{y}年</option>)}
              </select>
              {card.since && (
                <select aria-label="月" value={card.since.slice(5)} onChange={(e) => set({ since: `${card.since.slice(0, 4)}-${e.target.value}` })} className="py-2 text-[16px] font-bold outline-none" style={selectStyle}>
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
