import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Crown } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { listSavedEvents } from '../lib/api';
import { PREMIUM_FEATURES, PREMIUM_FEATURE_ORDER, PREMIUM_FEATURE_NOTES } from '../lib/premium';
import { ensurePermission, notificationPermission, rescheduleAll } from '../lib/notifications';
import CalendarSubscribe from '../components/CalendarSubscribe';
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

  const [step, setStep] = useState(params.get('step') === 'settings' ? 1 : 0);
  const [perm, setPerm] = useState<'granted' | 'denied' | 'prompt' | 'unsupported' | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  // 作品を足すシート
  const [followOpen, setFollowOpen] = useState(false);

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

  const done = (label: string) => (
    <div className="flex items-center gap-1.5 mt-2.5">
      <Check size={15} style={{ color: 'var(--color-success)' }} />
      <span className="text-[13px]">{label}</span>
    </div>
  );

  const actionBtn = 'pressable mt-2.5 text-[13px] font-bold px-4 py-2 rounded-full';
  const accent = { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' };

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col px-5"
        style={{ paddingTop: 'calc(var(--sat) + 32px)', paddingBottom: 'max(24px, var(--sab))' }}>

        {step === 0 ? (
          <>
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <Crown size={22} style={{ color: 'var(--accent-color)' }} />
                {/* 「加入しま/した」と語の途中で折れていたので、句の切れ目で折る */}
                <h1 className="text-[24px] font-bold"><span className="inline-block">プレミアムプランに</span><span className="inline-block">加入しました</span></h1>
              </div>
              <p className="text-[13px] text-label-secondary mb-5"></p>
              <div className="rounded-[12px] overflow-hidden" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                {PREMIUM_FEATURE_ORDER.map((f, i) => (
                  <div key={f} className={`px-3 py-2.5 ${i > 0 ? 'border-t border-subtle' : ''}`}>
                    <div className="flex items-center gap-2">
                      <Check size={16} style={{ color: 'var(--accent-color)' }} className="flex-shrink-0" />
                      <span className="text-[15px] font-normal">{PREMIUM_FEATURES[f]}</span>
                    </div>
                    {PREMIUM_FEATURE_NOTES[f] && <p className="text-[11px] text-label-secondary mt-1 ml-6">{PREMIUM_FEATURE_NOTES[f]}</p>}
                  </div>
                ))}
              </div>
            </div>
            <button onClick={() => { haptic.select(); setStep(1); }}
              className="pressable w-full py-3.5 rounded-full text-[15px] font-bold mt-5" style={accent}>
              次へ
            </button>
          </>
        ) : (
          <>
            <div className="flex-1">
              <h1 className="text-[24px] font-bold mb-1">設定</h1>
              <p className="text-[13px] text-label-secondary mb-5">
                あとからマイページのプレミアムでも設定できます。
              </p>

              {/* 一番上は、買ってすぐ体で分かるもの（2026-12-17）。無料は2作品までだったのが、ここからいくつでも足せる */}
              <div className="rounded-[12px] p-3.5 mb-3" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <p className="text-[15px] font-bold">フォロー無制限</p>
                <button onClick={() => { haptic.select(); setFollowOpen(true); }}
                  className={actionBtn} style={accent}>作品を足す</button>
              </div>

              {/* 引き継ぎ（任意）。**購入画面には登録の入口を置かない**（5.1.1(v)）ので、
                  加入した人にはここが入口になる。3つのうち「今やらないと後で困る」のは
                  これだけなので一番上に置く。
                  登録しなくても「購入を復元」で購読は戻せるが、投稿やフォローは戻らない */}
              <div className="rounded-[12px] p-3.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <p className="text-[15px] font-bold">メールアドレスを登録する（任意）</p>
                {linked ? done(accountEmail(user) ?? '登録済み') : (
                  <>
                    <p className="text-[13px] text-label-secondary mt-2.5">
                      機種変更やアプリを入れ直したあとも、そのまま使えます。
                    </p>
                    <button onClick={() => { haptic.select(); setLinkOpen(true); }}
                      className={actionBtn} style={accent}>登録する</button>
                  </>
                )}
              </div>

              {/* 通知 */}
              <div className="rounded-[12px] p-3.5 mt-3" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <p className="text-[15px] font-bold">通知を許可する</p>
                {perm === 'granted' ? done('許可済み')
                  : perm === 'denied' ? (
                    <p className="text-[13px] text-label-secondary mt-2.5">
                      端末の「設定」→ FanHive → 通知 でONにできます
                    </p>
                  ) : perm === 'unsupported' ? (
                    <p className="text-[13px] text-label-secondary mt-2.5">
                      通知はアプリで届きます
                    </p>
                  ) : (
                    <button onClick={askNotify} className={actionBtn} style={accent}>許可する</button>
                  )}
              </div>

              {/* カレンダー連携。購読URLで Apple / Google / Outlook に入れる */}
              <div className="rounded-[12px] p-3.5 mt-3" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <p className="text-[15px] font-bold mb-2.5">カレンダーに連携する</p>
                {user ? <CalendarSubscribe userId={user.id} /> : null}
              </div>

            </div>

            <button onClick={() => { haptic.select(); navigate('/', { replace: true }); }}
              className="pressable w-full py-3.5 rounded-full text-[15px] font-bold mt-5" style={accent}>
              はじめる
            </button>
          </>
        )}
      </div>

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
