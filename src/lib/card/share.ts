import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import type { ConfirmOptions } from '../../components/ui/ConfirmDialog';
import { openInApp } from '../openExternal';
import { GET_URL, saveImage } from '../shareImage';
import { askReviewLater } from '../review';
import { markHintsSeen } from '../hintsSeen';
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

type Result = { r: 'done' | 'cancel' | 'failed'; to: string };
/** 画面への知らせ方（トーストと確認のダイアログ） */
export type ShareUi = { toast: (message: string, type?: 'success' | 'error') => void; confirm: (o: ConfirmOptions) => Promise<boolean> };

const toBase64 = (blob: Blob) => new Promise<string>((ok, ng) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = ng; r.readAsDataURL(blob); });
/** アプリの共有シート。lib/shareImage.ts は「やめた」と「失敗」を分けず、どこへ渡したかも返さないので、ここで出す */
async function sheet(blob: Blob, name: string, text?: string): Promise<Result> {
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const file = await Filesystem.writeFile({ path: name, data: await toBase64(blob), directory: Directory.Cache });
    const { activityType } = await Share.share({ ...(text ? { text } : {}), files: [file.uri] });
    return { r: 'done', to: activityType ?? '' };
  } catch (e) { return { r: /cancel|in progress/i.test(String((e as Error)?.message ?? e)) ? 'cancel' : 'failed', to: '' }; }
}

export async function shareCard(a: Art, blob: Blob, from: string, ui: ShareUi): Promise<void> {
  logMoment(`/${what(a)}/share/${from}`);
  const name = `fanhive-${what(a)}.png`, text = `${shareText(a)}\n${GET_URL}`;
  let r: Result['r'];
  if (Capacitor.isNativePlatform()) r = (await sheet(blob, name, text)).r;
  else {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) r = await navigator.share({ files: [file], text }).then(() => 'done' as const, (e) => ((e as Error)?.name === 'AbortError' ? 'cancel' : 'failed'));
    else {
      // 画像ごと渡せないブラウザ（PC など）。X の投稿画面には画像を付けられないので、先に保存して、付けてもらう
      await saveImage(blob, name);
      r = await ui.confirm({ title: '画像を保存しました', message: 'X の投稿に、この画像を付けてください', confirmLabel: 'X を開く', cancelLabel: '閉じる' }) ? 'done' : 'cancel';
      if (r === 'done') void openInApp(`https://x.com/intent/post?text=${encodeURIComponent(shareText(a))}&url=${encodeURIComponent(GET_URL)}`);
    }
  }
  if (r === 'failed') ui.toast('共有できませんでした', 'error');
  // もう共有できた人に、「X で共有」のヒントは出さない
  if (r === 'done') markHintsSeen(a.kind === 'day' ? 'item-himekuri' : 'my-card-share');
  // うまくいった直後は、評価をお願いする良い場面（lib/review.ts）
  if (r === 'done') { logMoment(`/${what(a)}/share/${from}/done`); askReviewLater(); }
}
export async function keepCard(a: Art, blob: Blob, from: string, ui: ShareUi): Promise<void> {
  logMoment(`/${what(a)}/save/${from}`);
  const name = `fanhive-${what(a)}.png`;
  let res: Result = { r: 'done', to: 'save' };
  if (Capacitor.isNativePlatform()) res = await sheet(blob, name); else await saveImage(blob, name);
  if (res.r === 'failed') ui.toast('保存できませんでした', 'error');
  if (res.r !== 'done') return;
  // iOS の「画像を保存」「"ファイル"に保存」。ほかのアプリへ渡した時は、保存したとは言わない
  if (/save/i.test(res.to)) ui.toast('保存しました');
  logMoment(`/${what(a)}/save/${from}/done`); askReviewLater();
}
