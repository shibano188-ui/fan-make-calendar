import type { CalendarEvent } from '../types';
import { todayStr } from '../design/tokens';
import { ONBOARDING_FEATURED_WORKS } from '../lib/constants';

// 体験ページの見本のデータ。日付は開いた日から数える（ItemCard は今日の本当の日付で「あと○日」を出すため）。
// 時間を早送りする物語なので、同じ予定（同じ id・同じ題名）の締切の日付だけを場面ごとに近づける:
//   場面3（翌朝9時）… 締切まで あと7日
//   場面4（締切の3日前）… 締切まで あと3日（通知の初期設定「3日前」。src/lib/notifications.ts の loadNotifyLeadDays）

/** 通知の初期設定の日数（src/lib/constants.ts の loadNotifyLeadDays の既定と同じ） */
export const LEAD_DAYS = 3;
/** 場面3で見せる締切までの日数 */
export const SCENE3_DEADLINE_DAYS = 7;

export function daysFromToday(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

// ♡ の数は 0（見本の予定に作り物の人気の数字を出さない。2026-12-05）。払って追加すると、自分の分の 1 だけ増える
// 予定の画像（ブランドの3色で描いた見本のイラスト。public/guide/ に置いてある。Service Worker の先読みからは外れている）
const IMG = (name: string) => `/guide/guide-sample-${name}.webp`;

function base(id: string): CalendarEvent {
  return { id, title: '', date: null, likes: 0, likedByMe: false, createdAt: new Date().toISOString() };
}

/** 作品の id（見本）。作品名から作る（同じ名前なら同じ id） */
export function sampleWorkId(name: string): string {
  return `guide-work-${encodeURIComponent(name)}`;
}

/** 推しの名前と作品名を比べるための形（全角・半角、大文字・小文字、空白の違いをならす） */
function sameName(a: string, b: string): boolean {
  const n = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  return n(a) === n(b);
}

/**
 * 場面2のチップの並び。オンボーディングと同じ8作品に、推しの名前を作品として先頭に足す。
 *   ・入れた名前が8作品のどれかと同じなら、二重に出さずにその作品を先頭に持ってくる
 *   ・飛ばした（空）なら足さない
 */
export function sampleChips(oshi: string): { id: string; name: string }[] {
  const works = ONBOARDING_FEATURED_WORKS.map((name) => ({ id: sampleWorkId(name), name }));
  const name = oshi.trim();
  if (!name) return works;
  const hit = works.find((w) => sameName(w.name, name));
  if (hit) return [hit, ...works.filter((w) => w !== hit)];
  return [{ id: sampleWorkId(name), name }, ...works];
}

/**
 * 新着の見本（3件）。work はフォローした作品の名前。
 * deadlineDays は1件目（予約受付中のグッズ）の締切までの日数（場面3と場面4で変える）
 */
export function sampleNewItems(work: string, deadlineDays = SCENE3_DEADLINE_DAYS): CalendarEvent[] {
  const workId = sampleWorkId(work);
  return [
    {
      ...base('guide-goods-1'),
      title: `${work} トレーディングアクリルスタンド`,
      imageUrl: IMG('acsta'),
      type: 'goods',
      category: JSON.stringify(['グッズ', 'アクスタ']),
      workId,
      workName: work,
      price: 880,
      date: daysFromToday(60),
      preorderStart: daysFromToday(-1),
      preorderEnd: daysFromToday(deadlineDays),
    },
    {
      ...base('guide-event-1'),
      title: `${work} POP UP SHOP`,
      imageUrl: IMG('popup'),
      type: 'event',
      category: JSON.stringify(['イベント']),
      workId,
      workName: work,
      date: daysFromToday(21),
      endDate: daysFromToday(34),
      prefecture: '東京都',
    },
    {
      ...base('guide-goods-2'),
      title: `${work} 缶バッジコレクション`,
      imageUrl: IMG('badge'),
      type: 'goods',
      category: JSON.stringify(['グッズ', '缶バッジ']),
      workId,
      workName: work,
      price: 550,
      date: daysFromToday(45),
      preorderStart: daysFromToday(-2),
      preorderEnd: daysFromToday(deadlineDays + 5),
    },
  ];
}

/**
 * 場面4で通知に出す予定。予約の締切がある予定のうち、カレンダーに追加したものを優先する（無ければ1件目）。
 * 締切は「あと3日」にそろえる（通知の初期設定の日数）
 */
export function deadlineItem(work: string, addedIds: string[]): CalendarEvent {
  const items = sampleNewItems(work, LEAD_DAYS);
  const hit = items.find((e) => addedIds.includes(e.id) && e.preorderEnd) ?? items[0];
  // カレンダーに追加した（♡ を付けた）予定なので、♡ は自分の分の 1
  return { ...hit, preorderEnd: daysFromToday(LEAD_DAYS), likedByMe: true, likes: 1 };
}
