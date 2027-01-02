import { useMemo } from 'react';
import { changeTentative, readTentative, useTentative } from './tentative';
import { todayStr } from '../design/tokens';

// ♡した予定に自分だけで入れる、当落・支払い・お届けの日（2027-01-02）。
// 仮置きの控え（tentative.ts）に `<予定のid>:<種類>` の鍵で入れる。表を増やさずに、ほかの端末にも出る。
// 古い版は予定の id でしか引かないので、知らない鍵は見えないまま残る。置き場を移すときは、このファイルの中だけ替える

export const OWN_KINDS = ['lot', 'pay', 'dlv'] as const;
export type OwnKind = (typeof OWN_KINDS)[number];
export const OWN_LABEL: Record<OwnKind, string> = { lot: '当落', pay: '支払い', dlv: 'お届け' };
export type OwnDate = { kind: OwnKind; day: string };

type Map = Record<string, string>;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** 過ぎた当落・支払いを控えに残す日数 */
const KEEP_DAYS = 30;

const without = (map: Map, keys: string[]): Map => Object.fromEntries(Object.entries(map).filter(([k]) => !keys.includes(k)));

export const ownKey = (id: string, kind: OwnKind): string => `${id}:${kind}`;

/** その予定に入れた日（当落・支払い・お届けの順） */
export function ownDatesOf(map: Map, id: string): OwnDate[] {
  return OWN_KINDS.flatMap((kind) => {
    const day = map[ownKey(id, kind)];
    return typeof day === 'string' && DAY.test(day) ? [{ kind, day }] : [];
  });
}

/** その時の値段（円の数字の文字）。予定の値段は見回りで書き換わり、後からは分からないので控えるだけ。見せる所はまだ無い。
 *  払った額ではない。種類の鍵ではないので、ownDatesOf・古い版は読まない */
const YEN = ':yen';
const yenKey = (id: string): string => `${id}${YEN}`;

/** もう要らない鍵（30日より前の当落・支払いと、日が1つも残らない予定の値段）。控えは書くたびに丸ごと送るので、増え続けないように落とす。
 *  お届けは、後から見返す物なので残す（消すと戻せない）。仮置きの鍵は入れない */
export function staleOwnKeys(map: Map, today = todayStr()): string[] {
  const d = new Date(today + 'T00:00:00');
  d.setDate(d.getDate() - KEEP_DAYS);
  const from = todayStr(d);
  const old = Object.keys(map).filter((k) => (['lot', 'pay'] as const).some((kind) => k.endsWith(`:${kind}`)) && !(map[k] >= from));
  const rest = without(map, old);
  return [...old, ...Object.keys(map).filter((k) => k.endsWith(YEN) && !ownDatesOf(rest, k.slice(0, -YEN.length)).length)];
}

/** 日を入れる（day=null で消す）。yen … その時の値段。幅がある・分からない時は null。
 *  最初に日を入れた時の値段を残し、日を全部消したら値段も消す */
export function setOwnDate(id: string, kind: OwnKind, day: string | null, yen: number | null = null): void {
  const all = readTentative();
  const stale = staleOwnKeys(all);
  // 落とす物は、もう無いものとして見る（古い値段が残っていると、入れ直した時の値段が入らない）
  const map = without(all, stale);
  const changes: Record<string, string | null> = { ...Object.fromEntries(stale.map((k) => [k, null])), [ownKey(id, kind)]: day };
  if (day) { if (yen && !map[yenKey(id)]) changes[yenKey(id)] = String(yen); }
  else if (map[yenKey(id)] && !ownDatesOf(map, id).some((d) => d.kind !== kind)) changes[yenKey(id)] = null;
  changeTentative(changes);
}

export function useOwnDates(id: string): OwnDate[] {
  const map = useTentative();
  return useMemo(() => ownDatesOf(map, id), [map, id]);
}
