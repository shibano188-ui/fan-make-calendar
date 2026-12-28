import { saveImage, shareImage } from '../shareImage';
import { askReviewLater } from '../review';
import { logMoment } from '../screenLog';
import { toHashtag } from '../share';
import type { Art } from './types';

// 絵の共有と保存。どこで押したか（from）と、できた事だけを残す（作品や予定の中身は入れない）

const tags = (names: string[]) => [...new Set(names.map(toHashtag).filter(Boolean))].join(' ');
export function shareText(a: Art): string {
  if (a.kind === 'oshi') return tags([a.work, a.oshi]);
  if (a.kind === 'works') return tags(a.works.slice(0, 3));
  // 「今日発売」「今日は誕生日」
  return [tags([a.work]), a.days ? `${a.verb}まであと${a.days}日` : `今日${a.verb.endsWith('日') ? 'は' : ''}${a.verb}`].filter(Boolean).join(' ');
}
const what = (a: Art) => (a.kind === 'day' ? 'himekuri' : 'card');

export async function shareCard(a: Art, blob: Blob, from: string): Promise<void> {
  logMoment(`/${what(a)}/share/${from}`);
  const r = await shareImage(blob, `fanhive-${what(a)}.png`, shareText(a));
  // うまくいった直後は、評価をお願いする良い場面（lib/review.ts）
  if (r !== 'cancel') { logMoment(`/${what(a)}/share/${from}/done`); askReviewLater(); }
}
export async function keepCard(a: Art, blob: Blob, from: string): Promise<void> {
  logMoment(`/${what(a)}/save/${from}`);
  if (await saveImage(blob, `fanhive-${what(a)}.png`) !== 'cancel') { logMoment(`/${what(a)}/save/${from}/done`); askReviewLater(); }
}
