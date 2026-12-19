import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CalendarEvent } from '../types';
import { todayStr } from '../design/tokens';
import { momentsOf, monthMoney, type Mark } from '../components/board/boardModel';
import { buildWorkColorMap, eventColorFrom } from './workColors';
import { isBirthdayEvent } from './birthday';
import { stripWorkName } from './stripWorkName';
import { widgetTitle } from './widgetTitle';
import { LIDS, boardJpeg, layout, loadBoardConf, loadStickers, renderBoard, stickerPng, type BoardConf, type BoardMode, type Sticker } from './stickers';

// ホーム画面のウィジェット（2026-12-16 大型アップデート）へ渡すデータ。
// 画面を描くのはネイティブ側（ios/App/FanHiveWidget・Android の widget）。ここは ♡ した予定を渡すだけ。
// Android は本番の Web をそのまま表示しているので、プラグインの無い古いアプリからも読まれる。必ず widgetSupported() を見る

export type WidgetKind = 'next' | 'deadline' | 'calendar' | 'money' | 'board';
export type WidgetItem = { id: string; title: string; work: string | null; color: string | null; kind: 'deadline' | 'start' | 'release' | 'event' | 'birthday'; date: string; time: string | null };
/** 月ごとの目安。sum は [締切, 発売, 開催] の円。open は「〜」を付ける（値段に幅がある） */
export type WidgetMoney = { ym: string; yen: number; open: boolean; count: number; unpriced: number; sum: [number, number, number] };
/** marks は日ごとの [締切の数, ほかの予定の数]（カレンダーの点）。money と同じく今月から3か月ぶん＝しばらく開かなくても月が変わったら次を出せる */
export type WidgetData = { v: 1; items: WidgetItem[]; marks: Record<string, [number, number]>; money: WidgetMoney[]; photo: WidgetKind[]; /** ステッカーのボードの札の大きさ（lib/stickers.ts） */ board: { mode: BoardMode } };
export type WidgetState = {
  installed: WidgetKind[]; hasPhoto: boolean; /** ステッカーのボードを描ける版だけが返す */ hasBoard?: boolean; canPin: boolean; done: string[];
  /** 種類ごとの写真を受け付ける版（2026-12-20〜）だけが返す。自分だけの写真がある種類 */ photos?: WidgetKind[];
  /** ステッカーそのものを受け取って、置かれた大きさに合わせて並べる版（Android 1.3.2〜）だけが返す。持っているステッカーの id */ stickers?: string[];
};

const FanWidget = registerPlugin<{
  update(o: { data: string }): Promise<void>;
  setPhoto(o: { base64: string; kind?: WidgetKind }): Promise<void>;
  clearPhoto(o?: { kind?: WidgetKind }): Promise<void>;
  setStickers(o: { ids: string[]; seed: number; top: string; bottom: string; add: { id: string; base64: string }[] }): Promise<void>;
  setBoard(o: { S: string; M: string; L: string }): Promise<void>;
  clearBoard(): Promise<void>;
  getState(): Promise<WidgetState>;
  pin(o: { kind: WidgetKind }): Promise<void>;
}>('FanWidget');

export const widgetSupported = (): boolean => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('FanWidget');

const KIND: Partial<Record<Mark, WidgetItem['kind']>> = { '〆': 'deadline', '受': 'start', '発': 'release', 'イ': 'event', '行': 'event' };
const MAX_ITEMS = 60;

function timeOf(e: CalendarEvent, mark: Mark, day: string): string | null {
  if (mark === '〆') return e.schedules?.find((s) => s.kind === 'preorder' && s.end === day)?.endTime ?? e.preorderEndTime ?? null;
  if (mark === '受') return e.schedules?.find((s) => s.kind === 'preorder' && s.start === day)?.time ?? e.preorderStartTime ?? null;
  return e.schedules?.find((s) => s.kind === 'session' && s.start === day)?.time ?? (e.date === day ? e.time ?? null : null);
}

/** ♡ した予定を、今日からの「起きること」の順に並べる。自分だけの予定・誕生日・会期の終わりは入れない */
export function widgetItems(events: CalendarEvent[], today = todayStr()): WidgetItem[] {
  const colors = buildWorkColorMap();
  const out: WidgetItem[] = [];
  for (const e of events) {
    if (e.personal) continue;
    const color = eventColorFrom(colors, e);
    for (const m of momentsOf(e)) {
      const kind = isBirthdayEvent(e) ? 'birthday' : KIND[m.mark];
      if (!kind || m.day < today) continue;
      out.push({ id: e.id, title: widgetTitle(stripWorkName(e.title, e.workName)), work: e.workName || null, color: color.startsWith('#') ? color : null, kind, date: m.day, time: timeOf(e, m.mark, m.day)?.slice(0, 5) ?? null });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'));
}

const MONTHS = 3;
/** 今月から n か月の 'YYYY-MM' */
export function monthsFrom(today: string, n = MONTHS): string[] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: n }, (_, i) => `${y + Math.floor((m + i) / 12)}-${String(((m + i) % 12) + 1).padStart(2, '0')}`);
}

/** カレンダーの点。月の頭からの過ぎた日も入れる。行く日・自分の予定は、続く日すべてに付ける。終わりの日（終）は付けない */
export function widgetMarks(events: CalendarEvent[], today = todayStr()): Record<string, [number, number]> {
  const months = monthsFrom(today);
  const from = `${months[0]}-01`, to = `${months[months.length - 1]}-31`;
  const out: Record<string, [number, number]> = {};
  for (const e of events) {
    for (const m of momentsOf(e)) {
      if (m.mark === '終') continue;
      const end = (m.mark === '行' || m.mark === '自') && m.end && m.end > m.day ? m.end : m.day;
      const d = new Date(`${m.day < from ? from : m.day}T00:00:00`);
      for (let day = todayStr(d); day <= end && day <= to; d.setDate(d.getDate() + 1), day = todayStr(d)) {
        if (day < from) continue;
        (out[day] ??= [0, 0])[m.mark === '〆' ? 0 : 1]++;
      }
    }
  }
  return out;
}

/** 月ごとの目安（ボードの「◯月の目安」と同じ計算）。値段のある予定が無い月は入れない */
export function widgetMoney(events: CalendarEvent[], today = todayStr()): WidgetMoney[] {
  return monthsFrom(today).flatMap((ym) => {
    const m = monthMoney(events, ym, today);
    return m ? [{ ym, yen: m.total.yen, open: m.total.open, count: m.total.n, unpriced: m.unpriced, sum: [m.sum['〆'].yen, m.sum['発'].yen, m.sum['イ'].yen] as [number, number, number] }] : [];
  });
}

// 背景の写真と、それを敷くウィジェットの種類。元の写真はネイティブ側（端末の中）にだけ置き、ここには小さな控えだけを持つ。
// 前は全部に同じ1枚（PREVIEW_KEY）。2026-12-20 から、新しいアプリでは種類ごとに1枚（PREVIEW_KEY_<kind>）。自分だけの写真が無い種類は共通の1枚
const PREVIEW_KEY = 'fan_widget_photo_preview';
const PHOTO_KINDS_KEY = 'fan_widget_photo_kinds';
const previewKey = (kind?: WidgetKind) => (kind ? `${PREVIEW_KEY}_${kind}` : PREVIEW_KEY);
export const loadWidgetPreview = (kind?: WidgetKind): string | null => { try { return localStorage.getItem(previewKey(kind)); } catch { return null; } };
export function loadPhotoKinds(): WidgetKind[] {
  try { const v = JSON.parse(localStorage.getItem(PHOTO_KINDS_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export const savePhotoKinds = (kinds: WidgetKind[]): void => { try { localStorage.setItem(PHOTO_KINDS_KEY, JSON.stringify(kinds)); } catch { /* noop */ } };

/** 縦横比はそのまま、長い辺を size までに縮める。切るのは枠の形を知っているネイティブ側 */
async function fitJpeg(src: string, size: number, quality: number): Promise<string> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // 透明な PNG の下が黒くならないように
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

/** 写真をウィジェットに渡す。kind があればその種類だけ（種類ごとの写真を受け付ける版だけ）。端末の外には送らない。設定の画面で見せる小さな控えを返す */
export async function setWidgetPhoto(dataUrl: string, kind?: WidgetKind): Promise<string> {
  const full = await fitJpeg(dataUrl, 1200, 0.88);
  if (widgetSupported()) await FanWidget.setPhoto({ base64: full.slice(full.indexOf(',') + 1), ...(kind ? { kind } : {}) });
  const small = await fitJpeg(full, 640, 0.8);
  try { localStorage.setItem(previewKey(kind), small); } catch { /* 控えが無くてもウィジェットには入っている */ }
  return small;
}

/** kind が無ければ全部外す。kind があれば、その種類だけの写真を外す（共通の1枚が残っていればそれに戻る） */
export async function clearWidgetPhoto(kind?: WidgetKind): Promise<void> {
  if (widgetSupported()) await FanWidget.clearPhoto(kind ? { kind } : undefined);
  try {
    if (kind) localStorage.removeItem(previewKey(kind));
    else for (const k of ['', 'next', 'deadline', 'calendar', 'money'] as const) localStorage.removeItem(previewKey(k || undefined));
  } catch { /* noop */ }
  if (!kind) savePhotoKinds([]);
}

/** 予定が1件も無い間は、札を小さくしてステッカーで埋める（大きな札の場所を空けておくと、真ん中が抜けて見える） */
export const boardMode = (conf: BoardConf, empty: boolean): BoardMode => (empty ? 'stk' : conf.mode);
const BOARD_MODE_KEY = 'fan_sticker_board_mode';
/** 並べ方の版。並べ方を変えたら上げる（もう貼ってある人のボードも、次に開いたときに並べ直す） */
const BOARD_LAYOUT = '3';
const BOARD_LAYOUT_KEY = 'fan_sticker_board_layout';
/** 予定が0件になった・最初の1件が入ったときは、札の大きさが変わるので並べ直して渡す。並べ方を変えた版でも1回並べ直す */
async function refitBoard(empty: boolean): Promise<void> {
  const conf = loadBoardConf(), was = localStorage.getItem(BOARD_MODE_KEY);
  if (!was) return;
  // アプリを新しい版（ステッカーそのものを受け取る Android）にした人は、焼いた絵しか持っていないので、1回渡す
  const state = await widgetState();
  const upgraded = !!state?.hasBoard && state.stickers?.length === 0;
  if (!upgraded && was === boardMode(conf, empty) && localStorage.getItem(BOARD_LAYOUT_KEY) === BOARD_LAYOUT) return;
  await sendBoard((await loadStickers()).filter((s) => !conf.off.includes(s.id)), conf, empty);
}

/** ステッカーのボードの絵を3つの大きさで焼いて渡す。1枚も貼っていなければ外す。ボードの無い古いアプリでは何もしない */
export async function sendBoard(stickers: Sticker[], conf: BoardConf, empty: boolean): Promise<void> {
  const mode = boardMode(conf, empty);
  const state = widgetSupported() ? await widgetState() : null;
  if (state?.hasBoard === undefined) return;
  if (!stickers.length) { await FanWidget.clearBoard(); return; }
  // 新しい Android: ステッカーそのものを渡し、置かれた大きさに合わせてウィジェットが並べる（焼いた絵を広げると、形が違う大きさでは切れていた）
  if (state.stickers) {
    const have = new Set(state.stickers), lid = LIDS.find((l) => l[0] === conf.lid) ?? LIDS[0];
    const add = await Promise.all(stickers.filter((s) => !have.has(s.id)).map(async (s) => ({ id: s.id, base64: (await stickerPng(s)).split(',')[1] })));
    await FanWidget.setStickers({ ids: stickers.map((s) => s.id), seed: conf.seed, top: lid[2], bottom: lid[3], add });
    try { localStorage.setItem(BOARD_MODE_KEY, mode); localStorage.setItem(BOARD_LAYOUT_KEY, BOARD_LAYOUT); } catch { /* noop */ }
    return;
  }
  const out = {} as Record<'S' | 'M' | 'L', string>;
  for (const size of ['S', 'M', 'L'] as const) out[size] = boardJpeg(await renderBoard(stickers, await layout(stickers, size, mode, conf.seed), size, conf.lid)).split(',')[1];
  await FanWidget.setBoard(out);
  try { localStorage.setItem(BOARD_MODE_KEY, mode); localStorage.setItem(BOARD_LAYOUT_KEY, BOARD_LAYOUT); } catch { /* noop */ }
}

export function buildWidgetData(events: CalendarEvent[], today = todayStr()): WidgetData {
  const items = widgetItems(events, today).slice(0, MAX_ITEMS);
  return { v: 1, items, marks: widgetMarks(events, today), money: widgetMoney(events, today), photo: loadPhotoKinds(), board: { mode: boardMode(loadBoardConf(), !items.length) } };
}

let timer: ReturnType<typeof setTimeout> | undefined;
let last = '';
/** ♡ した予定が変わったとき・アプリを開いたときに呼ぶ（savedStore）。同じ中身なら送らない */
export function syncWidget(events: CalendarEvent[]): void {
  if (!widgetSupported()) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    const built = buildWidgetData(events), data = JSON.stringify(built);
    if (data === last) return;
    void FanWidget.update({ data }).then(() => { last = data; return refitBoard(!built.items.length); }).catch(() => {});
  }, 800);
}

export const widgetState = (): Promise<WidgetState | null> => (widgetSupported() ? FanWidget.getState().catch(() => null) : Promise.resolve(null));
export const pinWidget = (kind: WidgetKind): Promise<boolean> => FanWidget.pin({ kind }).then(() => true, () => false);
