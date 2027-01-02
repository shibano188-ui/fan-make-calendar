// ローカル通知（ネイティブのみ）。
// 対象は「いいね済み × ベルON × 未来の日付」の予定。サーバー不要で端末にスケジュールする。
// トリガー: 予約受付開始 / 予約締切 / 発売・開催 / 自分で入れた当落・支払い・届く日 の、◯日前（設定）と当日の朝9時。
// 時刻が分かっていれば、その1時間前にも出す（受付開始・締切・発売で揃える。2026-10-05 柴野）。
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { CalendarEvent } from '../types';
import { deriveItemType, datePeriod } from '../design/tokens';
import { isNotifyOn, loadBellPrefs, loadMutedEventIds, loadNotifyEventIds, loadNotifyLeadDays, setMutedEventId, setNotifyOn } from './constants';
import { waitForTrackingDialog } from './att';
import { isPremiumCached } from './premium';
import { pushReady } from './push';
import { OWN_KINDS, OWN_LABEL, ownDatesOf, ownKey, type OwnKind } from './ownDates';
import { readTentative } from './tentative';
import { isBirthdayEvent } from './birthday';

/** サーバーが同じ通知をプッシュで送るか（プレミアム かつ この端末に届く見込みがある）。
 *  そのときだけ端末からは出さない（二重に鳴らさない）。届かない端末では端末から出す（2026-12-05） */
const serverSends = (): boolean => isPremiumCached() && pushReady();

// ローカル通知が使えるか（ネイティブ かつ プラグイン同梱の新APK）。
// 旧APK/PWAでは false になり、機能ごと無効化される。
export const notificationsSupported = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications');
const native = notificationsSupported;

// 後ろに足すこと（並びが通知IDに入っている。1予定あたり10種類まで）
const KINDS = ['pstart', 'pend1', 'pend0', 'd1', 'd0', 'pstartT', 'pendT', 'd0T', 'pstart0'] as const;
type Kind = (typeof KINDS)[number];

// 文字列→正整数ハッシュ（通知IDのベース。Javaのint上限内に収める）
function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 100_000_000;
}
function notifId(eventId: string, kind: Kind): number {
  return hashId(eventId) * 10 + KINDS.indexOf(kind);
}

// 指定日付の朝 hour 時（端末ローカル）。dayOffset で前日等にずらす。
function morningOf(dateStr: string, dayOffset = 0, hour = 9): Date {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** key は通知IDの元。日程の分は `<予定のid>:<日程のid>`、自分で入れた日は `<予定のid>:<種類>` にして、本体の通知と重ならないようにする */
type Trigger = { kind: Kind; at: Date; title: string; body: string; key?: string };
/** これから鳴る通知1つ分（画面の言葉を、実際に鳴る物に合わせるため） */
export type Notice = Pick<Trigger, 'kind' | 'at' | 'key'>;

/** その通知が何の日の物か */
export type NoticeKind = '締切' | '受付開始' | '発売' | '開催' | '誕生日' | '行く日' | '当落' | '支払い' | '届く日';

/** 時刻が分かっている予定を、何分前に知らせるか。種類ごとに違うと「いつ来るのか」が分からなくなるので1つにする */
const BEFORE_MIN = 60;

/** その日の時刻（'HH:MM'、端末ローカル）の beforeMin 分前 */
function beforeTime(dateStr: string, time: string, beforeMin: number): Date {
  const [h, m] = time.slice(0, 5).split(':').map(Number);
  const d = new Date(dateStr + 'T00:00:00');
  d.setHours(h, m, 0, 0);
  return new Date(d.getTime() - beforeMin * 60_000);
}
const hm = (t?: string | null) => (t ? t.slice(0, 5) : '');

type OwnDays = Partial<Record<OwnKind, string>>;

/** 日程（昼の部・二次受付など）ごとの通知。own … 自分で入れた日（同じ朝に2通鳴らさない。triggersFor と同じ決まり） */
function scheduleTriggers(e: CalendarEvent, tag: string, lead: number, own: OwnDays): Trigger[] {
  const goods = deriveItemType(e) === 'goods';
  return (e.schedules ?? []).flatMap((s): Trigger[] => {
    const key = `${e.id}:${s.id}`;
    const out: Trigger[] = [];
    if (s.kind === 'preorder') {
      out.push({ key, kind: 'pstart0', at: morningOf(s.start), title: `${tag}本日から${s.label}`, body: `「${e.title}」` });
      if (s.end && s.end !== own.pay) {
        if (lead > 0) out.push({ key, kind: 'pend1', at: morningOf(s.end, -lead), title: `${tag}${s.label}の締切まであと${lead}日`, body: `「${e.title}」` });
        out.push({ key, kind: 'pend0', at: morningOf(s.end), title: `${tag}本日が${s.label}の締切`, body: `「${e.title}」` });
      }
      return out;
    }
    if (goods && s.start === own.dlv) return out;
    if (lead > 0) out.push({ key, kind: 'd1', at: morningOf(s.start, -lead), title: `${tag}${s.label}まであと${lead}日`, body: `「${e.title}」` });
    out.push({ key, kind: 'd0', at: morningOf(s.start), title: `${tag}本日 ${s.label}${s.time ? `（${s.time}〜）` : ''}`, body: `「${e.title}」` });
    if (s.time) out.push({ key, kind: 'd0T', at: beforeTime(s.start, s.time, BEFORE_MIN), title: `${tag}まもなく ${s.label}（${s.time}〜）`, body: `「${e.title}」` });
    return out;
  });
}

/** その予定の日そのものの言葉（行く日・回・自分で入れた日は別）。知らせの題・見終えた所・ベルの言葉で同じ物を使う */
const dayWord = (e: CalendarEvent): NoticeKind => (isBirthdayEvent(e) ? '誕生日' : deriveItemType(e) === 'goods' ? '発売' : '開催');

/** all … サーバーが代わりに送る分（会員）も入れる。届くかどうかを数える時だけ使い、端末に組む時には付けない */
function triggersFor(e: CalendarEvent, { all = false } = {}): Trigger[] {
  const fromServer = !all && serverSends();
  const out: Trigger[] = [];
  const tag = e.workName ? `【${e.workName}】` : '';
  const onsaleWord = dayWord(e);
  const lead = loadNotifyLeadDays(); // マイページの「◯日前」設定
  const ownDates = ownDatesOf(readTentative(), e.id);
  // 自分で入れた日が元の予定の日と同じなら、同じ朝に2通になるので、自分の日の方だけにする。
  // 届く日＝発売日: もう頼んである物なので、発売は要らない。
  // 支払い＝締切日: 同じ朝に同じ予定を開ける1通が残り、締切の時刻の1時間前もそのまま鳴るので、申し込みがまだでも逃さない
  const own: OwnDays = Object.fromEntries(ownDates.map(({ kind, day }) => [kind, day]));
  out.push(...scheduleTriggers(e, tag, lead, own));
  // 自分で入れた日。サーバーは知らないので、プレミアムでも端末から出す
  for (const { kind, day } of ownDates) {
    const key = ownKey(e.id, kind), word = kind === 'dlv' ? OWN_LABEL.dlv : `${OWN_LABEL[kind]}の日`;
    if (lead > 0) out.push({ key, kind: 'd1', at: morningOf(day, -lead), title: `${tag}${word}まであと${lead}日`, body: `「${e.title}」` });
    out.push({ key, kind: 'd0', at: morningOf(day), title: `${tag}本日は${word}です`, body: `「${e.title}」` });
  }
  const hasSession = e.schedules?.some((s) => s.kind === 'session');
  const hasPreorder = e.schedules?.some((s) => s.kind === 'preorder');

  // lead=0（当日のみ）のときは前もっての通知は出さない。当日の朝は締切・発売と同じく必ず出す
  // （前は ◯日前 を選ぶと受付開始の当日朝が出ず、時刻の無い予定は当日に何も届かなかった。2026-10-05 柴野）
  if (e.preorderStart && !hasPreorder) {
    if (lead > 0) out.push({ kind: 'pstart', at: morningOf(e.preorderStart, -lead), title: `${tag}受付開始まであと${lead}日`, body: `「${e.title}」` });
    // プレミアムで時刻の無い予定は、サーバーが同じ朝9時に「受付が始まりました」を送るので、端末からは出さない
    if (e.preorderStartTime || !fromServer) out.push({ kind: 'pstart0', at: morningOf(e.preorderStart), title: `${tag}本日受付開始${e.preorderStartTime ? `（${hm(e.preorderStartTime)}〜）` : ''}`, body: `「${e.title}」` });
    // 時刻が分かっていれば1時間前にも（人気のグッズは開始から数分で売り切れる）
    if (e.preorderStartTime) out.push({ kind: 'pstartT', at: beforeTime(e.preorderStart, e.preorderStartTime, BEFORE_MIN), title: `${tag}まもなく受付開始（${hm(e.preorderStartTime)}〜）`, body: `「${e.title}」` });
  }
  if (e.preorderEnd && !hasPreorder) {
    const paid = e.preorderEnd === own.pay;
    if (lead > 0 && !paid) out.push({ kind: 'pend1', at: morningOf(e.preorderEnd, -lead), title: `${tag}予約締切まであと${lead}日`, body: `「${e.title}」` });
    if (!paid) out.push({ kind: 'pend0', at: morningOf(e.preorderEnd), title: `${tag}本日が予約締切${e.preorderEndTime ? `（${hm(e.preorderEndTime)}まで）` : ''}`, body: `「${e.title}」` });
    // 締切は買う時間が要るので1時間前。プレミアムはサーバーが同じ時刻に送る（早期終了なら送らない）ので、端末からは出さない
    if (e.preorderEndTime && !fromServer) out.push({ kind: 'pendT', at: beforeTime(e.preorderEnd, e.preorderEndTime, BEFORE_MIN), title: `${tag}まもなく予約締切（${hm(e.preorderEndTime)}まで）`, body: `「${e.title}」` });
  }
  // 開催の回が登録されていれば、本体の日付の通知は回の通知と重なるので出さない
  if (hasSession) return out;
  // ピンした日があれば直近のピンを基準にする（無ければ予定本来の日）
  const today = new Date().toISOString().slice(0, 10);
  const nextVisit = (e.visits ?? [])
    .map((v) => v.start).filter((d) => d >= today).sort()[0];
  if (!nextVisit && own.dlv && e.date && deriveItemType(e) === 'goods' && own.dlv === datePeriod(e.date, e.dateLabel).start) return out;
  // 確定していない発売日（上旬・月のみ・季節など）の date は並び替え用の仮の日。「本日発売」「あと◯日」は出さず、
  // その時期に入った日の朝に1回だけ知らせる（「10月中」の予定に10/31の朝「本日発売」が届いていた。2026-09-28）
  if (!nextVisit && e.date && e.dateLabel) {
    out.push({ kind: 'd0', at: morningOf(datePeriod(e.date, e.dateLabel).start), title: `${tag}${onsaleWord}の時期になりました`, body: `「${e.title}」（日付は未定）` });
    return out;
  }
  const baseDate = nextVisit ?? e.date;
  if (baseDate) {
    const word = nextVisit ? '行く日' : onsaleWord;
    if (lead > 0) out.push({ kind: 'd1', at: morningOf(baseDate, -lead), title: `${tag}${word}まであと${lead}日`, body: `「${e.title}」` });
    out.push({ kind: 'd0', at: morningOf(baseDate), title: nextVisit ? `${tag}本日は行く日です` : `${tag}本日${word}${e.time ? `（${hm(e.time)}〜）` : ''}`, body: `「${e.title}」` });
    // 発売・開催の時刻が分かっていれば1時間前にも（「11時発売」を11時に逃さないように）
    if (!nextVisit && e.time) out.push({ kind: 'd0T', at: beforeTime(e.date!, e.time, BEFORE_MIN), title: `${tag}まもなく${word}（${hm(e.time)}〜）`, body: `「${e.title}」` });
  }
  return out;
}

/** この予定で、これから鳴る通知（早い順）。「お知らせします」と言う前に数える。1つも無ければ、ベルを ON にしても何も届かない。
 *  通知の設定（◯日前）と予定の日時だけで決める。許可・ベルの ON・端末の対応は見ない */
export function upcomingNotices(e: CalendarEvent): Notice[] {
  const now = Date.now();
  return triggersFor(e, { all: true }).filter((t) => t.at.getTime() > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime()).map(({ kind, at, key }) => ({ kind, at, key }));
}

/** その通知が何の日の物か。見終えた所（noticeWord）とベル（noticeText）の言葉は、ここの1つで決める */
function kindOf(e: CalendarEvent, t: Notice): NoticeKind {
  const own = OWN_KINDS.find((k) => t.key === ownKey(e.id, k));
  if (own) return OWN_LABEL[own] as NoticeKind;
  if (t.kind.startsWith('pstart')) return '受付開始';
  if (t.kind.startsWith('pend')) return '締切';
  if (t.key) return '開催';   // 回
  const today = new Date().toISOString().slice(0, 10);
  return (e.visits ?? []).some((v) => v.start >= today) ? '行く日' : dayWord(e);
}

/** 上の通知が、それぞれ何の日の物か（早い順）。数え方は upcomingNotices の1つだけ */
export function upcomingNoticeKinds(e: CalendarEvent): { kind: NoticeKind; at: Date }[] {
  return upcomingNotices(e).map((t) => ({ kind: kindOf(e, t), at: t.at }));
}

/** 「◯◯の前に知らせる」の◯◯。鳴る物がある種類を、急ぐ順に1つ。1つも鳴らなければ null */
export function noticeWord(events: CalendarEvent[]): NoticeKind | null {
  const kinds = new Set(events.flatMap((e) => upcomingNoticeKinds(e).map((n) => n.kind)));
  return (['締切', '受付開始', '発売', '開催', '誕生日', '行く日', '支払い', '当落', '届く日'] as const).find((k) => kinds.has(k)) ?? null;
}

/** ON にした時の一言。いちばん早く鳴る日の、残っている分だけを言う（「3日前と当日の朝」と言って、3日前がもう過ぎていた）。
 *  1つも鳴らなければ null */
export function noticeText(e: CalendarEvent): string | null {
  const first = upcomingNotices(e)[0];
  if (!first) return null;
  // 受付開始・締切・発売（開催・行く日）と、回・自分で入れた日ごとにまとめる
  const part = (k: Kind) => (k.startsWith('pstart') ? 'start' : k.startsWith('pend') ? 'end' : 'day');
  const groupOf = (t: Notice) => `${t.key ?? ''}|${part(t.kind)}`;
  const all = triggersFor(e, { all: true });
  const now = Date.now();
  const left = all.filter((t) => t.at.getTime() > now && groupOf(t) === groupOf(first)).map((t) => t.kind);
  const today = new Date().toDateString();
  const name = kindOf(e, first);

  if (!left.some((k) => k === 'd0' || k === 'pstart0' || k === 'pend0')) {
    // 当日の朝はもう過ぎて、1時間前だけが残っている
    const at = first.at;
    const day = at.toDateString() === today ? '今日' : `${at.getMonth() + 1}/${at.getDate()} `;
    return `${day}${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}にお知らせします`;
  }
  if (!first.key && first.kind === 'd0' && name !== '行く日' && e.dateLabel) return `${name}の時期になったらお知らせします`;

  const lead = left.some((k) => k === 'd1' || k === 'pstart' || k === 'pend1');
  const when = lead ? `${loadNotifyLeadDays()}日前と当日の朝` : '当日の朝';
  // 今日がもう鳴らない日（時刻の無い締切の当日など）なら、どの日の話かを添える
  const silent = all.some((t) => groupOf(t) !== groupOf(first) && ['d0', 'pstart0', 'pend0'].includes(t.kind)
    && t.at.toDateString() === today && t.at.getTime() <= now && !all.some((o) => groupOf(o) === groupOf(t) && o.at.getTime() > now));
  return `${silent ? `${name}の` : ''}${when}にお知らせします`;
}

/** 今の通知許可の状態。'prompt' は「まだ聞いていない」＝アプリから聞ける。
 *  'denied' はOSに断られた状態で、**アプリからはもう聞けない**（端末の設定を開いてもらうしかない）。 */
export async function notificationPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unsupported'> {
  if (!native()) return 'unsupported';
  try {
    const cur = await LocalNotifications.checkPermissions();
    if (cur.display === 'granted') return 'granted';
    if (cur.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

/** 通知が許可された直後に出す合図。useNotificationScheduler がプッシュの宛先を登録し直す */
export const NOTIFY_PERMISSION_EVENT = 'fan-notify-permission';

/** 通知許可を確認・要求。許可されていれば true。
 *  **人が押したとき（ベル・通知の設定・加入直後の設定）だけ呼ぶこと**。起動時の処理から呼ぶと、
 *  オンボーディングの途中に許可のダイアログが割り込む（2026-09-29 柴野。起動時は notificationPermission で見るだけ）。 */
export async function ensurePermission(): Promise<boolean> {
  if (!native()) return false;
  const cur = await LocalNotifications.checkPermissions();
  if (cur.display === 'granted') return true;
  if (cur.display === 'denied') return false;
  // iOS: ATTのダイアログが出ている最中なら閉じるまで待つ。重ねると片方が表示されないまま消える
  // （2026-08-17 実機で確認。Guideline 2.1 の「ATTが見つからない」の実態がこれ）
  await waitForTrackingDialog();
  const req = await LocalNotifications.requestPermissions();
  const ok = req.display === 'granted';
  if (ok) window.dispatchEvent(new Event(NOTIFY_PERMISSION_EVENT));
  return ok;
}

/** 1予定分を組み直す（既存を消してから未来分のみ登録）。 */
export async function scheduleForEvent(e: CalendarEvent): Promise<void> {
  if (!native()) return;
  await cancelForEvent(e.id, e.schedules?.map((s) => s.id));
  const now = Date.now();
  const notifications = triggersFor(e)
    .filter((t) => t.at.getTime() > now)
    .map((t) => ({
      id: notifId(t.key ?? e.id, t.kind),
      title: t.title,
      body: t.body,
      schedule: { at: t.at },
      extra: { eventId: e.id },
    }));
  if (notifications.length) await LocalNotifications.schedule({ notifications });
}

/** ♡に通知をそろえる（2026-10-31 柴野）。♡を外したら OFF。♡で ON にするのは、プレミアムの人と、通知の設定で
 *  「♡を押したら通知もONにする」を選んだ人（無料は 2026-11-07 から既定 OFF・プレミアムは 2026-12-05 から必ず）。
 *  許可がまだならここで聞く。断られたら OFF のまま。案内の間はベルの段階で聞くので、♡では何もしない。 */
export async function syncNotifyWithLike(e: CalendarEvent, liked: boolean): Promise<void> {
  if (!liked) {
    if (isNotifyOn(e.id)) setNotifyOn(e.id, false);
    await cancelForEvent(e.id, e.schedules?.map((s) => s.id));
    // ベルで止めた印も外す（♡を付け直したら、また届くように）
    setMutedEventId(e.id, false);
    return;
  }
  const prefs = loadBellPrefs();
  const premium = isPremiumCached();
  if (!native() || document.body.dataset.tourStep || !prefs.reminder || !(prefs.onLike || premium)) return;
  if (!(await ensurePermission())) return;
  setNotifyOn(e.id, true);
  await scheduleForEvent(e);
}

/** 無料お試しの終わりを知らせる通知のID。予定用のIDと衝突しない固定値にしてある。 */
const TRIAL_NOTIF_ID = 2_000_000_001;
/** 何日前に知らせるか。当日だと解約する時間が無く、遠すぎると忘れられる。 */
const TRIAL_LEAD_DAYS = 2;

/** 無料お試しの終わりを知らせる通知を組み直す。
 *  黙って請求が始まると、解約と低評価に直結する（本人が「知らされていない」と感じる）。
 *  お試し中でないときは登録しない。月額の更新日ごとに知らせるのは邪魔なだけなので。 */
export async function scheduleTrialEndReminder(expiresAt: string | null, isTrial: boolean): Promise<void> {
  if (!native()) return;
  await LocalNotifications.cancel({ notifications: [{ id: TRIAL_NOTIF_ID }] });
  if (!isTrial || !expiresAt) return;
  const at = new Date(Date.parse(expiresAt) - TRIAL_LEAD_DAYS * 86400000);
  if (at.getTime() <= Date.now()) return;
  await LocalNotifications.schedule({
    notifications: [{
      id: TRIAL_NOTIF_ID,
      title: '無料お試しがもうすぐ終わります',
      body: `${TRIAL_LEAD_DAYS}日後から料金がかかります。続けない場合はストアの定期購入から解約できます。`,
      schedule: { at },
    }],
  });
}

/** 1予定分の通知を全キャンセル。 */
export async function cancelForEvent(eventId: string, scheduleIds: string[] = []): Promise<void> {
  if (!native()) return;
  // 自分で入れた日は、今入っていなくても消す（消した後・日を変えた後に前の通知が残らないように）
  const keys = [eventId, ...scheduleIds.map((s) => `${eventId}:${s}`), ...OWN_KINDS.map((k) => ownKey(eventId, k))];
  await LocalNotifications.cancel({ notifications: keys.flatMap((key) => KINDS.map((k) => ({ id: notifId(key, k) }))) });
}

// iOSは**アプリあたり保留中の通知が64件まで**で、超えたぶんは黙って捨てられる
// （Androidにこの制限は無い）。1予定で最大5件積むので、ベルONが13件を超えると
// 上限に当たる。近い日のものから詰めて、無料お試しリマインダー用に少し空けておく。
const IOS_PENDING_LIMIT = 60;

/** 起動/復帰時に全体を組み直す。events から「いいね済み×ベルON×未来」を抽出。 */
export async function rescheduleAll(events: CalendarEvent[]): Promise<void> {
  if (!native()) return;
  // 起動・復帰のたびに通るので、許可は聞かずに見るだけ（聞くのはベルを押したとき）
  if ((await notificationPermission()) !== 'granted') return;
  const pending = await LocalNotifications.getPending();
  if (pending.notifications.length) await LocalNotifications.cancel(pending);

  const notifyIds = loadNotifyEventIds();
  // プレミアムは♡しただけで対象（ベルで止めたものと、「ベルを押したときにONにするもの」で端末の通知を外した人は除く）。
  // 無料はベルを押したものだけ（constants.ts の isNotifyActive と同じ決め方）
  const premium = isPremiumCached();
  const muted = loadMutedEventIds();
  const reminderOn = loadBellPrefs().reminder;
  const targets = events.filter((e) => e.likedByMe && (premium
    ? !muted.has(e.id) && (reminderOn || notifyIds.has(e.id))
    : notifyIds.has(e.id)));
  const now = Date.now();

  // 予定ごとに登録すると、上限に当たったとき「先に処理した予定だけ入る」＝
  // 日付が遠いものが近いものを押し出すことがある。全部集めてから**近い順**に詰める。
  // （まとめて1回で渡すぶん、プラグイン呼び出しの往復も減る）
  const all = targets
    .flatMap((e) => triggersFor(e).map((t) => ({ e, t })))
    .filter(({ t }) => t.at.getTime() > now)
    .sort((a, b) => a.t.at.getTime() - b.t.at.getTime());

  const capped = Capacitor.getPlatform() === 'ios' ? all.slice(0, IOS_PENDING_LIMIT) : all;
  if (!capped.length) return;

  await LocalNotifications.schedule({
    notifications: capped.map(({ e, t }) => ({
      id: notifId(t.key ?? e.id, t.kind),
      title: t.title,
      body: t.body,
      schedule: { at: t.at },
      extra: { eventId: e.id },
    })),
  });
}
