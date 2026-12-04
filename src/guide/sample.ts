import type { CalendarEvent } from '../types';
import { todayStr } from '../design/tokens';

// 体験ページの見本の予定。日付は開いた日から数える（ItemCard は今日の本当の日付で「あと○日」を出すため）。

export function daysFromToday(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

function base(id: string): CalendarEvent {
  return { id, title: '', date: null, likes: 0, likedByMe: false, createdAt: new Date().toISOString() };
}

/** 新着の見本（3件）。oshi は場面1で入れた推しの名前（作品名として使う） */
export function sampleNewItems(oshi: string): CalendarEvent[] {
  return [
    {
      ...base('guide-goods-1'),
      title: `${oshi} トレーディングアクリルスタンド`,
      type: 'goods',
      category: JSON.stringify(['グッズ', 'アクスタ']),
      workName: oshi,
      price: 880,
      date: daysFromToday(60),
      preorderStart: daysFromToday(0),
      preorderEnd: daysFromToday(7),
      likes: 128,
    },
    {
      ...base('guide-event-1'),
      title: `${oshi} POP UP SHOP`,
      type: 'event',
      category: JSON.stringify(['イベント']),
      workName: oshi,
      date: daysFromToday(21),
      endDate: daysFromToday(34),
      prefecture: '東京都',
      likes: 342,
    },
    {
      ...base('guide-goods-2'),
      title: `${oshi} 缶バッジコレクション`,
      type: 'goods',
      category: JSON.stringify(['グッズ', '缶バッジ']),
      workName: oshi,
      price: 550,
      date: daysFromToday(45),
      preorderStart: daysFromToday(-2),
      preorderEnd: daysFromToday(12),
      likes: 76,
    },
  ];
}
