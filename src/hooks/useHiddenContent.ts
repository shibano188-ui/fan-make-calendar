import { useCallback, useEffect, useState } from 'react';
import type { CalendarEvent } from '../types';
import { getReportedEventIds, getBlockedUserIds, blockUser, unblockUser } from '../lib/api';
import { isOfficialUser } from '../lib/constants';

// 自分の画面から隠すもの（通報した投稿 / ブロックした人の投稿）をまとめて持つ。
//
// 通報とブロックは別の画面（投稿の詳細 / プロフィール）から実行されるが、隠す処理は
// どの一覧でも同じなので1か所にまとめた。ページごとに個別に取りに行くと、
// 詳細画面でブロックしても一覧に戻るまで反映されないので、モジュール内に持って共有する。

let reportedIds = new Set<string>();
let blockedIds = new Set<string>();
let loadedFor: string | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(fn => fn());
}

let loading: { userId: string; done: Promise<void> } | null = null;
function load(userId: string): Promise<void> {
  // 同時に何か所から呼ばれても、読むのは1回
  if (loading?.userId === userId) return loading.done;
  const done = fetchHidden(userId).finally(() => { if (loading?.done === done) loading = null; });
  loading = { userId, done };
  return done;
}

async function fetchHidden(userId: string) {
  const [reported, blocked] = await Promise.all([
    getReportedEventIds(userId).catch(() => [] as string[]),
    getBlockedUserIds(userId).catch(() => [] as string[]),
  ]);
  reportedIds = new Set(reported);
  blockedIds = new Set(blocked);
  loadedFor = userId;
  notify();
}

const hidden = (e: Pick<CalendarEvent, 'id' | 'authorId'>) => reportedIds.has(e.id) || (!!e.authorId && blockedIds.has(e.authorId));
/** 画面の外（ロード画面の誕生日の控え）で使う述語。まだ読んでいなければ読む */
export async function loadHiddenContent(userId: string): Promise<typeof hidden> {
  if (loadedFor !== userId) await load(userId);
  return hidden;
}

// アカウントの切り替え・削除はどちらもページ全体を読み込み直す（location.href / reload）ので、
// ここのモジュール状態は自然に捨てられる。明示的なリセットは要らない。

export function useHiddenContent(userId: string | undefined) {
  // 中身が変わるたびに増える。isHidden / isBlocked の依存に入れることで、
  // これらを useMemo の依存に持つ一覧が作り直される（関数の同一性が変わらないと再計算されない）
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const rerender = () => setVersion(n => n + 1);
    listeners.add(rerender);
    if (userId && loadedFor !== userId) load(userId);
    return () => { listeners.delete(rerender); };
  }, [userId]);

  // 一覧の filter にそのまま渡せる述語。投稿者が分からない予定は隠さない
  const isHidden = useCallback((e: Pick<CalendarEvent, 'id' | 'authorId'>) => hidden(e), [version]);

  const hideReportedEvent = useCallback((eventId: string) => {
    reportedIds = new Set(reportedIds).add(eventId);
    notify();
  }, []);

  const isBlocked = useCallback((otherUserId: string) => blockedIds.has(otherUserId), [version]);

  const block = useCallback(async (otherUserId: string) => {
    if (!userId || isOfficialUser(otherUserId)) return; // FanHive公式はブロックできない
    await blockUser(userId, otherUserId);
    blockedIds = new Set(blockedIds).add(otherUserId);
    notify();
  }, [userId]);

  const unblock = useCallback(async (otherUserId: string) => {
    if (!userId) return;
    await unblockUser(userId, otherUserId);
    const next = new Set(blockedIds);
    next.delete(otherUserId);
    blockedIds = next;
    notify();
  }, [userId]);

  return { isHidden, hideReportedEvent, isBlocked, block, unblock };
}
