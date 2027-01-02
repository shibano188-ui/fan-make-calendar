import { useEffect } from 'react';
import { LIKE_FAIL_EVENT } from '../lib/likeQueue';
import { useToast } from './ui/Toast';

/** ♡ を保存できなかった時の知らせ。どの画面で押しても、ここの1か所から出す（lib/likeQueue.ts の合図を受ける） */
export default function LikeFailToast() {
  const toast = useToast();
  useEffect(() => {
    const on = (e: Event) => toast((e as CustomEvent<{ want: boolean }>).detail.want
      ? 'カレンダーに入れられませんでした' : '外せませんでした。通信を確かめてください', 'error');
    window.addEventListener(LIKE_FAIL_EVENT, on);
    return () => window.removeEventListener(LIKE_FAIL_EVENT, on);
  }, [toast]);
  return null;
}
