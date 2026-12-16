import { Capacitor } from '@capacitor/core';

// X の共有のシートから FanHive へ送れるのは、アプリ（Android・iOS）だけ。
// ブラウザでは共有先に FanHive が出ないので、「共有するだけ」の案内は出さず、リンクを貼る入口を案内する（2026-12-16）
export function canShareToApp(): boolean {
  return Capacitor.isNativePlatform();
}
