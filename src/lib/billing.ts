import { Capacitor } from '@capacitor/core';
import { Purchases, type PurchasesPackage, type SubscriptionOption } from '@revenuecat/purchases-capacitor';
import { setPremiumOptimistic } from './premium';

// アプリ内課金の入口。**決済SDKを知っているのはこのファイルだけ**にする。
//
// 分担:
//  - billing.ts（ここ）= 何をいくらで売るか・購入を始める
//  - premium.ts        = 買った結果どうなっているか（サーバーの user_private が正）
//  購入が確定すると RevenueCat の Webhook 経由でサーバーが 'active' になり、
//  次の refreshPremium() で確定する。クライアントが決済結果から会員状態を作らない。
//  （購入直後だけは体感を優先して setPremiumOptimistic でキャッシュを先に立てる。
//    サーバーに聞き直した時点で必ず上書きされるので、嘘が残ることはない）
//
// 方式: Google Play Billing / Apple IAP。**アプリ内のデジタル課金はストア必須**で、
// WebViewにStripeを出すと審査で落ちる。RevenueCat を挟んでいる。
//
// 初月無料は**ストア側の無料お試し**で実現する。
// Play Console 側で各基本プランに「デベロッパー指定」の特典（無料試用30日）を作り、
// タグに `rc-ignore-offer` を付けてある。このタグが無いと SDK が全員に自動で無料試用を
// 適用してしまうため、**こちらから明示的にその特典を指定して購入を開始する**。
// 以前は「5件投稿で初月無料」だったが、2026-09-29 に条件を外した（柴野。運営のボットが
// 予定を集めるので、投稿を促す理由が薄くなった）。今は**初めて買う人は全員**初月無料。

export type PlanId = 'monthly' | 'yearly';

export type Plan = {
  id: PlanId;
  label: string;
  /** 請求額 */
  price: number;
  /** 月あたりいくらか（年払いの比較用） */
  perMonth: number;
  note?: string;
};

/** 価格は [[2026-06-05-fanhive-monetization]] の決定（月¥500・年¥4,800）。
 *  ストア側の商品と同じ金額にすること（ここだけ変えても実際の請求は変わらない）。 */
export const PLANS: Plan[] = [
  { id: 'monthly', label: '月払い', price: 500, perMonth: 500 },
  { id: 'yearly', label: '年払い', price: 4800, perMonth: 400, note: '2か月分お得' },
];

export function planOf(id: PlanId): Plan {
  return PLANS.find((p) => p.id === id) ?? PLANS[0];
}

/** 初月無料の対象か。**初めて買う人は全員**（投稿数などの条件は無い）。
 *  iOS: 導入価格は Apple が「初めての人」を判定して自動で当てる。対象でない人（解約して戻った人）に
 *    「1か月無料」と見せると、確認画面でいきなり請求になるので、RevenueCat に聞いて対象のときだけ true。
 *    分からないときは false（無料と書かない側に倒す。RevenueCat の勧めどおり）。
 *  Android: 「デベロッパー指定」の特典は Play が対象者を絞らないので、
 *    一度でも買ったことがある人（解約して戻ってきた人）には当てない。iOS と同じ扱いにそろえる。
 *  ブラウザ版は買えない（表示だけ）ので true。 */
export async function trialAvailable(): Promise<boolean> {
  if (!billingSupported()) return true;
  if (isIOS()) {
    try {
      const { current } = await Purchases.getOfferings();
      const ids = (current?.availablePackages ?? []).map((p) => p.product.identifier);
      if (!ids.length) return false;
      const r = await Purchases.checkTrialOrIntroductoryPriceEligibility({ productIdentifiers: ids });
      // 2 = INTRO_ELIGIBILITY_STATUS_ELIGIBLE
      return ids.some((id) => r[id]?.status === 2);
    } catch {
      return false;
    }
  }
  try {
    const { customerInfo } = await Purchases.getCustomerInfo();
    return customerInfo.allPurchasedProductIdentifiers.length === 0;
  } catch {
    return true;   // 分からないときは無料お試し付きで出す（買えないより良い。Play 側で弾かれたら通常の購入になる）
  }
}

/** 画面を開いた直後の仮の値。iOS は聞くまで分からないので「無料」と書かずに始める */
export function trialAssumed(): boolean {
  return !(billingSupported() && isIOS());
}

/** 定期購入の管理（解約・支払い方法）の画面。RevenueCat が知っていればその URL、無ければストアの一覧 */
export async function manageSubscriptionURL(): Promise<string> {
  const fallback = isIOS()
    ? 'https://apps.apple.com/account/subscriptions'
    : 'https://play.google.com/store/account/subscriptions?package=jp.llp.fanhive';
  if (!billingSupported()) return fallback;
  try {
    const { customerInfo } = await Purchases.getCustomerInfo();
    return customerInfo.managementURL || fallback;
  } catch {
    return fallback;
  }
}

/** ストア決済が使えるか。ブラウザ版では買えないのでアプリ版へ案内する。 */
export function billingSupported(): boolean {
  return Capacitor.isNativePlatform() && !!API_KEY;
}

/** アプリ版なのに鍵が無くて買えない状態か。
 *  ブラウザ版と同じ「アプリ版からどうぞ」を出すと、**アプリで見ている人に
 *  アプリを勧める**ことになり、原因の切り分けもできなくなる（実際に混乱した）。 */
export function billingNotConfigured(): boolean {
  return Capacitor.isNativePlatform() && !API_KEY;
}

export type PurchaseResult = 'done' | 'canceled' | 'unavailable' | 'failed';

// ── SDKの初期化 ────────────────────────────────────────────────
// 公開鍵。アプリに埋め込む前提のキーなので秘匿しない（サーバー側の鍵とは別物）。
// **RevenueCat の公開鍵はストアごとに別物**（Play は goog_… / App Store は appl_…）。
// 片方の鍵で他方を初期化しても購入できない。
//
// ⚠️ VITE_ の変数はビルド時に埋め込まれる。Android は Vercel でビルドした本番サイトを
// WebViewで開くので Vercel の環境変数が効くが、**iOSは dist を同梱＝手元でビルドする**ので
// `.env.local` に無いと空になる。空だと billingSupported() が false になり、
// 課金画面が黙って「アプリ版でどうぞ」状態に落ちる（原因が分かりにくい）。
const isIOS = (): boolean => Capacitor.getPlatform() === 'ios';
const API_KEY = (isIOS()
  ? (import.meta.env.VITE_REVENUECAT_IOS_KEY as string | undefined)
  : (import.meta.env.VITE_REVENUECAT_ANDROID_KEY as string | undefined)) ?? '';

/** Play Console の基本プランID。PLANS の id と同じ文字列にしてある。**Android専用の概念**。 */
const BASE_PLAN_ID: Record<PlanId, string> = { monthly: 'monthly', yearly: 'yearly' };
/** 無料お試しの特典に付けたタグ。SDKの自動適用を止める意味も兼ねている。**Android専用**。 */
const TRIAL_TAG = 'rc-ignore-offer';

let configuredFor: string | null = null;

/** 起動時とログイン時に呼ぶ。**appUserID は Supabase の user_id にする**。
 *  Webhook から `user_private.user_id` に直接引き当てるため、ここがズレると紐付けが壊れる。 */
export async function configureBilling(userId: string | null): Promise<void> {
  if (Capacitor.isNativePlatform() && !API_KEY) {
    // 黙って課金なしに落ちると原因が分からないので、ここだけは声を上げる。
    // iOSは手元ビルドなので .env.local に VITE_REVENUECAT_IOS_KEY が要る。
    console.error(
      `[billing] RevenueCatの公開鍵が空。${isIOS() ? 'VITE_REVENUECAT_IOS_KEY' : 'VITE_REVENUECAT_ANDROID_KEY'} をビルド時の環境変数に入れること`,
    );
  }
  if (!Capacitor.isNativePlatform() || !API_KEY || !userId) return;
  if (configuredFor === userId) return;
  try {
    if (configuredFor === null) await Purchases.configure({ apiKey: API_KEY, appUserID: userId });
    else await Purchases.logIn({ appUserID: userId });   // 匿名→メール連携でuidが変わったとき
    configuredFor = userId;
  } catch { /* 失敗しても購入時にもう一度試す */ }
}

// ── 購入 ──────────────────────────────────────────────────────

/** 選んだプランに対応する購入対象を探す。
 *  `trial` が true なら無料お試し付きの特典、false なら基本プランそのものを返す。 */
function pickOption(pkg: PurchasesPackage, trial: boolean): SubscriptionOption | null {
  const options = pkg.product.subscriptionOptions ?? [];
  if (!options.length) return null;
  if (trial) {
    // 無料の期間を持つ特典。タグでも二重に絞る（別の特典を将来足したときの誤爆防止）
    return options.find((o) => !o.isBasePlan && o.freePhase != null && o.tags.includes(TRIAL_TAG))
      ?? options.find((o) => !o.isBasePlan && o.freePhase != null)
      ?? null;
  }
  return options.find((o) => o.isBasePlan) ?? null;
}

// 直近の失敗の中身。原因が分からないと実機で追えないので、画面に短く出すために持っておく
let lastError = '';
export function lastPurchaseError(): string {
  return lastError;
}

function describe(e: unknown): string {
  const err = e as { code?: string | number; message?: string; underlyingErrorMessage?: string } | null;
  return [err?.code, err?.message, err?.underlyingErrorMessage].filter(Boolean).join(' / ').slice(0, 160);
}

function isCanceled(e: unknown): boolean {
  const err = e as { userCancelled?: boolean; code?: string | number; message?: string } | null;
  if (err?.userCancelled === true) return true;
  return typeof err?.message === 'string' && /cancel/i.test(err.message);
}

/** 購入を始める。`trial` は無料お試し付きの特典を使うかどうか。 */
export async function startPurchase(plan: PlanId, opts?: { trial?: boolean }): Promise<PurchaseResult> {
  lastError = '';
  if (!billingSupported()) {
    lastError = Capacitor.isNativePlatform() ? 'no api key' : 'web';
    return 'unavailable';
  }
  try {
    const { current } = await Purchases.getOfferings();
    if (!current) { lastError = 'no current offering'; return 'unavailable'; }

    // 引き当て方がストアで違う。
    // Android(Play): 1商品の中に「基本プラン」が複数ぶら下がる構造なので subscriptionOptions で探す。
    // iOS(App Store): 基本プランという概念が無く**月/年が別々の商品**。subscriptionOptions は
    //   空なので同じ探し方をすると必ず見つからない。パッケージの種類(MONTHLY/ANNUAL)で引く。
    const pkg = isIOS()
      ? current.availablePackages.find((p) => p.packageType === (plan === 'yearly' ? 'ANNUAL' : 'MONTHLY'))
      : current.availablePackages.find(
        (p) => p.product.subscriptionOptions?.some((o) => o.id.startsWith(BASE_PLAN_ID[plan])),
      );
    if (!pkg) {
      lastError = `no package for ${plan} (${current.availablePackages.length} pkgs)`;
      return 'unavailable';
    }

    // 無料お試しの当て方もストアで違う。
    // Android: 「デベロッパー指定」の特典を**こちらから明示的に指定して**購入を始める。
    // iOS: 導入価格(Introductory Offer)は**Appleが対象者を判定して自動で当てる**。
    //   アプリ側から特典を選ぶ口が無いので、そのまま purchasePackage を呼ぶ。
    //   ＝ iOS では trial の指定は購入処理に影響しない（画面の表示だけの話になる）。
    const option = isIOS() ? null : pickOption(pkg, opts?.trial === true);
    const result = option
      ? await Purchases.purchaseSubscriptionOption({ subscriptionOption: option })
      : await Purchases.purchasePackage({ aPackage: pkg });

    if (result?.customerInfo) setPremiumOptimistic();
    return 'done';
  } catch (e) {
    if (isCanceled(e)) return 'canceled';
    lastError = describe(e);
    return 'failed';
  }
}

/** 購入済みの復元（機種変更・入れ直しのとき）。 */
export async function restorePurchase(): Promise<PurchaseResult> {
  if (!billingSupported()) return 'unavailable';
  try {
    const { customerInfo } = await Purchases.restorePurchases();
    const active = Object.keys(customerInfo?.entitlements?.active ?? {}).length > 0;
    if (!active) return 'failed';   // 復元できる購入が無い
    setPremiumOptimistic();
    return 'done';
  } catch {
    return 'failed';
  }
}

export function yen(n: number): string {
  return `¥${n.toLocaleString('ja-JP')}`;
}
