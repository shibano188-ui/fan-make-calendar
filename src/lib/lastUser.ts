import type { User } from '@supabase/supabase-js';
import { logMoment } from './screenLog';
import { LAST_USER_KEY } from './constants';

// ログインの控えを失って、知らないうちに別の匿名の人で始まった数を数える（2027-01-03）。
// 前の人の id を別の鍵に残して比べるだけで、ログインの流れには触らない。
// ログアウト・アカウント削除・ログインし直しは clearAccountScopedCache が鍵を消すので、数に入らない

/** 利用者が決まるたびに呼ぶ */
export function noteLastUser(u: Pick<User, 'id' | 'is_anonymous'>): void {
  try {
    const last = localStorage.getItem(LAST_USER_KEY);
    if (last === u.id) return;
    // 覚えられない端末（容量いっぱい）では、起動のたびに数えてしまうので、覚えてから数える
    localStorage.setItem(LAST_USER_KEY, u.id);
    // メールの人に替わったのは、本人がログインした時だけ
    if (last && u.is_anonymous) logMoment('/auth/switched');
  } catch { /* 数えないだけ */ }
}
