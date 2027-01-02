import { createContext, useContext, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { storedSession, supabase } from '../lib/supabase';
import { setAppStateUser, setAppStateSync, syncAppState } from '../lib/appState';
import { setImageViewer } from '../lib/image';
import { refreshPremium, clearPremium, setFollowLimitAccount } from '../lib/premium';
import { configureBilling } from '../lib/billing';
import { IS_AUTOMATED, setScreenLogUser } from '../lib/screenLog';
import { setAcquisitionUser } from '../lib/acquisition';

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  /** 端末の控えの人で先に出していて、ログインの更新がまだ届いていない（圏外・遅い時） */
  waiting: boolean;
};

const AuthContext = createContext<AuthContextValue>({ user: null, loading: true, waiting: false });

// 前はここで新しい人全員に既定の作品（ちいかわ・ハイキュー!!）を自動でフォローさせていた。
// 2026-09-29 にやめた（柴野）。作品はオンボーディングで必ず1つ以上選んでもらう。
// 端末設定をこの端末で一度でも同期できた人（値は user_id）。2回目からは起動時に同期を待たない
const SYNCED_ONCE_KEY = 'fan_app_state_synced_v1';

// 期限切れのログインの更新を、これだけ待っても届かなければ、端末の控えの人で先に出す
const HOLD_MS = 3000;
// supabase-js が「期限切れ」と見て更新を始める残り時間（auth-js の EXPIRY_MARGIN_MS）と同じ
const EXPIRY_MARGIN_MS = 90_000;

// 匿名サインインは1回の起動で1回だけ。開発時の StrictMode は起動の処理を2回走らせるので、
// そのままだと匿名アカウントが2つでき、画面は1つ目・通信は2つ目のアカウントになる。
// その間に作品を押すと、DB が「本人ではない」と弾いて「フォローに失敗しました」になっていた（2026-09-29）
let anonSignIn: ReturnType<typeof supabase.auth.signInAnonymously> | null = null;
function signInAnonymouslyOnce() {
  // 動作確認のスクリプト・クローラーには印を付ける（ダッシュボードの人数から外す。sql/2026-10-08-screen-views.sql）
  if (!anonSignIn) anonSignIn = supabase.auth.signInAnonymously(IS_AUTOMATED ? { options: { data: { automated: true } } } : undefined)
    .finally(() => { anonSignIn = null; });
  return anonSignIn;
}

/** 共有された予定のページ（/e/:id）を Web で見に来た人。アカウントを作らない（見るだけ。人数も膨らむ） */
const onSharedPage = () => !Capacitor.isNativePlatform() && /^\/e\//.test(window.location.pathname);

/** 利用者が決まらないまま止まった時のやり直し（圏外で初めて開いた人が、つながった後に使えるように）。
 *  ログインの控えが残っている人は、getSession の中で更新をやり直すだけ。新しい人は作らない */
export async function retrySignIn(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session || storedSession() || onSharedPage()) return;
  await signInAnonymouslyOnce();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let activatedId: string | null = null;
    /** 更新を待たずに、控えから出している人 */
    let held: string | null = null;

    // user を公開する前にアプリ状態の同期を確定させる。
    // 同期はサーバーが遅い/落ちている場合に起動を止めないよう上限を切り、超えたらローカルのまま進む。
    const activate = async (u: User) => {
      // getSession と onAuthStateChange の両方から同じ人で呼ばれるので、2回目は何もしない
      if (activatedId === u.id) return;
      activatedId = u.id;
      setAppStateUser(u.id);
      setImageViewer(u.id);
      setScreenLogUser(u.id);
      setAcquisitionUser(u.id);
      // 端末設定（通知ベル・ミュート・作品の色など）の同期は**全員**に開放している。
      // 元は有料機能だったが、投稿・いいね・フォローはそもそもアカウントに紐付いていて
      // 無料でも別端末で見られる＝「複数端末で使える」は有料の売りとして成立しなかった
      // （2026-08-14 本人判断で有料リストから外した）。
      setAppStateSync(true);
      // 端末設定の同期を待つのは**その端末で初めて同期するときだけ**。
      // 2回目からは手元に前回の写しがあるので、画面を先に出して裏で同期する
      // （毎回待っていたため、起動のたびにデータの表示が1往復以上遅れていた）。
      // 控えから出している間も待たない（通信できていないので、同期できた印も付けない）
      if (held || localStorage.getItem(SYNCED_ONCE_KEY) === u.id) {
        syncAppState(u.id).catch(() => { /* 失敗してもローカルは無事 */ });
      } else {
        await Promise.race([
          syncAppState(u.id).then(() => { try { localStorage.setItem(SYNCED_ONCE_KEY, u.id); } catch { /* noop */ } }),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      }
      if (cancelled) return;
      // 無料のフォロー上限はアカウントを作った日で変わる。画面が user を見る前に入れる
      setFollowLimitAccount(u.created_at);
      setUser(u);
      setLoading(false);
      // 課金SDKのユーザーIDを Supabase の user_id に合わせる。
      // ここがズレると Webhook から user_private に引き当てられない
      configureBilling(u.id).catch(() => { /* 購入時にもう一度試す */ });
      // 会員状態は起動を待たせない（キャッシュで即答し、確定したらストア経由で切り替わる）
      // 端末設定の同期は会員状態に関係なく続ける。ここで無料の人の同期を止めていたため、
      // 起動後に変えた作品の色・通知ベルなどがサーバーに届かず、次の起動で古い値に戻っていた（2026-09-20 修正）
      refreshPremium(u.id).catch(() => { /* 取れなければ無料のまま */ });
    };

    // 期限切れのまま圏外・遅い時は、更新を最大50秒待つ間、控えがあっても骨組みのままだった。控えの人で先に出す（2027-01-02）。
    // 自分の表の読み書きは、更新が届くまで lib/supabase.ts が止めている（控えは空で上書きされない）
    const hold = () => {
      const s = storedSession();
      if (cancelled || held || activatedId || !s?.user) return;
      held = s.user.id;
      setWaiting(true);
      activate(s.user);
    };
    /** サーバーから届いた本物のログイン */
    const confirm = (u: User) => {
      const was = held;
      held = null;
      setWaiting(false);
      // 控えから出した時の同期と会員の確かめは通信できていないので、もう1回
      if (was === u.id) {
        syncAppState(u.id).catch(() => { /* 次の起動でまた */ });
        refreshPremium(u.id).catch(() => { /* 維持 */ });
      }
      activate(u);
    };
    const stored = storedSession();
    const holdTimer = stored && stored.expiresAt - Date.now() < EXPIRY_MARGIN_MS
      ? setTimeout(hold, navigator.onLine === false ? 0 : HOLD_MS) : undefined;

    // 既存セッションを確認し、なければ匿名サインイン（成功時は onAuthStateChange 経由で activate）。
    const sharedPage = onSharedPage();
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return;
      if (session?.user) {
        confirm(session.user);
      } else if (storedSession()) {
        // 控えが残っているのに返らないのは、期限切れの更新が通信で失敗した時。ここで匿名サインインすると控えが別の人に
        // 置き換わり、匿名の人は元に戻れない（2027-01-02）。つながれば supabase-js が自分で更新し、下の onAuthStateChange に届く
        hold();
        setLoading(false);
      } else if (sharedPage) {
        setLoading(false);
      } else {
        signInAnonymouslyOnce().then(({ error }) => {
          if (error && !cancelled) setLoading(false);
        });
      }
    }).catch(() => { if (!cancelled) { hold(); setLoading(false); } });

    // セッション変化を監視
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        // onAuthStateChange のコールバック内で supabase を直接 await するとロック競合の恐れが
        // あるため、setTimeout で外に出してから activate する
        const u = session.user;
        setTimeout(() => { if (!cancelled) confirm(u); }, 0);
      } else if (event === 'SIGNED_OUT' || !storedSession()) {
        // 更新が通信で失敗した時も、最初の知らせは「無し」で来る。控えが残っていれば、ログアウトとして片づけない
        const was = held;
        held = null;
        setWaiting(false);
        activatedId = null;
        setUser(null);
        setLoading(false);
        clearPremium();       // 別アカウントに有料状態を持ち越さない
        setFollowLimitAccount(null);
        setAppStateSync(false);
        setScreenLogUser(null);
        setAcquisitionUser(null);
        // 控えから出した後で無効と分かった時は、ここで新しい人を始める（そのままだと利用者がいないまま止まる）
        if (was) setTimeout(() => { if (!cancelled) retrySignIn().catch(() => { /* つながった時にまた */ }); }, 0);
      }
    });

    // 最初の案内・カレンダー・ホームには読み直すボタンが無いので、つながったら自分でやり直す
    const onOnline = () => { if (!activatedId) retrySignIn().catch(() => { /* 次につながった時にまた */ }); };
    window.addEventListener('online', onOnline);

    return () => { cancelled = true; clearTimeout(holdTimer); window.removeEventListener('online', onOnline); subscription.unsubscribe(); };
  }, []);

  // アプリ復帰時に会員状態を読み直す（別端末での加入・解約や期限切れを拾う）。
  // @capacitor/app の 'resume' はネイティブ限定なので、Web/WebView 共通の visibilitychange を使う。
  useEffect(() => {
    if (!user) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshPremium(user.id).catch(() => { /* 維持 */ });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); };
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, waiting }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
