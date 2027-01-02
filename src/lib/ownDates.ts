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

export const ownKey = (id: string, kind: OwnKind): string => `${id}:${kind}`;

/** その予定に入れた日（当落・支払い・お届けの順） */
export function ownDatesOf(map: Map, id: string): OwnDate[] {
  return OWN_KINDS.flatMap((kind) => {
    const day = map[ownKey(id, kind)];
    return typeof day === 'string' && DAY.test(day) ? [{ kind, day }] : [];
  });
}

/** もう要らない鍵（30日より前の当落・支払い）。控えは書くたびに丸ごと送るので、増え続けないように落とす。
 *  お届けは、後から見返す物なので残す（消すと戻せない）。仮置きの鍵は入れない */
export function staleOwnKeys(map: Map, today = todayStr()): string[] {
  const d = new Date(today + 'T00:00:00');
  d.setDate(d.getDate() - KEEP_DAYS);
  const from = todayStr(d);
  return Object.keys(map).filter((k) => (['lot', 'pay'] as const).some((kind) => k.endsWith(`:${kind}`)) && !(map[k] >= from));
}

/** 日を入れる（day=null で消す） */
export function setOwnDate(id: string, kind: OwnKind, day: string | null): void {
  changeTentative({ ...Object.fromEntries(staleOwnKeys(readTentative()).map((k) => [k, null])), [ownKey(id, kind)]: day });
}

export function useOwnDates(id: string): OwnDate[] {
  const map = useTentative();
  return useMemo(() => ownDatesOf(map, id), [map, id]);
}
