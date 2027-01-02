import { useCallback, useEffect, useRef, useState } from 'react';
import { retrySignIn, useAuth } from '../contexts/AuthContext';

// 読み込みの入口（2027-01-02）。利用者が決まる前・つながっていない時に「まだありません」と言わないための共通の判定。
// 使い方: user が無い間は何も入れない（骨組みのまま）。effect の依存に tries を入れ、読めなければ <LoadFailed onRetry={retry} /> を出す

/** 利用者がいないまま、つながっていないと見るまで。初めての人は、ログインと端末の設定の同期が終わるまで数秒かかる
 *  （その間に一度 loading=false になる）ので、遅いだけの人に失敗と言わないよう、ほかの通信と同じ15秒待つ */
const LOST_MS = 15000;
/** 端末が圏外だと分かっている時 */
const OFFLINE_MS = 3000;

export function useLoadGate() {
  const { user, waiting } = useAuth();
  /** 利用者がいない・控えから出したまま（つながっていない） */
  const [lost, setLost] = useState(false);
  const [tries, setTries] = useState(0);
  const none = !user || waiting;
  useEffect(() => {
    if (!none) { setLost(false); return; }
    const t = setTimeout(() => setLost(true), navigator.onLine === false ? OFFLINE_MS : LOST_MS);
    return () => clearTimeout(t);
  }, [none, tries]);
  // 控えから出している間に読めなかった画面は、更新が届いたら自分で読み直す（利用者は同じ人なので、user の変化では動かない）
  const waited = useRef(waiting);
  useEffect(() => {
    if (waited.current && !waiting) setTries((n) => n + 1);
    waited.current = waiting;
  }, [waiting]);
  // つながった時も読み直す（タブを移るまで古いままだった）。利用者が決まる前・控えから出している間は、上と AuthContext に任せる
  useEffect(() => {
    if (none) return;
    const on = () => setTries((n) => n + 1);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [none]);
  // ページは読み直さない（Android は本番の Web を開いているので、圏外だと画面ごと無くなる）
  const retry = useCallback(() => {
    setLost(false);
    setTries((n) => n + 1);
    // つながっていれば、ここで利用者が決まる（AuthContext が user を入れる）
    if (none) retrySignIn().catch(() => {});
  }, [none]);
  return { user, lost, tries, retry };
}
