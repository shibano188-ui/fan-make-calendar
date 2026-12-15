// 新しい版への切り替え（Android アプリ・ブラウザ）。
// 画面は Service Worker が端末に持っていて、新しい版は裏で取ってくるが、開いている画面は
// 読み込み直すまで古いまま。アプリは裏に回しても終わらないので、閉じて開き直さない人は
// 何日も前の版を使い続ける（2026-09-26: 直した投稿画面が、直す前の動きのまま使われていた）。
// そこで、アプリに戻ってきたときに新しい版を確かめ、切り替わったらその場で読み込み直す。
// 戻ってきた直後（数秒以内）だけにするのは、入力の途中で急に画面が作り直されないようにするため。
// 投稿画面の入力は sessionStorage の下書きに残るので、読み込み直しても消えない。

// 2026-12-17: 戻ってきた直後でも、もう画面に触っている・解析や保存の途中（holdReload）なら読み込み直さない。
// X から共有して戻ってきた直後に読み込み直され、始まったばかりの解析が消えていた（柴野「何も解析が始まらない」）。
// 見送った分は、次に戻ってきたときに読み込み直す。
//
// 同日: 少し離れただけ（3分以内）のときも読み込み直さない。写真を選ぶ・メールで確認コードを見る・共有する・
// 購入の確認、のように「外へ出て、結果を持って戻ってくる」操作が、戻った瞬間の読み込み直しで消えていた
// （コードを読んで洗い出した。写真が届かない／コード入力の画面が消える）。
// この仕組みの目的は「何日も裏に置いたままの人に新しい版を届ける」なので、長く離れたときだけで足りる。

const RESUME_WINDOW_MS = 8000;
const SHORT_TRIP_MS = 3 * 60 * 1000;

let holds = 0;
/** 終わるまで読み込み直してほしくない処理（解析・保存）の間だけ持つ。返ってきた関数を呼ぶと離す */
export function holdReload(): () => void {
  holds++;
  let released = false;
  return () => { if (!released) { released = true; holds = Math.max(0, holds - 1); } };
}

export function installAppUpdate(): void {
  if (!('serviceWorker' in navigator)) return;
  let resumedAt = 0;
  let touched = false; // 戻ってきてから画面に触ったか
  let pending = false; // 切り替わったが、読み込み直す機会を待っている
  let hiddenAt = 0;    // 裏に回った時刻

  const touch = () => { touched = true; };
  window.addEventListener('pointerdown', touch, { capture: true, passive: true });
  window.addEventListener('keydown', touch, { capture: true, passive: true });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (Date.now() - resumedAt < RESUME_WINDOW_MS && !touched && holds === 0) window.location.reload();
    else pending = true;
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return; }
    const shortTrip = hiddenAt > 0 && Date.now() - hiddenAt < SHORT_TRIP_MS;
    if (pending && holds === 0 && !shortTrip) { window.location.reload(); return; }
    // 少し離れただけなら、新しい版に切り替わっても今は読み込み直さない（次に長く離れて戻ったときに）
    resumedAt = shortTrip ? 0 : Date.now();
    touched = false;
    navigator.serviceWorker.getRegistration()
      .then((reg) => reg?.update())
      .catch(() => { /* オフラインなど。次に戻ってきたときにまた確かめる */ });
  });
}
