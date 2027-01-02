// プッシュ通知（FCM・ネイティブのみ）。
//
// ローカル通知（notifications.ts）との住み分け:
//   ローカル … 端末で完結する予定リマインダー（発売・締切の◯日前と当日の朝9時）
//   プッシュ … サーバーが**その場で**知らせたいこと（値下げ・再入荷・受付開始の検知）。
//              端末がスケジュールを持てない＝サーバーが起点になるものだけをこちらに置く。
//
// ここがやるのは「宛先の登録と後片付け」だけ。誰に送るかの判定（プレミアム・ミュート・いいね）は
// すべてサーバー側（api/refresh-offers.ts）にある。クライアントに判定を置くと、
// 送ってから捨てることになり通知が漏れる／二重になる。
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { supabase } from './supabase';
import { pushAppStateDone } from './appState';
import { loadMutedWorkIds, saveMutedWorkIds } from './constants';

// iOS だけ別のプラグインを使う理由:
// @capacitor/push-notifications の iOS 実装が返すのは **APNsのデバイストークン**で、
// FCMの登録トークンではない（Android は内部でFCMを使うのでそのまま使える）。
// サーバー(api/_alerts.ts)は push_tokens の値をFCMトークンとして送るので、
// APNsトークンを入れると毎回「無効なトークン」で弾かれ、掃除ロジックに消される。
// iOS では @capacitor-firebase/messaging からFCMトークンを取って登録する。
// 配信中のAndroidには手を触れない（壊すリスクを負わない）。
const isIOS = (): boolean => Capacitor.getPlatform() === 'ios';

/** プッシュが使えるか（ネイティブ かつ プラグイン同梱のビルド）。旧APK・Webでは false。 */
export const pushSupported = (): boolean =>
  Capacitor.isNativePlatform() &&
  Capacitor.isPluginAvailable(isIOS() ? 'FirebaseMessaging' : 'PushNotifications');

const TOKEN_KEY = 'fan_push_token';
/** 宛先をサーバーに登録できた時刻。これがある端末だけ、サーバーが送る通知を端末から出さない（notifications.ts） */
const READY_KEY = 'fan_push_ready_at';
/** 起動のたびに登録し直すので、これより古ければ届かないものとして扱う */
const READY_TTL_MS = 14 * 86400000;

// リスナーの二重登録を防ぐフラグ（同じ通知で2回遷移させない）
let registered = false;
let openerBound = false;

/** 通知チャンネル。Android 8以降は必須で、無いとFCMが既定チャンネルにフォールバックし、
 *  重要度や表示名をこちらで決められない（AndroidManifest の default_notification_channel_id と揃える）。 */
const CHANNEL_ID = 'fanhive_default';

function rememberToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(READY_KEY); }
  } catch { /* noop */ }
}

/** この端末に、サーバーからのプッシュが届く見込みがあるか（宛先を最近サーバーに登録できた）。
 *  届かない端末（通知の宛先が取れない・登録に失敗した）では、プレミアムでも端末の通知を全部出す。
 *  前は「プレミアムならサーバーが送る」として端末から出さず、宛先の無い人には何も届かなかった（2026-12-05） */
export function pushReady(): boolean {
  try { return Date.now() - Number(localStorage.getItem(READY_KEY) ?? 0) < READY_TTL_MS; } catch { return false; }
}

function lastToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

async function saveToken(userId: string, token: string): Promise<void> {
  const { error } = await supabase.from('push_tokens').upsert(
    { user_id: userId, token, platform: Capacitor.getPlatform() === 'ios' ? 'ios' : 'android', updated_at: new Date().toISOString() },
    { onConflict: 'user_id,token' },
  );
  rememberToken(token);
  try {
    if (error) localStorage.removeItem(READY_KEY);
    else localStorage.setItem(READY_KEY, String(Date.now()));
  } catch { /* noop */ }
}

/** アプリを開いている間に届いたプッシュの通知ID（予定の通知・お試しの終わりの通知と重ならない範囲。Java の int に収まる） */
const FOREGROUND_ID_BASE = 2_100_000_000;

/** アプリを開いている間に届いたプッシュを、端末の通知として出す（Android・2026-12-05）。
 *  Android はアプリが前にあるとき FCM の通知を表示せず、アプリに渡すだけ（受け口は registerPush を参照）。
 *  アプリの中で「テスト通知」を押しても何も出ず、受付開始などもアプリを開いている間に届くと消えていた。
 *  押したときの行き先は data（eventId・path）をそのまま渡す（useNotificationScheduler のタップの処理）。
 *  iOS と、Android で push-notifications 側の受け口が受けたときは、capacitor.config の
 *  PushNotifications.presentationOptions でプラグインが自分で出す。ここで出すのは Firebase 側が受けた Android だけ */
let lastShown = { key: '', at: 0 };
async function showWhileOpen(title?: string, body?: string, data?: Record<string, unknown>): Promise<void> {
  if (!title && !body) return;
  // 受け口が2つある（下の registerPush）。同じものが両方から来ても1回だけ出す
  const key = `${title ?? ''}\n${body ?? ''}`;
  if (key === lastShown.key && Date.now() - lastShown.at < 3000) return;
  lastShown = { key, at: Date.now() };
  try {
    await LocalNotifications.schedule({
      notifications: [{
        id: FOREGROUND_ID_BASE + (Date.now() % 1_000_000),
        title: title ?? 'FanHive',
        body: body ?? '',
        extra: { ...(data ?? {}) },
        // サーバーからの通知と同じチャンネル（重要度が高い＝画面の上に出る）。registerPush で先に作ってある
        channelId: CHANNEL_ID,
      }],
    });
  } catch { /* 出せなくてもアプリは動く */ }
}

/** 宛先を登録する。起動時とログイン直後、通知が許可された直後に呼ぶ（同じトークンでも upsert で updated_at が延びる）。
 *
 *  **ここでは通知の許可を聞かない**。許可を聞くのはベルなどを押したとき（notifications.ts の ensurePermission）だけ。
 *  前は起動時にここで聞いていて、オンボーディングの途中に割り込んでいた（2026-09-29 柴野）。
 *  許可はローカル通知と共通（iOS・Android とも OS の通知の許可は1つ）なので、許可されていれば登録だけする。
 *
 *  ⚠️ google-services.json がまだ無いビルドでは Firebase の初期化に失敗して register() が投げる。
 *  プッシュが無いだけでアプリは動くので、握りつぶして黙って諦める。 */
export async function registerPush(userId: string): Promise<void> {
  if (!pushSupported()) return;

  if (isIOS()) {
    try {
      const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');
      if ((await FirebaseMessaging.checkPermissions()).receive !== 'granted') return;

      // トークンは後から作り直されることがある（アプリ再インストール・復元など）。
      // 更新を取りこぼすと通知が届かなくなるので購読しておく。
      if (!registered) {
        registered = true;
        await FirebaseMessaging.addListener('tokenReceived', (e) => {
          if (e.token) void saveToken(userId, e.token);
        });
      }
      const { token } = await FirebaseMessaging.getToken();
      if (token) await saveToken(userId, token);
    } catch { /* Firebase未設定のビルド。プッシュ無しで動かす */ }
    return;
  }

  try {
    if ((await PushNotifications.checkPermissions()).receive !== 'granted') return;

    // 通知チャンネルを用意（同じidで何度呼んでも増えない）
    try {
      await PushNotifications.createChannel({
        id: CHANNEL_ID, name: 'お知らせ',
        description: '値下げ・受付開始・フォロー作品の新着',
        importance: 4, visibility: 1,
      });
    } catch { /* 非対応端末では何もしない */ }

    // ⚠️ ここで removeAllListeners() を呼んではいけない。
    // onPushOpened() が登録する**タップ用リスナーまで消える**（2つを await せず並行で呼ぶので、
    // 順序次第で「通知をタップしても何も起きない」になる）。二重登録は下のフラグで防ぐ。
    if (!registered) {
      registered = true;
      await PushNotifications.addListener('registration', (t) => { void saveToken(userId, t.value); });
      // ⚠️ Android のアプリには @capacitor-firebase/messaging も入っていて、FCM の受け口が2つある。
      // Android は先に書かれた方（Firebase 側）にしか渡さないので、前にいるときの通知はこちらに来る。
      // push-notifications の pushNotificationReceived だけ聞いていたら何も出なかった（2026-12-05 柴野「やっぱり届かない」）。
      // push-notifications 側が受けたときは capacitor.config の presentationOptions でプラグインが出すので、ここでは聞かない（二重になる）
      try {
        if (Capacitor.isPluginAvailable('FirebaseMessaging')) {
          const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');
          await FirebaseMessaging.addListener('notificationReceived', (e) => {
            void showWhileOpen(e.notification.title, e.notification.body, e.notification.data as Record<string, unknown> | undefined);
          });
        }
      } catch { /* Firebase の入っていない古いアプリ。上の受け口だけで動く */ }
      // 失敗しても再試行はしない（次の起動でまた register される）
      await PushNotifications.addListener('registrationError', () => { /* noop */ });
    }
    // ⚠️ google-services.json が無いビルドでは register() が**投げずに返ってこない**
    // （FirebaseAppの初期化に失敗したまま待ち続ける）。待ちっぱなしにしないよう打ち切る。
    // トークンは 'registration' イベントで届くので、ここで待つ必要はもともと無い。
    await Promise.race([
      PushNotifications.register(),
      new Promise((r) => setTimeout(r, 10_000)),
    ]);
  } catch { /* Firebase未設定のビルド。プッシュ無しで動かす */ }
}

/** 通知タップ時の遷移を配線する。
 *  1件の通知は data.eventId（その商品へ）、まとめの通知は data.path（まとめページへ）を持つ。 */
export async function onPushOpened(go: (path: string) => void): Promise<void> {
  if (!pushSupported() || openerBound) return;
  openerBound = true;
  const toPath = (data: { eventId?: string; path?: string } | undefined): string | null =>
    data?.path ?? (data?.eventId ? `/item/${data.eventId}` : null);
  // 押したときの知らせは、受け手になったプラグインからしか来ない。iOS は push-notifications 側が受け手になる
  // （capacitor.config の PushNotifications を参照）ので、Firebase 側だけ聞いていると押しても予定が開かなかった。
  // 両方で聞き、同じ行き先が続けて来たら1回だけ開く（2026-12-05）
  let last = { path: '', at: 0 };
  const open = (data: unknown) => {
    const path = toPath(data as { eventId?: string; path?: string } | undefined);
    if (!path || (path === last.path && Date.now() - last.at < 3000)) return;
    last = { path, at: Date.now() };
    go(path);
  };
  try {
    await PushNotifications.addListener('pushNotificationActionPerformed', (a) => open(a.notification.data));
  } catch { /* noop */ }
  if (!isIOS()) return;
  try {
    const { FirebaseMessaging } = await import('@capacitor-firebase/messaging');
    await FirebaseMessaging.addListener('notificationActionPerformed', (a) => open(a.notification.data));
  } catch { /* noop */ }
}

// ─── フォロー作品の新着まとめのON/OFF（毎朝9時・2026-10-04 から無料の人にも送る）──────────────
//
// ⚠️ 端末間同期（appState.ts の pushAppState）には**乗せない**。
// あちらは「デバイス間の同時同期」の判定で止まることがあり、そうなるとOFFがサーバーに
// 届かず「止めたのに送られ続ける」ことになる。通知の停止は必ず届く必要があるので直接書く。
const DIGEST_OFF_KEY = 'fan_new_events_digest_off';

/** まとめ通知を受け取るか。既定はON（オプトアウト方式）。 */
export function isDigestOn(): boolean {
  try { return localStorage.getItem(DIGEST_OFF_KEY) !== '1'; } catch { return true; }
}

// 通知の設定の保存は1つずつ。端末の控えはサーバーに届いてから変えるので、続けて押した時に前の分を待たないと、
// 後の保存が前の変更を消す（作品ごとの設定は、まとめて1つの値で送るため）
let saving: Promise<unknown> = Promise.resolve();
function inOrder<T>(save: () => Promise<T>): Promise<T> {
  const p = saving.then(save, save);
  saving = p;
  return p;
}

/** 保存できなければ投げる（止まっていないのに「止めました」と見せない） */
export function setDigestOn(userId: string, on: boolean): Promise<void> {
  return inOrder(async () => {
    const { error } = await supabase.from('user_app_state').upsert(
      { user_id: userId, new_events_digest_off: !on, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    if (error) throw error;
    try {
      if (on) localStorage.removeItem(DIGEST_OFF_KEY);
      else localStorage.setItem(DIGEST_OFF_KEY, '1');
    } catch { /* noop */ }
  });
}

// 届き方（課金の人だけが選べる・2026-10-04）。サーバーの api/notify-new-events.ts が読む。
// instant … 30分ごとにまとめて（プレミアムの既定・2026-12-19）／ thrice … 9・13・19時 ／ daily … 9時（無料はこれだけ）
export type NotifyMode = 'instant' | 'thrice' | 'daily';
const NOTIFY_MODE_KEY = 'fan_new_events_notify';

export function getNotifyMode(premium = false): NotifyMode {
  try {
    const v = localStorage.getItem(NOTIFY_MODE_KEY);
    if (v === 'instant' || v === 'thrice' || v === 'daily') return v;
  } catch { /* 下の既定 */ }
  return premium ? 'instant' : 'daily';
}

/** 止める設定と同じく、端末間同期には乗せずに直接書く（必ずサーバーに届かないと意味がない）。
 *  列（sql/2026-10-04-new-events-notify.sql）が無い環境では書けないので、失敗を返す */
export function setNotifyMode(userId: string, mode: NotifyMode): Promise<boolean> {
  return inOrder(async () => {
    const { error } = await supabase.from('user_app_state').upsert(
      { user_id: userId, new_events_notify: mode, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    if (error) return false;
    try { localStorage.setItem(NOTIFY_MODE_KEY, mode); } catch { /* noop */ }
    return true;
  });
}

// 作品ごとの届き方（課金の人だけ・2026-10-05）。{ <work_id>: mode }。無い作品は全体の設定に従う。
// 「通知しない」は作品ごとのミュート（constants の muted_work_ids）で表すので、ここには入れない
const WORK_MODES_KEY = 'fan_new_events_notify_works';

export function getWorkNotifyModes(): Record<string, NotifyMode> {
  try {
    const v = JSON.parse(localStorage.getItem(WORK_MODES_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

/** mode を null にすると、その作品は全体の設定に戻る。列が無い環境では書けないので失敗を返す */
export function setWorkNotifyMode(userId: string, workId: string, mode: NotifyMode | null): Promise<boolean> {
  return inOrder(async () => {
    const all = getWorkNotifyModes();
    if (mode) all[workId] = mode; else delete all[workId];
    const { error } = await supabase.from('user_app_state').upsert(
      { user_id: userId, new_events_notify_works: all, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    if (error) return false;
    try { localStorage.setItem(WORK_MODES_KEY, JSON.stringify(all)); } catch { /* noop */ }
    return true;
  });
}

/** 作品ごとの「通知しない」（値下げ・再入荷も一緒に止まる）。届かないまま手元だけ変えると、次の起動でサーバーの値に
 *  戻り、止めたはずの通知が届く。保存できた時だけ端末の控えを変え、できなければ false */
export function setWorkMuted(workId: string, muted: boolean): Promise<boolean> {
  return inOrder(async () => {
    const ids = [...loadMutedWorkIds()].filter((id) => id !== workId);
    if (muted) ids.push(workId);
    if (!(await pushAppStateDone('muted_work_ids', ids))) return false;
    saveMutedWorkIds(ids);
    return true;
  });
}

/** ログイン時にサーバーの設定を端末へ引き戻す（別端末で切った設定を尊重する）。 */
export async function loadDigestSetting(userId: string): Promise<void> {
  const { data } = await supabase.from('user_app_state').select('new_events_digest_off').eq('user_id', userId).maybeSingle();
  if (!data) return;
  try {
    if (data.new_events_digest_off === true) localStorage.setItem(DIGEST_OFF_KEY, '1');
    else localStorage.removeItem(DIGEST_OFF_KEY);
  } catch { /* noop */ }
  // 届き方は列が無い環境もあるので別に読む（失敗しても止める設定の読み込みは済んでいる）
  const { data: m } = await supabase.from('user_app_state').select('new_events_notify').eq('user_id', userId).maybeSingle();
  const mode = (m as { new_events_notify?: string | null } | null)?.new_events_notify;
  try {
    if (mode === 'instant' || mode === 'thrice' || mode === 'daily') localStorage.setItem(NOTIFY_MODE_KEY, mode);
  } catch { /* noop */ }
  const { data: w } = await supabase.from('user_app_state').select('new_events_notify_works').eq('user_id', userId).maybeSingle();
  const works = (w as { new_events_notify_works?: unknown } | null)?.new_events_notify_works;
  try { if (works && typeof works === 'object') localStorage.setItem(WORK_MODES_KEY, JSON.stringify(works)); } catch { /* noop */ }
}

/** ログアウト時に**この端末の宛先だけ**を消す。
 *  消さないと、次にこの端末を使う別アカウント宛の通知が前の持ち主に届く。
 *  他の端末の宛先（同じアカウントの別スマホ）は残す。 */
export async function unregisterPush(userId: string): Promise<void> {
  const token = lastToken();
  rememberToken(null);
  if (!token) return;
  await supabase.from('push_tokens').delete().eq('user_id', userId).eq('token', token);
}
