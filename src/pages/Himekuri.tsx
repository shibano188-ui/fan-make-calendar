import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import SubPageHeader from '../components/SubPageHeader';
import Chip from '../components/ui/Chip';
import LineLoader from '../components/ui/LineLoader';
import LoadFailed from '../components/ui/LoadFailed';
import Toggle from '../components/ui/Toggle';
import CardActions from '../components/card/CardActions';
import CardImage from '../components/card/CardImage';
import CardTop from '../components/card/CardTop';
import { PhotoField, Row, StylePicker, TextRow } from '../components/card/CardControls';
import { useLoadGate } from '../hooks/useLoadGate';
import { getEventById, getWorkById, listEventSchedules, listEventVisits } from '../lib/api';
import { removePhoto } from '../lib/card';
import { dayArt, daysOf, hasPrice, LEN } from '../lib/card/cards';
import { useTryInk } from '../lib/card/tryInk';
import type { CardStyle } from '../lib/card/types';
import { haptic } from '../lib/haptics';
import { loadSaved, peekSaved } from '../lib/savedStore';
import type { CalendarEvent } from '../types';

// 日めくりカレンダー（2026-12-28）。予定の「発売まで あと 12 日」を1枚の画像にして、X で共有する。
// /himekuri/:id は予定の詳細の「共有」から、/himekuri はカレンダーの「画像をつくる」から（♡ した予定を選ぶ）

const LOOK_KEY = 'fan_himekuri_look_v1';
const loadLook = (): { style: CardStyle; ink: string } => {
  try { const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? '{}'); return { style: v.style === 'tokudai' ? 'tokudai' : 'nifuda', ink: typeof v.ink === 'string' ? v.ink : 'kinari' }; }
  catch { return { style: 'nifuda', ink: 'kinari' }; }
};
const Message = ({ children }: { children: string }) => <p className="px-4 pt-10 text-center text-[15px] text-label-secondary">{children}</p>;

export default function Himekuri() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="min-h-[100dvh] pb-12" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <SubPageHeader title="日めくりカレンダー" />
      {id ? <Make key={id} id={id} /> : <Choose />}
    </div>
  );
}

function Choose() {
  const { user, lost, tries, retry } = useLoadGate();
  const navigate = useNavigate();
  const [events, setEvents] = useState<CalendarEvent[] | null>(() => (user ? peekSaved(user.id) : null));
  // 控えだけの間は、0件でも「まだありません」と言わない
  const [fresh, setFresh] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    setFailed(false);
    setEvents((cur) => cur ?? peekSaved(user.id));
    loadSaved(user.id).then((e) => { if (alive) { setEvents(e); setFresh(true); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (events ?? []).filter((e) => !e.personal).flatMap((e) => { const d = daysOf(e)[0]; return d ? [{ e, d }] : []; }).sort((a, b) => a.d.days - b.d.days), [events]);
  if (!rows.length && !fresh) return failed || lost ? <LoadFailed onRetry={retry} /> : <div className="flex justify-center pt-16"><LineLoader /></div>;
  if (!rows.length) return <Message>これからの ♡ した予定はまだありません</Message>;
  return (
    <div className="px-4 pt-1">
      {rows.map(({ e, d }) => (
        <button key={e.id} onClick={() => { haptic.select(); navigate(`/himekuri/${e.id}`); }} className="pressable flex w-full items-center gap-3 min-h-[64px] text-left" style={{ borderBottom: '0.5px solid var(--separator)' }}>
          <span className="w-[84px] flex-shrink-0 text-center">
            {d.days ? <><span className="mr-0.5 text-[11px] font-bold">あと</span><span className="num text-[24px] font-extrabold leading-none">{d.days}</span><span className="ml-0.5 text-[11px] font-bold">日</span></> : <span className="text-[17px] font-extrabold">今日</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold leading-snug line-clamp-2">{e.title}</span>
            <span className="block truncate text-[11px] text-label-secondary">{d.verb}{e.workName ? `・${e.workName}` : ''}</span>
          </span>
          <ChevronRight size={16} className="flex-shrink-0 text-label-tertiary" />
        </button>
      ))}
    </div>
  );
}

function Make({ id }: { id: string }) {
  const { user, lost, tries, retry } = useLoadGate();
  const [params] = useSearchParams();
  // ♡ した予定は、端末の控え（日程・行く日・作品名まで入っている）から先に描く。探すの控えは日程が無く、違う日が先に出るので使わない
  const kept = (uid?: string) => (uid ? peekSaved(uid)?.find((e) => e.id === id) : undefined);
  const [ev, setEv] = useState<CalendarEvent | null | undefined>(() => kept(user?.id));
  const [work, setWork] = useState(ev?.workName ?? '');
  const [failed, setFailed] = useState(false);
  const [verb, setVerb] = useState(params.get('d') ?? '');
  const [look, setLook] = useState(loadLook);
  const [photo, setPhoto] = useState<{ id: string | null; at: number }>({ id: null, at: .5 });
  const [word, setWord] = useState('');
  const [price, setPrice] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    const was = ev ?? kept(user?.id);
    if (was && !ev) { setEv(was); setWork(was.workName ?? ''); }
    (async () => {
      const [e, schedules, visits] = await Promise.all([getEventById(id), listEventSchedules([id]).catch(() => was?.schedules ?? []), user ? listEventVisits(id, user.id).catch(() => was?.visits ?? []) : []]);
      const name = e?.workId ? (await getWorkById(e.workId).catch(() => null))?.name ?? '' : '';
      if (!alive) return;
      setWork((old) => name || old); setEv(e && { ...e, schedules, visits });
    })().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [id, user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  // 日めくりの写真はこの場かぎり（保存しておく物が無い）
  useEffect(() => () => { if (photo.id) removePhoto(photo.id); }, [photo.id]);

  const days = useMemo(() => (ev ? daysOf(ev) : []), [ev]);
  const day = days.find((d) => d.verb === verb) ?? days[0];
  const art = useMemo(() => (ev && day ? dayArt(ev, work, day, { word, price }) : null), [ev, work, day, word, price]);
  const ink = useTryInk({ ...look, photo: photo.id, at: photo.at }, (style, ink) => { const v = { style, ink }; setLook(v); try { localStorage.setItem(LOOK_KEY, JSON.stringify(v)); } catch { /* 次も最初の組で開くだけ */ } });
  if (ev === undefined) return failed || lost ? <LoadFailed onRetry={retry} /> : <div className="flex justify-center pt-16"><LineLoader /></div>;
  if (!ev) return <Message>見つかりませんでした</Message>;
  if (!day) return <Message>これからの日付がありません</Message>;
  return (
    <>
      <CardTop><CardImage art={art} look={ink.look} alt="日めくりカレンダー" onDraw={setBlob} /></CardTop>
      <div className="mt-2"><CardActions art={art} look={ink.look} ready={!!blob} from="item" buy={ink.buy} /></div>
      <div className="mt-5 px-4">
        <StylePicker art={art} look={ink.look} onChange={ink.pick} />
      </div>
      <div className="mt-5 px-4">
        {days.length > 1 && (
          <div role="radiogroup" aria-label="数える日" className="flex flex-wrap gap-2 pb-3">
            {days.map((d) => <Chip key={d.verb} active={d.verb === day.verb} onClick={() => { haptic.select(); setVerb(d.verb); }}>{d.verb}</Chip>)}
          </div>
        )}
        <TextRow label="ひとこと" value={word} max={LEN.word} onChange={setWord} />
        {hasPrice(ev) && <Row><div className="flex items-center gap-3"><span className="flex-1 text-[15px]">値段</span><Toggle checked={price} onChange={(v) => { haptic.select(); setPrice(v); }} /></div></Row>}
        <Row><PhotoField photo={photo.id} at={photo.at} onChange={(p, at) => setPhoto({ id: p, at })} /></Row>
      </div>
    </>
  );
}
