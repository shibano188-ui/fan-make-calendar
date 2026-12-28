import { stripWorkName } from '../stripWorkName';
import { widgetTitle } from '../widgetTitle';
import { isBirthdayEvent } from '../birthday';
import { priceSpan } from '../affiliate';
import { todayStr } from '../../design/tokens';
import { momentsOf, monthMoney, type Mark } from '../../components/board/boardModel';
import type { CalendarEvent } from '../../types';
import type { ProfileExtras } from '../api';
import type { CardLook } from '.';
import type { Art, CardStyle, DayArt, OshiArt } from './types';

// 推しカードの保存（端末の中）と、予定・プロフィールから「絵に出る中身」への取り合わせ（2026-12-28）

export type OshiCard = {
  id: string;
  kind: 'oshi' | 'works';
  work: string;
  oshi: string;
  points: string[];
  /** 「2024-10」。空なら出さない */
  since: string;
  /** 「作品をならべる」の作品 */
  works: string[];
  /** ♡ した今月の予定を載せるか。ids は選んだ物（今月に1つも残っていなければ、こちらで3つ選ぶ） */
  goods: { on: boolean; ids: string[] };
  style: CardStyle; ink: string; photo: string | null; at: number;
};

export const CARD_MAX = 10, POINT_MAX = 3, WORKS_MAX = 5, GOODS_MAX = 3;
/** 打てる長さ。長いほど字が小さくなるので、絵で読める所まで */
export const LEN = { work: 40, oshi: 20, point: 10, word: 24 } as const;

const KEY = 'fan_oshi_cards_v1';
type Saved = { v: 1; name: string; cards: OshiCard[] };
const str = (v: unknown) => (typeof v === 'string' ? v : ''), strs = (v: unknown, n: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, n) : []);
function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return { v: 1, name: str(v.name), cards: (Array.isArray(v.cards) ? v.cards : []).filter((c) => !!c && typeof c.id === 'string').slice(0, CARD_MAX).map((c) => ({
      id: c.id, kind: c.kind === 'works' ? 'works' : 'oshi', work: str(c.work), oshi: str(c.oshi), points: strs(c.points, POINT_MAX), since: /^\d{4}-\d{2}$/.test(str(c.since)) ? c.since : '', works: strs(c.works, WORKS_MAX),
      goods: { on: !!c.goods?.on, ids: strs(c.goods?.ids, GOODS_MAX) }, style: c.style === 'tokudai' ? 'tokudai' : 'nifuda', ink: str(c.ink) || 'kinari', photo: str(c.photo) || null, at: typeof c.at === 'number' ? c.at : .5,
    })) };
  } catch { return { v: 1, name: '', cards: [] }; }
}
const store = (s: Saved): boolean => { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } };

export const loadCards = (): OshiCard[] => load().cards;
/** 絵に出す自分の名前の控え。表示名が届く前・圏外でも、前と同じ絵を出す */
export const cardName = (): string => load().name;
export function saveCardName(name: string): void { const s = load(); if (s.name !== name) store({ ...s, name }); }
/** 足す・直す。端末がいっぱいで置けなければ false */
export function saveCard(card: OshiCard): boolean {
  const s = load(), i = s.cards.findIndex((c) => c.id === card.id);
  if (i < 0 && s.cards.length >= CARD_MAX) return false;
  return store({ ...s, cards: i < 0 ? [...s.cards, card] : s.cards.map((c, n) => (n === i ? card : c)) });
}
export function removeCard(id: string): OshiCard[] { const s = load(), cards = s.cards.filter((c) => c.id !== id); store({ ...s, cards }); return cards; }

/** 新しい1枚。開いた時点で出来上がっているように、プロフィールとフォロー中の作品から埋める。2枚目からは、まだ使っていない作品で */
export function newCard(from: { oshi: string; favWorks: string; works: string[] }, others: OshiCard[]): OshiCard {
  const used = new Set(others.flatMap((c) => (c.kind === 'works' ? c.works : [c.work]))), first = !others.length;
  const work = (first ? splitWorks(from.favWorks)[0] : '') || from.works.find((w) => !used.has(w)) || from.works[0] || '';
  return { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, kind: 'oshi', work: work.slice(0, LEN.work), oshi: first ? from.oshi.slice(0, LEN.oshi) : '', points: [], since: '', works: from.works.slice(0, WORKS_MAX), goods: { on: false, ids: [] }, style: 'nifuda', ink: 'kinari', photo: null, at: .5 };
}
export const isBlank = (c: OshiCard): boolean => (c.kind === 'works' ? !c.works.some((w) => w.trim()) : !c.work.trim() && !c.oshi.trim());
export const lookOf = (c: OshiCard): CardLook => ({ style: c.style, ink: c.ink, photo: c.kind === 'works' ? null : c.photo, at: c.at });

const since = (ym: string, today: string): { since: string; years: string } => {
  const m = /^(\d{4})-(\d{2})$/.exec(ym); if (!m) return { since: '', years: '' };
  const n = (Number(today.slice(0, 4)) - Number(m[1])) * 12 + Number(today.slice(5, 7)) - Number(m[2]);
  return { since: `${m[1]}.${Number(m[2])}`, years: n < 0 ? '' : `${Math.floor(n / 12) + 1}年目` };
};
const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`;
const title = (e: CalendarEvent) => widgetTitle(stripWorkName(e.title, e.workName)).slice(0, 40);
const md = (day: string) => `${Number(day.slice(5, 7))}.${Number(day.slice(8))}`;

/** 載せられる物 = ♡ した予定のうち、今月に何かがある物。日の早い順（過ぎた物は後ろ） */
export function monthGoods(events: CalendarEvent[], today = todayStr()): { e: CalendarEvent; name: string; price?: string; date: string }[] {
  const ym = today.slice(0, 7), out: { e: CalendarEvent; name: string; price?: string; date: string; day: string }[] = [], paid = new Set((monthMoney(events, ym, today)?.items ?? []).map((i) => i.e.id));
  for (const e of events) {
    if (e.personal || isBirthdayEvent(e)) continue;
    const ms = momentsOf(e).filter((m) => m.mark !== '終' && m.mark !== '受' && m.day.startsWith(ym)).sort((a, b) => a.day.localeCompare(b.day)); if (!ms.length && !paid.has(e.id)) continue;
    const m = ms.find((x) => x.day >= today) ?? ms[0], span = priceSpan(e); if (!m) continue;
    out.push({ e, name: title(e), price: span && span.min > 0 ? yen(span.min) : undefined, date: md(m.day) + (m.end ? '〜' : ''), day: m.day });
  }
  return out.sort((a, b) => Number(a.day < today) - Number(b.day < today) || a.day.localeCompare(b.day));
}
/** 今どれが載るか（選んだ物が今月に残っていなければ、カードの作品の物から早い順に3つ） */
export const pickedGoods = (c: OshiCard, list: { e: CalendarEvent }[]): string[] => {
  const mine = c.goods.ids.filter((id) => list.some((g) => g.e.id === id)); if (mine.length) return mine;
  const same = (g: { e: CalendarEvent }) => g.e.workName === c.work;
  return [...list.filter(same), ...list.filter((g) => !same(g))].slice(0, GOODS_MAX).map((g) => g.e.id);
};

export function artOf(c: OshiCard, name: string, saved: CalendarEvent[] | null, today = todayStr()): Art {
  const s = since(c.since, today);
  if (c.kind === 'works') return { kind: 'works', name, works: c.works.map((w) => w.trim()).filter(Boolean), ...s };
  const art: OshiArt = { kind: 'oshi', name, oshi: c.oshi.trim(), work: c.work.trim(), points: c.points.map((p) => p.trim()).filter(Boolean), ...s };
  const list = c.goods.on && saved ? monthGoods(saved, today) : [];
  if (list.length) {
    const ids = pickedGoods(c, list), money = monthMoney(saved!, today.slice(0, 7), today);
    art.goods = { items: list.filter((g) => ids.includes(g.e.id)).map((g) => ({ name: g.name, price: g.price, date: g.price ? undefined : g.date })), more: list.length - ids.length, total: money ? yen(money.total.yen) : '' };
  }
  return art;
}

// ─── 名前を押した窓に出す分（1枚目だけ） ───
const JOIN = '、';
const splitWorks = (s: string) => s.split(/[、,，／/]/).map((w) => w.trim()).filter(Boolean);
/** 1枚目の中身を、公開プロフィールの欄に置く形にする。ならべる形には推しの欄が無いので、前に書いた推しは触らない */
export function profileOf(c: OshiCard): Partial<ProfileExtras> {
  if (c.kind === 'works') return { favWorks: c.works.map((w) => w.trim()).filter(Boolean).join(JOIN).slice(0, 200) || null, points: [], since: c.since || null };
  return { favWorks: c.work.trim() || null, oshi: c.oshi.trim() || null, points: c.points.map((p) => p.trim()).filter(Boolean), since: c.since || null };
}
/** ほかの人の推しカード。書いていない人は null */
export function profileArt(x: ProfileExtras | null, name: string, today = todayStr()): Art | null {
  const oshi = x?.oshi?.trim() ?? '', works = splitWorks(x?.favWorks ?? ''); if (!oshi && !works.length) return null;
  const s = since(x?.since ?? '', today);
  if (!oshi && works.length > 1) return { kind: 'works', name, works: works.slice(0, WORKS_MAX), ...s };
  return { kind: 'oshi', name, oshi, work: works[0] ?? '', points: x?.points ?? [], ...s };
}

// ─── 日めくり ───
const VERB: Partial<Record<Mark, string>> = { '発': '発売', '〆': '締切', 'イ': '開催', '行': '行く日', '受': '受付', '終': '終了' };
const WEEK = '日月火水木金土';
export type Day = { mark: Mark; verb: string; day: string; days: number };
/** 数えられる日。今日から先で、近い順・同じ呼び方は近い方だけ */
export function daysOf(e: CalendarEvent, today = todayStr()): Day[] {
  const out: Day[] = [];
  for (const m of momentsOf(e).filter((x) => x.day >= today).sort((a, b) => a.day.localeCompare(b.day))) {
    const verb = isBirthdayEvent(e) ? '誕生日' : VERB[m.mark]; if (!verb || out.some((d) => d.verb === verb)) continue;
    out.push({ mark: m.mark, verb, day: m.day, days: Math.round((Date.parse(m.day) - Date.parse(today)) / 86_400_000) });
  }
  return out;
}
export function dayArt(e: CalendarEvent, workName: string, d: Day, o: { word: string; price: boolean }): DayArt {
  const span = priceSpan(e);
  return { kind: 'day', work: workName, item: title({ ...e, workName }), days: d.days, verb: d.verb, date: `${md(d.day)} ${WEEK[new Date(`${d.day}T00:00:00`).getDay()]}`, no: d.days ? Math.max(1, 31 - d.days) : 31, price: o.price && span && span.min > 0 ? yen(span.min) : undefined, word: o.word.trim() || undefined };
}
export const hasPrice = (e: CalendarEvent): boolean => (priceSpan(e)?.min ?? 0) > 0;
