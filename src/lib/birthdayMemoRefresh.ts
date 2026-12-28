import { listAllParticipatedWorks, type Work } from './api';
import { getCached, setCached } from './swrCache';
import { loadExploreRange } from './onboardingPreload';
import { birthdayMemoFresh, saveBirthdayMemo } from './birthdayMemo';
import { buildWorkColorMap } from './workColors';
import { loadHiddenContent } from '../hooks/useHiddenContent';

// ロード画面の誕生日の控えを、ホームを開かなくても作る（2026-12-28 柴野「1度も出ない」）。
// 前はホームを開いた時だけ作っていて、カレンダーから始まる人・最初の案内でホームをすぐ離れた人には控えが無かった。
// 予定の一覧は AppShell の先読みと同じ取得を使い回すので、増える通信はフォロー中の作品の1回だけ。今日もう作ってあれば何もしない

let turn = 0;
export async function refreshBirthdayMemo(userId: string | null): Promise<void> {
  const key = `follows:${userId}`;
  const cached = userId ? getCached<Work[]>(key) : [];
  if (cached && birthdayMemoFresh(cached.map((w) => w.id))) return;
  const me = ++turn;
  const events = await loadExploreRange();
  // 待っている間に（作品を続けて選んで）また呼ばれていたら、後の分に任せる
  if (me !== turn || !events.length) return;
  const [works, isHidden] = await Promise.all([
    userId ? listAllParticipatedWorks(userId) : [],
    userId ? loadHiddenContent(userId) : () => false,
  ]);
  // 取れなかった時も空で返るので、前の控えがあればそちらを使う
  const follows = works.length ? works : cached ?? [];
  if (userId) setCached(key, follows);
  saveBirthdayMemo(events.filter((e) => !isHidden(e)), new Set(follows.map((w) => w.id)), buildWorkColorMap());
}
