import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { useAuth } from '../contexts/AuthContext';
import { loadSaved } from '../lib/savedStore';
import { rescheduleAll, notificationsSupported, NOTIFY_PERMISSION_EVENT } from '../lib/notifications';
import { syncDeviceCalendar } from '../lib/deviceCalendar';
import { registerPush, onPushOpened, loadDigestSetting } from '../lib/push';
import { noteOpenedFromNotice } from '../lib/review';
import { noteNotice } from '../lib/firstScreen';
import { logMoment } from '../lib/screenLog';

/** 通知を押したら、その予定を開く（ネイティブのみ）。
 *  どの画面を開いていても受けられるように、App.tsx の常にある所に置く（2026-12-17）。
 *  前はタブの画面（AppShell）にしか受け手が無く、詳細や投稿の画面を開いたままアプリを閉じて通知を押すと、
 *  何も起きず、タブに戻った瞬間に急にその予定へ飛んでいた */
export function useNotificationTap() {
  const navigate = useNavigate();
  useEffect(() => {
    // プッシュ（値下げ・再入荷・受付開始）を押したとき。1回つなげば、アプリを終えるまで生きる
    void onPushOpened((path) => { logMoment('/notice/open/push'); noteNotice(path); navigate(path); noteOpenedFromNotice(path); });
    if (!notificationsSupported()) return;
    // 端末の通知（締切の前の日など）を押したとき
    let handle: { remove: () => void } | undefined;
    let gone = false;
    LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
      logMoment('/notice/open/local');
      const id = e.notification.extra?.eventId as string | undefined;
      // アプリを開いている間に届いたプッシュを出し直したもの（lib/push.ts の showWhileOpen）は path を持つことがある
      const path = e.notification.extra?.path as string | undefined;
      if (id) { noteNotice(`/item/${id}`); navigate(`/item/${id}`); noteOpenedFromNotice(`/item/${id}`); }
      else if (path) { noteNotice(path); navigate(path); }
    }).then((h) => { if (gone) h.remove(); else handle = h; });
    return () => { gone = true; handle?.remove(); };
  }, [navigate]);
}

/** ローカル通知の運用フック（ネイティブのみ）。
 *  - 起動時・アプリ復帰時に、いいね済み×ベルON×未来の予定を組み直す
 *  - 同じ保存内容で端末カレンダーへの書き込みも揃える（設定がONのときだけ動く）
 *  通知を押したときの動きは useNotificationTap（上） */
export function useNotificationScheduler() {
  const { user } = useAuth();

  // プッシュの宛先を登録（サーバー起点の通知＝値下げ・再入荷・受付開始の検知）。
  // ローカル通知とは独立に動く（片方が使えなくても、もう片方は生きる）。
  useEffect(() => {
    if (!user) return;
    // 起動時は許可されていれば登録するだけ（許可は聞かない）。ベルなどで許可されたら、その場で登録し直す
    const register = () => { void registerPush(user.id); };
    register();
    window.addEventListener(NOTIFY_PERMISSION_EVENT, register);
    // 別端末で「新着まとめ」を切っていたら、この端末の表示もそれに合わせる
    void loadDigestSetting(user.id).catch(() => { /* 取れなくても既定（受け取る）で動く */ });
    return () => window.removeEventListener(NOTIFY_PERMISSION_EVENT, register);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 起動 + 復帰で再スケジュール
  useEffect(() => {
    if (!user || !notificationsSupported()) return;
    // 保存内容は1回だけ取って、通知の組み直しと端末カレンダーの同期の両方に使う
    const run = () => {
      // カレンダーと同じ取得を共有する（起動時に同じ問い合わせを2回投げない）
      loadSaved(user.id)
        .then(async (events) => { await rescheduleAll(events); await syncDeviceCalendar(events); })
        .catch(() => {});
    };
    run();
    let handle: { remove: () => void } | undefined;
    App.addListener('resume', run).then((h) => { handle = h; });
    return () => { handle?.remove(); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
}
