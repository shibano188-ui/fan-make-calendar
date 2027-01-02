import { createContext, useContext, useState, useRef, useCallback, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, AlertCircle } from 'lucide-react';

// 非ブロッキング通知（alert 置き換え。Phase F-2）
// BottomTab(56px) の上から出る。広告は上部固定のため下から出して被りを回避。

type ToastType = 'success' | 'error';
/** トーストに添えるボタン（「戻す」など）。付けたときは少し長く出す */
type ToastAction = { label: string; onClick: () => void };
/** message が空なら、出ている知らせを消す */
type ShowToastFn = (message: string, type?: ToastType, action?: ToastAction) => void;

/** ふだんの高さ（下のタブ・購入のバーの上） */
const REST = 'calc(var(--sab) + 92px)';

const ToastContext = createContext<ShowToastFn>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; type: ToastType; action?: ToastAction } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback<ShowToastFn>((message, type = 'success', action) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!message) { setToast(null); return; }
    setToast({ message, type, action });
    timerRef.current = setTimeout(() => setToast(null), action ? 4500 : 2500);
  }, []);

  // 押したばかりの列（data-toast-avoid。予定の詳細の ♡・通知・共有）に重なる時だけ、その上に出す
  const boxRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.style.bottom = REST;
    if (document.querySelector('[role="dialog"]')) return;
    const box = el.getBoundingClientRect();
    for (const row of document.querySelectorAll('[data-toast-avoid]')) {
      const r = row.getBoundingClientRect();
      const top = r.top - 8 - box.height;
      // 上の見出しに掛かるなら、ふだんの高さのまま
      if (r.height && r.top < box.bottom + 4 && r.bottom > box.top - 4 && top > 110) el.style.bottom = `${window.innerHeight - r.top + 8}px`;
    }
  }, [toast]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && createPortal(
        <div ref={boxRef} data-toast role={toast.type === 'error' ? 'alert' : 'status'} className="fixed inset-x-0 z-[400] px-3 flex justify-center pointer-events-none" style={{ bottom: REST }}>
          <div
            className="material-thick flex items-center gap-2 px-4 py-2.5 rounded-full shadow-card"
            style={{ animation: 'toastIn 0.35s cubic-bezier(0.32,0.72,0,1) both' }}
          >
            {toast.type === 'success'
              ? <Check size={15} className="flex-shrink-0" style={{ color: 'var(--color-success)' }} />
              : <AlertCircle size={15} className="flex-shrink-0" style={{ color: 'var(--color-destructive)' }} />}
            {/* 1行に入らない時は文の切れ目で折る（幅375で最後の1字だけが落ちていた） */}
            <span className="text-[13px] text-label-primary">{toast.message.match(/[^。]+。?/g)?.map((t, i) => <span key={i} className="inline-block">{t}</span>)}</span>
            {toast.action && (
              <button className="pressable pointer-events-auto flex-shrink-0 whitespace-nowrap ml-1 text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}
                onClick={() => { const a = toast.action; if (timerRef.current) clearTimeout(timerRef.current); setToast(null); a?.onClick(); }}>
                {toast.action.label}
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
