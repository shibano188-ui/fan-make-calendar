import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronRight, Crown } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { listSavedEvents } from '../lib/api';
import { BANNER_ADS } from '../lib/ads';
import { useOwned } from '../lib/onetime';
import { ensurePermission, notificationPermission, rescheduleAll } from '../lib/notifications';
import CalendarSubscribe from '../components/CalendarSubscribe';
import Sheet from '../components/ui/Sheet';
import AccountSheet from '../components/AccountSheet';
import WorkFollowSheet from '../components/WorkFollowSheet';
import { accountEmail, accountState } from '../lib/account';
import { useToast } from '../components/ui/Toast';
import { haptic } from '../lib/haptics';

// 購入直後の案内。決済が終わった直後にここへ送る。
// マイページのプレミアムからも `?step=settings` で設定だけ開ける（買った直後に飛ばした人の受け皿）。
//
// なぜ要るか: トライアル解約の55%は初日に起きる。買った直後の人は自分が何を買ったのか
// 説明できないことが多く、それがそのまま解約になる（[[fanhive-paywall-design]]）。
// ここでやるのは2つ。**何が使えるようになったかを全部見せること**と、
// **今すぐ効く設定をその場で終わらせること**。
//
// 設定が済んだ項目は**ボタンを消して結果だけ出す**。押せるのに何も起きないボタンを残すと、
// 壊れていると読まれる（2026-08-11 本人指摘）。

export default function PremiumWelcome() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const toast = useToast();
  const adsGone = useOwned('noAds');

  const [step, setStep] = useState(params.get('step') === 'settings' ? 1 : 0);
  const [perm, setPerm] = useState<'granted' | 'denied' | 'prompt' | 'unsupported' | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  // 作品を足すシート
  const [followOpen, setFollowOpen] = useState(false);
  // カレンダー連携（購読URL）は、行を押したら下から出す（URL と作り直しを最初から見せない・12/19 点検）
  const [calOpen, setCalOpen] = useState(false);
  // 買う前にしていたこと（おまかせ登録・絞り込み）に戻す。ほかはホームへ
  const from = params.get('from');
  const back = from === 'autoAdd' ? { label: '続ける', path: '/auto-add' }
    : from === 'filters' ? { label: '続ける', path: '/explore' }
    : { label: 'はじめる', path: '/' };

  // 引き継ぎのメール登録は**購入の前ではなくここで**案内する。
  // 購入の条件にすると iOS 5.1.1(v) で落ちる（2026-08-17 却下）。
  const linked = accountState(user) === 'email';

  const refreshPerm = useCallback(() => { notificationPermission().then(setPerm).catch(() => {}); }, []);

  useEffect(() => { refreshPerm(); }, [refreshPerm]);

  const askNotify = async () => {
    haptic.select();
    const ok = await ensurePermission();
    refreshPerm();
    if (ok) {
      toast('通知を受け取ります');
      if (user) listSavedEvents(user.id).then(rescheduleAll).catch(() => {});
    }
  };

  // 設定の1行。済んだものは右に結果だけ（押せるのに何も起きないボタンを残さない）
  const row = (label: string, opts: { onClick?: () => void; state?: string; first?: boolean }) => (
    <button onClick={opts.onClick} disabled={!opts.onClick}
      className={`pressable w-full flex items-center gap-2 min-h-[52px] text-left ${opts.first ? '' : 'border-t border-subtle'}`}>
      <span className="text-[15px] flex-1">{label}</span>
      {opts.state && <span className="flex items-center gap-1 text-[13px] text-label-secondary">
        {opts.state === '済み' ? <Check size={15} /> : null}{opts.state}</span>}
      {opts.onClick && <ChevronRight size={16} className="text-label-tertiary" />}
    </button>
  );

  const accent = { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' };
  // 1枚目は、買ってすぐ体で分かる3つだけ（11項目の一覧で「次へ」が画面の外に出ていた・12/19 点検）
  const gains = [
    ...(BANNER_ADS && !adsGone ? ['広告が消えました'] : []),
    'おまかせで、予定が自動で入ります',
    'フォローは無制限です',
  ];

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col px-5"
        style={{ paddingTop: 'calc(var(--sat) + 32px)', paddingBottom: 'max(24px, var(--sab))' }}>

        {step === 0 ? (
          <>
            <div className="flex-1 flex flex-col justify-center">
              <Crown size={32} style={{ color: 'var(--accent-color)' }} />
              {/* 「加入しま/した」と語の途中で折れていたので、句の切れ目で折る */}
              <h1 className="mt-3 text-[28px] font-bold leading-tight"><span className="inline-block">プレミアムに</span><span className="inline-block">なりました</span></h1>
              <ul className="mt-6 space-y-3">
                {gains.map((g) => (
                  <li key={g} className="flex items-center gap-2.5 text-[17px]">
                    <Check size={18} className="flex-shrink-0" />{g}
                  </li>
                ))}
              </ul>
            </div>
            <button onClick={() => { haptic.select(); setStep(1); }}
              className="pressable w-full py-3.5 rounded-full text-[15px] font-bold mt-5" style={accent}>
              次へ
            </button>
          </>
        ) : (
          <>
            <div className="flex-1">
              <h1 className="text-[24px] font-bold mb-4">設定</h1>
              {/* 一番上は、買ってすぐ体で分かるもの（2026-12-17）。無料は5作品までだったのが、ここから上限なく足せる。
                  引き継ぎのメールは**購入画面には入口を置かない**（5.1.1(v)）ので、加入した人にはここが入口 */}
              {row('作品を足す', { first: true, onClick: () => { haptic.select(); setFollowOpen(true); } })}
              {row('おまかせ', { onClick: () => { haptic.select(); navigate('/auto-add'); } })}
              {row('メールアドレスを登録', linked
                ? { state: accountEmail(user) ?? '済み' }
                : { onClick: () => { haptic.select(); setLinkOpen(true); } })}
              {row('通知を許可', perm === 'granted' ? { state: '済み' }
                : perm === 'denied' ? { state: '端末の設定でON' }
                : perm === 'unsupported' ? { state: 'アプリで届きます' }
                : { onClick: askNotify })}
              {user && row('いつものカレンダーに入れる', { onClick: () => { haptic.select(); setCalOpen(true); } })}
            </div>

            <button onClick={() => { haptic.select(); navigate(back.path, { replace: true }); }}
              className="pressable w-full py-3.5 rounded-full text-[15px] font-bold mt-5" style={accent}>
              {back.label}
            </button>
          </>
        )}
      </div>

      {user && (
        <Sheet open={calOpen} onClose={() => setCalOpen(false)} title="いつものカレンダーに入れる">
          <div className="px-5 pb-6"><CalendarSubscribe userId={user.id} /></div>
        </Sheet>
      )}

      <WorkFollowSheet open={followOpen} onClose={() => setFollowOpen(false)} />

      {linkOpen && (
        <AccountSheet
          mode="link"
          onClose={() => setLinkOpen(false)}
          onDone={() => { setLinkOpen(false); toast('登録しました'); }}
        />
      )}

    </div>
  );
}
