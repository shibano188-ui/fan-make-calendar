import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePremium, isPremiumCached, freeFollowLimit, PREMIUM_FEATURES } from '../lib/premium';
import { AUTO_ADD_FREE_RULES, peekAutoAddRules, saveAutoAddDraft } from '../lib/autoAdd';
import { logMoment } from '../lib/screenLog';
import { usePaywallFact } from '../lib/paywallFact';
import { PLANS, planOf, trialAvailable, trialAssumed, manageSubscriptionURL, billingSupported, billingNotConfigured, startPurchase, restorePurchase, lastPurchaseError, yen, type PlanId } from '../lib/billing';
import { useToast } from '../components/ui/Toast';
import { haptic } from '../lib/haptics';
import { PAYWALL_SEEN_KEY } from '../lib/constants';
import { BANNER_ADS } from '../lib/ads';
import { AUTO_ADD_MAX_RULES } from '../lib/autoAddMatch';
import { LAB } from '../lib/lab';
import { buyOnce, useOffer, useOwned } from '../lib/onetime';
import { PremiumSlides } from '../components/premium/PremiumSlides';
import Sheet from '../components/ui/Sheet';
import SiteLink from '../components/SiteLink';
import { openExternal } from '../lib/openExternal';

// プレミアムの案内＝購入画面。設計は [[fanhive-paywall-design]]。
//
// 作り直しの理由（最初の版は機能を7つ並べて価格を出すだけだった）:
//  - 課金画面の改修事例が揃って「長い画面→短い画面、プラン選択の別画面を消す」方向だった
//  - プラン選択のシートを挟むと購入まで5タップ。1枚に畳んで2タップにする
//  - 機能名の羅列ではなく「無料だとどうなるか」との差で見せる。差が3つを超えると読まれない
//
// 審査要件（これを外すと iOS 3.1.2 で落ちる）:
//  - 金額と請求期間を購入ボタンの**すぐ隣**に、目立つ形で置く
//  - 利用規約とプライバシーポリシーへの機能するリンクを同じ画面に置く。別画面送りは不可
//  - そのリンクはボタンではなくリンクの見た目にする
//  - **購入に会員登録を要求しない**（5.1.1(v)）。この画面には登録の入口を置かない。
//    引き継ぎのメール登録は購入後の `/premium/welcome` とマイページに置く
//
// 塗り面はほとんど使わない。区切りは罫線と余白で作り、色はCTAと見出しのアクセントだけに使う。

export default function Premium() {
  const navigate = useNavigate();
  // どの機能から来たか。その機能の絵から見せる（PremiumSlides）
  const from = useSearchParams()[0].get('from');
  const { user } = useAuth();
  const toast = useToast();
  const premium = usePremium();
  const [wasPremium] = useState(premium);
  const late = (useLocation().state as { late?: unknown } | null)?.late;
  const fact = usePaywallFact(from, user?.id, useSearchParams()[0].get('event'), typeof late === 'number' && late > 0 ? late : undefined);

  // 初月無料は**初めて買う人全員**（2026-09-29 柴野。前は Android だけ「5件投稿で初月無料」だった）。
  //  App Store: 導入価格は Apple が「初めての人」を判定して自動で当てる。
  //  Play: 「デベロッパー指定」の特典をアプリから明示的に当てる。買ったことがある人には当てない（trialAvailable）。

  const [plan, setPlan] = useState<PlanId>('monthly');  // 既定は月払い（2026-08-10 本人確定）
  const [busy, setBusy] = useState(false);
  // 初月無料が付くか。確かめ終えるまでは付く前提で出す（ほとんどの人は初めて買う）
  const [trial, setTrial] = useState(trialAssumed);

  // 開いたら一番上から。前の画面（マイページの下の方など）のスクロール位置を引き継ぐと、左上の × が隠れる
  useEffect(() => { window.scrollTo(0, 0); }, []);
  // 一度見たら、ホームから自動では出さない（Home.tsx）
  useEffect(() => { try { localStorage.setItem(PAYWALL_SEEN_KEY, '1'); } catch { /* ignore */ } }, []);
  // 2つ目の条件を作っていて、買わずに閉じた人は、作りかけではなくおまかせの一覧に戻す（2027-01-02。作りかけに戻ると、もう1回戻らないと帰れない）。
  // × でも端末の戻るでも効くよう、離れる時に消す。pathname を見るのは、開発の StrictMode が出したまま1回走らせるため
  useEffect(() => () => {
    if (from !== 'autoAdd' || window.location.pathname === '/premium' || isPremiumCached()) return;
    if (user && (peekAutoAddRules(user.id)?.length ?? 0) >= AUTO_ADD_FREE_RULES) saveAutoAddDraft(null);
  }, [from, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // どの入口から開かれたかを残す（機能の名前だけ。lib/screenLog.ts）
  useEffect(() => { logMoment(`/premium/from/${(from ?? 'none').replace(/[^A-Za-z]/g, '').slice(0, 30) || 'none'}`); }, [from]);

  useEffect(() => {
    let alive = true;
    trialAvailable().then((v) => { if (alive) setTrial(v); });
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 初月無料は**付ける/外すの選択にしない**（iOS・Android とも）。
  //  iOS: Appleが「無料お試しを足したり外したりするトグルは、自動更新の定期購読に入ることを
  //       分かりにくくする」として 3.1.2(c) で却下（2026-08-21 ビルド6）。
  //  Android: 2026-09-21 本人判断。自分で気づいて ON にしないと無料にならない作りは詐欺的。
  //       対象の人には黙って初月無料を当てる。
  const selected = planOf(plan);

  // 2026-11-26 柴野: 文字が多すぎて読む気が失せる（オンボーディングの最後に急に出る）。説明は絵のスライドに一言ずつ、
  // 文字は購入ボタンと、審査で要る金額・期間の1行だけにする。無料との細かい差は「無料と比べる」のシートへ
  const [compare, setCompare] = useState(false);
  const limit = freeFollowLimit();

  // 広告だけ消す（買い切り）。広告を消したくて来た人にだけ、字の1行で見せる
  const adPrice = useOffer('noAds'), adsGone = useOwned('noAds');
  // この画面で買う・復元を押したか。押した後に会員になった時は、下の「元の画面へ戻す」をしない
  // （busy では見ない。買った直後に先に外れ、「なりました」へ移る途中で閉じてしまう）
  const acted = useRef(false);
  const onBuyNoAds = async () => {
    haptic.select();
    acted.current = true;
    setBusy(true);
    try {
      const r = await buyOnce('noAds');
      // 言葉は出さない。戻ったホームで、下の声かけに重なって読めなくなる（広告が無い事で分かる）
      if (r === 'done') close();
      else if (r === 'failed') toast('購入できませんでした。時間をおいてお試しください', 'error');
    } finally { setBusy(false); }
  };

  const onBuy = async () => {
    haptic.select();
    acted.current = true;
    if (!billingSupported()) {
      toast(billingNotConfigured()
        ? 'お支払いの準備が整っていません。少し待って再度お試しください'
        : '購入はアプリ版からお願いします');
      return;
    }
    setBusy(true);
    try {
      const r = await startPurchase(plan, { trial });
      // 買って終わりにしない。何が使えるようになったかと、今すぐ効く設定をこの流れで済ませる
      if (r === 'done') { navigate(`/premium/welcome${from ? `?from=${encodeURIComponent(from)}` : ''}`, { replace: true }); }
      else if (r === 'canceled') { /* 本人が閉じただけ。何も言わない */ }
      // 失敗の理由は普段は出さない（技術的な文字列を利用者に見せない）。
      // 実機で原因を追うときだけ localStorage.fan_billing_debug='1' で出す
      else {
        let detail = '';
        try { if (localStorage.getItem('fan_billing_debug') === '1') detail = `（${lastPurchaseError()}）`; } catch { /* ignore */ }
        toast(r === 'unavailable'
          ? `お支払いの準備をしています。もう少しお待ちください${detail}`
          : `購入できませんでした。時間をおいてお試しください${detail}`, 'error');
      }
    } finally { setBusy(false); }
  };

  // 閉じる/戻る。**戻り先が無いことがある**ので必ずホームへ逃がす。
  //   例: Xから共有 → /post（replace）→ 投稿 → /premium（replace）
  //   共有でアプリが起動したときは履歴が1件しかなく、両方replaceなので
  //   navigate(-1) の行き先が無くなり、この画面から出られなくなる。
  //   React Router は履歴の位置を history.state.idx に持っているので、先頭なら / へ。
  const close = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };

  // もう会員の人が、確かめが終わる前に絞り込みなどを押してここへ来た時は、会員と分かったら元の画面へ戻す（解約の行を見せない）
  useEffect(() => {
    if (!premium || wasPremium || acted.current || !from) return;
    if (from === 'follow' || Object.keys(PREMIUM_FEATURES).includes(from)) close();
  }, [premium]); // eslint-disable-line react-hooks/exhaustive-deps

  const onRestore = async () => {
    haptic.select();
    acted.current = true;
    const r = await restorePurchase();
    if (r === 'done') { toast('購入を復元しました'); close(); }
    else if (r === 'unavailable') toast('お支払いの準備をしています。もう少しお待ちください', 'error');
    else toast('復元できる購入が見つかりませんでした', 'error');
  };

  // 金額と期間の文。購入ボタンのすぐ下に出す（審査要件）
  const per = selected.id === 'yearly' ? '年' : '月';
  const billingLine = trial
    ? `1か月無料のあと${per}${yen(selected.price)}。${per}ごとに自動更新・いつでも解約できます。`
    : `${per}${yen(selected.price)}。${per}ごとに自動更新・いつでも解約できます。`;

  const table: [string, string, string][] = [
    // 無料でも、ベルを押した予定の受付開始は前もって・当日の朝に届く。再入荷は朝のまとめに件数が入る（12/19 に今の動きに合わせた）
    // おまかせ（2026-12-16）。無料は、合う予定が候補に並ぶので自分で ♡
    ['おまかせの条件', '1つ', `${AUTO_ADD_MAX_RULES}個まで`],
    ['条件に合う予定', '自分で ♡', '自動で入る'],
    ['フォローできる作品', `${limit}作品まで`, '無制限'],
    ...(BANNER_ADS && !adsGone ? [['広告', '表示', '非表示'] as [string, string, string]] : []),
    ['受付開始の通知', '前もって・当日', '始まった瞬間'],
    ['新着', '毎朝9時', 'すぐ・選べる'],
    ['値下げ・再入荷の通知', '再入荷を朝に', 'すぐ'],
    // 2026-12-05 柴野: 自分の好みに合わせる機能は課金者向けに（今いる人も）
    ['絞り込み', 'なし', 'あり'],
    ['行く日を選ぶ', 'なし', 'あり'],
    ['並び替え・背景画像・文字色', 'なし', 'あり'],
    ['予定の色とアイコン', 'なし', 'あり'],
    // 無料は「手動」ではなく「できない」。1件ずつ追加する導線は
    // ItemDetail の EXTERNAL_CALENDAR_ENABLED=false で今は出していない
    ['カレンダー連携', 'なし', '自動で同期'],
  ];

  // 前に会員だった人が入れ直すと、最初の案内の最後にここへ来る。解約の行は見せず、カレンダーから始める
  if (wasPremium && from === 'tour') return <Navigate to="/saved" replace />;

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col min-h-screen">
        <div className="flex items-center justify-between px-2 py-2" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
          <button onClick={() => { haptic.select(); close(); }} aria-label="閉じる" className="pressable tap-44 p-2">
            <X size={22} />
          </button>
          <span className="text-[15px] font-bold pr-4">プレミアム</span>
        </div>

        {/* busy: 購入の途中は会員の印が先に付くので、買った直後の画面へ移るまで会員の形を出さない */}
        {premium && !busy ? (
          <div className="px-5 pt-4 pb-6">
            <p className="text-[17px] font-bold mb-2">プレミアムを利用中です</p>
            {([
              ['解約・支払い方法の変更', () => { void manageSubscriptionURL().then(openExternal); }],
              ['無料と比べる', () => setCompare(true)],
            ] as [string, () => void][]).map(([label, onClick], i) => (
              <button key={label} onClick={() => { haptic.select(); onClick(); }}
                className={`pressable w-full flex items-center gap-2 min-h-[52px] text-left ${i ? 'border-t border-subtle' : ''}`}>
                <span className="text-[15px] flex-1">{label}</span>
                <ChevronRight size={16} className="text-label-tertiary" />
              </button>
            ))}
          </div>
        ) : (
          <>
            {/* 説明は絵のスライドだけ。1枚に一言 */}
            <div className="flex-1 flex flex-col justify-center pb-2">
              <PremiumSlides from={from} />
              {/* その人の数字を1行（lib/paywallFact.ts）。無いときは場所だけ空けておく（絵が上下に動かないように） */}
              <p className="mt-3 min-h-[20px] px-6 text-center text-[13px] font-bold leading-snug text-label-secondary">{fact ?? ''}</p>
            </div>

            {/* 購入。プラン・金額・期間・規約はボタンのすぐそばに置く（別画面に逃がすと審査で落ちる） */}
            <div className="px-5 pt-2" style={{ paddingBottom: 'max(16px, var(--sab))' }}>
              {/* 価格は隠さず、どの端末でも月/年を最初から両方出す（iOS は 3.1.2(c)。2027-01-01 から Android も） */}
              <div className="flex gap-2">
                {PLANS.map((p) => {
                  const on = p.id === plan;
                  return (
                    <button key={p.id} onClick={() => { haptic.select(); setPlan(p.id); }} aria-pressed={on}
                      className="pressable flex-1 rounded-[12px] px-3 py-2.5 text-left"
                      style={{ border: `1.5px solid ${on ? 'var(--accent-color)' : 'var(--separator)'}` }}>
                      <span className="flex items-center gap-1.5 text-[13px] text-label-secondary">
                        {p.label}{p.note && <span className="font-bold" style={{ color: 'var(--accent-text)' }}>{p.note}</span>}
                      </span>
                      <span className="block text-[17px] font-bold mt-0.5">
                        {yen(p.price)}<span className="text-[11px] font-normal text-label-secondary">{p.id === 'yearly' ? '/年' : '/月'}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <button onClick={onBuy} disabled={busy}
                className="pressable w-full py-3.5 mt-2 rounded-full text-[17px] font-bold disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                {trial ? '1か月無料で始める' : 'プレミアムを始める'}
              </button>
              <p className="text-[13px] text-label-secondary mt-2 text-center leading-relaxed">
                {billingLine}
                {!billingSupported() && (billingNotConfigured()
                  ? ' ただいまお支払いの準備中です。'
                  : ' 購入はアプリ版からお願いします。')}
              </p>
              {LAB && from === 'noAds' && adPrice !== null && !adsGone && (
                <button onClick={onBuyNoAds} disabled={busy} className="pressable tap-44 z-10 block mx-auto py-1 text-[13px] underline disabled:opacity-50">
                  広告だけ消す {yen(adPrice)}（買い切り）
                </button>
              )}
              <div className="flex items-center justify-center gap-3 mt-1.5 text-[11px]">
                <button onClick={() => { haptic.select(); setCompare(true); }} className="pressable tap-44 underline text-label-secondary">無料と比べる</button>
                <SiteLink path="/terms.html" className="tap-44">利用規約</SiteLink>
                <SiteLink path="/privacy.html" className="tap-44">プライバシー</SiteLink>
                <button onClick={onRestore} className="pressable tap-44 underline">購入を復元</button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* 無料との細かい差。読みたい人だけ開く */}
      <Sheet open={compare} onClose={() => setCompare(false)} title="無料と比べる">
        <div className="px-4 pb-6">
          <div className="flex text-[11px] text-label-secondary pb-1.5 border-b border-subtle">
            <span className="flex-1" />
            <span className="w-[80px] text-center">無料</span>
            <span className="w-[82px] text-center font-bold" style={{ color: 'var(--accent-text)' }}>プレミアム</span>
          </div>
          {table.map(([label, free, paid]) => (
            <div key={label} className="flex items-center py-2.5 border-b border-subtle">
              <span className="flex-1 text-[13px]">{label}</span>
              {/* 狭い列で「何個でも・自/動」と語の途中で折れていたので、折れるなら「・」の後で（無料の列も同じ） */}
              <span className="w-[80px] text-center text-[13px] text-label-secondary">
                {free.split('・').map((w, i, a) => <span key={i} className="inline-block">{w}{i < a.length - 1 ? '・' : ''}</span>)}
              </span>
              <span className="w-[82px] text-center text-[13px] font-bold">
                {paid.split('・').map((w, i, a) => <span key={i} className="inline-block">{w}{i < a.length - 1 ? '・' : ''}</span>)}
              </span>
            </div>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
