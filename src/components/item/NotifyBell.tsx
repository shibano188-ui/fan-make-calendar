import { useEffect, useRef, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import { BELL_EVENT, NOTIFY_CHANGE_EVENT, isNotifyOn, setNotifyOn, loadNotifyLeadDays, loadMutedEventIds, setMutedEventId, loadBellPrefs, takePriceHint, takeInstantHint } from '../../lib/constants';
import { ensurePermission, scheduleForEvent, cancelForEvent, notificationsSupported } from '../../lib/notifications';
import { useToast } from '../ui/Toast';
import { haptic } from '../../lib/haptics';
import { useFeature, isPreorderSoon } from '../../lib/premium';
import { todayStr } from '../../design/tokens';
import { noteBellOn } from '../../lib/moments';

/** 予定ごとの通知ベル。押すたびに ON／OFF が切り替わる（前はシートを開いてトグルを押す2段階だった）。
 *  ON にするもの:
 *   - 発売日・締切のリマインダー（ローカル通知をスケジュールする）
 *   - **プレミアム**: 受付開始の瞬間・締切の直前・値下げ・再入荷（サーバーのプッシュ。api/_alerts.ts は「♡済みで止めていない」に送る）
 *  プレミアムは♡しただけで ON（2026-12-05 柴野）。ベルで OFF にすると止めた印（muted_event_ids）が付く。
 *  保存していない予定でも押せて、押したら保存（いいね）も同時にする。
 *  ♡を外すと OFF（♡で ON は設定で選んだ人だけ）は syncNotifyWithLike。ここで liked を見て消すと、♡の状態が届く前の一瞬で設定が消える。 */
export default function NotifyBell({ event, liked, onSave, size = 18, variant = 'icon' }: {
  event: CalendarEvent; liked: boolean; onSave?: () => unknown; size?: number; variant?: 'icon' | 'labeled';
}) {
  const { on, toggle } = useEventNotify(event, liked, onSave);
  // このベルを押して ON になった瞬間だけ、ベルが1回振れる（2026-12-17）。♡ で勝手に ON になったとき・OFF では動かさない。
  // ON になるのは通知の許可を聞き終えてからなので、押した印を少しの間だけ覚えておく
  const tapped = useRef(0);
  const wasOn = useRef(on);
  const [ring, setRing] = useState(false);
  useEffect(() => {
    if (on && !wasOn.current && Date.now() - tapped.current < 30000) setRing(true);
    if (!on) setRing(false);
    wasOn.current = on;
    tapped.current = 0;
  }, [on]);
  const onTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptic.light();
    tapped.current = on ? 0 : Date.now();
    toggle();
  };

  const iconSize = variant === 'labeled' ? 22 : size;
  const Icon = on
    ? <BellRing size={iconSize} className={ring ? 'bell-swing' : undefined} onAnimationEnd={() => setRing(false)} style={{ color: 'var(--accent-color)' }} />
    : <Bell size={iconSize} className="text-label-secondary" />;

  return variant === 'labeled' ? (
    <button onClick={onTap} aria-label="通知" aria-pressed={on} data-tour="bell" className="pressable flex flex-col items-center gap-0.5">
      {Icon}
      <span className="text-[10px] text-label-tertiary leading-none">{on ? '通知ON' : '通知'}</span>
    </button>
  ) : (
    <button onClick={onTap} aria-label="通知" aria-pressed={on} data-tour="bell" className="pressable tap-44 flex items-center">
      {Icon}
    </button>
  );
}

/** 予定の通知の ON／OFF（ベルと、カレンダーで右へ払ったときで共通・2026-11-07）。
 *  toggle は ON にしたとき、許可を聞き終えたら BELL_EVENT を出す（オンボーディングの案内が先へ進む） */
export function useEventNotify(event: CalendarEvent, liked: boolean, onSave?: () => unknown) {
  const toast = useToast();
  const priceAlerts = useFeature('priceAlerts');
  const instantAlerts = useFeature('instantAlerts');
  const isGoods = event.type === 'goods';
  const [bell, setBell] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const sync = () => { setBell(isNotifyOn(event.id)); setMuted(loadMutedEventIds().has(event.id)); };
    sync();
    window.addEventListener(NOTIFY_CHANGE_EVENT, sync);
    return () => window.removeEventListener(NOTIFY_CHANGE_EVENT, sync);
  }, [liked, event.id]);

  // プレミアム（受付開始の即時通知がある人）は♡して止めていなければ ON。無料はベルを押したものだけ（lib/constants の isNotifyActive）
  const on = liked && (instantAlerts ? !muted : bell);

  const turnOn = async () => {
    const prefs = loadBellPrefs();
    if (!liked) await onSave?.();
    let msg = '';
    const supported = notificationsSupported();
    // 許可が無いと、端末の通知もプッシュも出ない
    if ((prefs.reminder || instantAlerts) && supported && !(await ensurePermission())) {
      // 案内中は「通知はあとからONにできます」で説明するので出さない
      if (!document.body.dataset.tourStep) toast('通知が許可されていません。端末の設定から許可してください', 'error');
      return;
    }
    if (instantAlerts) { setMutedEventId(event.id, false); setMuted(false); }
    if (prefs.reminder) {
      setNotifyOn(event.id, true);
      setBell(true);
      noteBellOn();
      if (supported) { await scheduleForEvent(event); const lead = loadNotifyLeadDays(); msg = lead > 0 ? `${lead}日前と当日の朝にお知らせします` : '当日の朝にお知らせします'; }
      else msg = '保存しました。通知の配信はアプリ版のみです';
    }
    if (instantAlerts) {
      const what = isGoods && priceAlerts ? '受付開始・締切・値下げ・再入荷' : '受付開始・締切';
      msg = msg ? `${msg}。${what}もすぐお知らせします` : `${what}をすぐお知らせします`;
    }
    if (!msg) { toast('通知の設定で、ベルでONにするものを選んでください'); return; }
    // オンボーディングの案内中は出さない（すぐ後に「これで通知が届きます！」で同じことを説明する）
    if (document.body.dataset.tourStep) return;
    // 受付前のグッズなら「受付開始の瞬間」を優先して添える（その場で一番ほしくなるもの）。どちらも週1回まで
    if (!instantAlerts && isPreorderSoon({ type: event.type, preorderStart: event.preorderStart }, todayStr()) && takeInstantHint()) msg += '（受付開始の瞬間の通知はプレミアムで受け取れます）';
    else if (isGoods && !priceAlerts && takePriceHint()) msg += '（値下げ・再入荷の通知はプレミアムで受け取れます）';
    toast(msg);
  };

  const turnOff = async () => {
    if (bell) { setNotifyOn(event.id, false); setBell(false); }
    // プレミアムは♡だけでも端末の通知が入っているので、ベルの印が無くても消す
    await cancelForEvent(event.id, event.schedules?.map((s) => s.id));
    if (instantAlerts) { setMutedEventId(event.id, true); setMuted(true); }
    toast('この予定の通知を止めました');
  };

  // オンボーディングの案内は「ON にして、許可を聞き終えたら」次へ進む。許可されなくても先へ進める
  const toggle = () => { void (on ? turnOff() : turnOn().finally(() => window.dispatchEvent(new Event(BELL_EVENT)))); };
  return { on, toggle };
}
