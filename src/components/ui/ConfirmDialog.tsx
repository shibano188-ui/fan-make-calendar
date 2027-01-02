import { createContext, useContext, useState, useRef, useCallback, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackToClose } from '../../lib/backStack';
import { prefersReducedMotion } from '../../lib/fluid';

// iOS 風の確認ダイアログ（window.confirm 置き換え。Phase F-1）

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** true なら確認ボタンを赤（破壊的アクション） */
  destructive?: boolean;
  /** true ならキャンセルボタンなし（通知のみの alert 用途） */
  hideCancel?: boolean;
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn>(() => Promise.resolve(false));

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  // 閉じる動きの間。返事はもう返してあり、下の画面も押せる
  const [closing, setClosing] = useState(false);
  // 何枚目か。閉じる動きの間に次が出た時、前の片づけで次を消さない
  const noRef = useRef(0);
  const scrimRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const resolverRef = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>(o => {
    noRef.current += 1;
    setClosing(false);
    setOpts(o);
    return new Promise<boolean>(resolve => { resolverRef.current = resolve; });
  }, []);

  const close = (v: boolean) => {
    if (!resolverRef.current) return;
    // 動きを待たずに返す（この後に開く共有などは、押した直後でないと端末が開かない）
    resolverRef.current(v);
    resolverRef.current = null;
    if (prefersReducedMotion()) { setOpts(null); return; }
    setClosing(true);
    // 幕と窓は別々に薄くする（外側にまとめてかけると、Chrome では磨りガラスが抜けて後ろの字が透ける）
    for (const el of [scrimRef.current, boxRef.current]) el?.animate({ opacity: 0 }, { duration: 160, easing: 'ease', fill: 'forwards' });
    const no = noRef.current;
    setTimeout(() => { if (noRef.current === no) setOpts(null); }, 160);
  };
  // Android の戻るで閉じる（前は、ホーム・探す・カレンダー・マイページの上で開いているとアプリごと終わっていた）
  // 「OK」だけのダイアログ（hideCancel）は、戻るで OK と同じ扱いにする
  useBackToClose(!!opts && !closing, () => close(!!opts?.hideCancel));

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {opts && createPortal(
        <div
          key={noRef.current}
          role="dialog" aria-modal="true" aria-label={opts.title}
          className="fixed inset-0 z-[500] flex items-center justify-center px-8"
          style={{ pointerEvents: closing ? 'none' : undefined }}
          onClick={() => { if (!opts.hideCancel) close(false); }}
        >
          {/* 暗い幕は別の層で薄く出す。幕ごと opacity で出すと、Chrome（Android の WebView）では中の磨りガラスが
              幕より下をぼかせず、後ろの予定の字がそのまま透けて読みにくかった */}
          <div ref={scrimRef} aria-hidden className="absolute inset-0" style={{ backgroundColor: 'rgba(0,0,0,0.4)', animation: 'fadeIn 0.2s ease both' }} />
          <div
            ref={boxRef}
            className="material-thick relative w-[270px] rounded-[16px] overflow-hidden"
            style={{ animation: 'confirmIn 0.24s cubic-bezier(0.34,1.2,0.64,1) both' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 pt-5 pb-4 text-center">
              <p className="text-[17px] font-bold text-label-primary leading-snug">{opts.title}</p>
              {opts.message && (
                <p className="text-[13px] text-label-secondary mt-1.5 leading-relaxed whitespace-pre-line">{opts.message}</p>
              )}
            </div>
            <div className="flex border-t" style={{ borderColor: 'var(--separator)' }}>
              {!opts.hideCancel && (
                <>
                  <button
                    onClick={() => close(false)}
                    className="flex-1 py-3 text-[15px] pressable"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    {opts.cancelLabel ?? 'キャンセル'}
                  </button>
                  <div className="w-px self-stretch" style={{ backgroundColor: 'var(--separator)' }} />
                </>
              )}
              <button
                onClick={() => close(true)}
                className="flex-1 py-3 text-[15px] font-bold pressable"
                style={{ color: opts.destructive ? 'var(--color-destructive)' : 'var(--accent-text)' }}
              >
                {opts.confirmLabel ?? 'OK'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  return useContext(ConfirmContext);
}
