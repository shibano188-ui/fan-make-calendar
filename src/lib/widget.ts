import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CalendarEvent } from '../types';
import { todayStr } from '../design/tokens';
import { momentsOf, type Mark } from '../components/board/boardModel';
import { buildWorkColorMap, eventColorFrom } from './workColors';
import { isBirthdayEvent } from './birthday';
import { stripWorkName } from './stripWorkName';

// ホーム画面のウィジェット（2026-12-16 大型アップデート）へ渡すデータ。
// 画面を描くのはネイティブ側（ios/App/FanHiveWidget・Android の widget）。ここは ♡ した予定を渡すだけ。
// Android は本番の Web をそのまま表示しているので、プラグインの無い古いアプリからも読まれる。必ず widgetSupported() を見る

export type WidgetKind = 'next' | 'focus' | 'deadline';
export type WidgetItem = { id: string; title: string; work: string | null; color: string | null; kind: 'deadline' | 'start' | 'release' | 'event' | 'birthday'; date: string; time: string | null };
export type WidgetData = { v: 1; items: WidgetItem[]; focus: WidgetItem | null };
export type WidgetState = { installed: WidgetKind[]; hasPhoto: boolean; canPin: boolean; done: string[] };

const FanWidget = registerPlugin<{
  update(o: { data: string }): Promise<void>;
  setPhoto(o: { base64: string }): Promise<void>;
  clearPhoto(): Promise<void>;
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
      out.push({ id: e.id, title: stripWorkName(e.title, e.workName), work: e.workName || null, color: color.startsWith('#') ? color : null, kind, date: m.day, time: timeOf(e, m.mark, m.day)?.slice(0, 5) ?? null });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99'));
}

const FOCUS_KEY = 'fan_widget_focus';
export const loadWidgetFocus = (): string | null => { try { return localStorage.getItem(FOCUS_KEY); } catch { return null; } };
export const saveWidgetFocus = (id: string | null): void => { try { if (id) localStorage.setItem(FOCUS_KEY, id); else localStorage.removeItem(FOCUS_KEY); } catch { /* noop */ } };

/** だんだん見える写真の「楽しみの1件」。選んだ予定の発売・開催。選んでいない・過ぎたときは、いちばん近い発売か開催 */
export function focusOf(items: WidgetItem[], id = loadWidgetFocus()): WidgetItem | null {
  const days = items.filter((i) => i.kind === 'release' || i.kind === 'event' || i.kind === 'birthday');
  return (id && days.find((i) => i.id === id)) || days[0] || null;
}

export function buildWidgetData(events: CalendarEvent[], today = todayStr()): WidgetData {
  const items = widgetItems(events, today);
  return { v: 1, items: items.slice(0, MAX_ITEMS), focus: focusOf(items) };
}

let timer: ReturnType<typeof setTimeout> | undefined;
let last = '';
/** ♡ した予定が変わったとき・アプリを開いたときに呼ぶ（savedStore）。同じ中身なら送らない */
export function syncWidget(events: CalendarEvent[]): void {
  if (!widgetSupported()) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    const data = JSON.stringify(buildWidgetData(events));
    if (data === last) return;
    void FanWidget.update({ data }).then(() => { last = data; }).catch(() => {});
  }, 800);
}

export const widgetState = (): Promise<WidgetState | null> => (widgetSupported() ? FanWidget.getState().catch(() => null) : Promise.resolve(null));
export const pinWidget = (kind: WidgetKind): Promise<boolean> => FanWidget.pin({ kind }).then(() => true, () => false);

const PREVIEW_KEY = 'fan_widget_photo_preview';
/** 設定の画面で見せる小さな控え（元の写真はネイティブ側にだけ置く） */
export const loadWidgetPreview = (): string | null => { try { return localStorage.getItem(PREVIEW_KEY); } catch { return null; } };

async function squareJpeg(src: string, size: number, quality: number): Promise<string> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const out = Math.min(size, side);
  const c = document.createElement('canvas');
  c.width = c.height = out;
  c.getContext('2d')!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
  return c.toDataURL('image/jpeg', quality);
}

/** 写真をまん中の正方形に切って、ウィジェットに渡す。端末の外には送らない */
export async function setWidgetPhoto(dataUrl: string): Promise<string> {
  const full = await squareJpeg(dataUrl, 1024, 0.88);
  if (widgetSupported()) await FanWidget.setPhoto({ base64: full.slice(full.indexOf(',') + 1) });
  const small = await squareJpeg(full, 384, 0.8);
  try { localStorage.setItem(PREVIEW_KEY, small); } catch { /* 控えが無くてもウィジェットには入っている */ }
  return small;
}

export async function clearWidgetPhoto(): Promise<void> {
  if (widgetSupported()) await FanWidget.clearPhoto().catch(() => {});
  try { localStorage.removeItem(PREVIEW_KEY); } catch { /* noop */ }
}

/** 残りの日数で、写真を何マスに分けるか（0 は元の写真）。ネイティブ側と同じ決まり */
export function gridOf(daysLeft: number): number {
  return daysLeft <= 0 ? 0 : daysLeft === 1 ? 48 : daysLeft <= 3 ? 32 : daysLeft <= 7 ? 24 : daysLeft <= 14 ? 16 : daysLeft <= 29 ? 12 : 8;
}
