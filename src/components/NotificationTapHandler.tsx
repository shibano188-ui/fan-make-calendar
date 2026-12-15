import { useNotificationTap } from '../hooks/useNotificationScheduler';

// 通知を押したら、どの画面を開いていてもその予定を開く（hooks/useNotificationScheduler.ts の useNotificationTap）。
// App.tsx の常にある所に置く。通知まわりの部品を最初の読み込みに混ぜないよう、別のファイルにして後から読む
export default function NotificationTapHandler() {
  useNotificationTap();
  return null;
}
