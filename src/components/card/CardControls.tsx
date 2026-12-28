import { useRef, useState } from 'react';
import { swatches, STYLE_NAME } from '../../lib/card/palettes';
import { removePhoto, savePhoto } from '../../lib/card';
import type { CardStyle } from '../../lib/card/types';
import { hasNativePhotoPicker, pickPhoto } from '../../lib/pickPhoto';
import { useToast } from '../ui/Toast';
import { haptic } from '../../lib/haptics';

// 推しカードと日めくりで同じ、絵の下の操作（刷り方・色・写真）

export function StylePicker({ style, ink, onChange }: { style: CardStyle; ink: string; onChange: (style: CardStyle, ink: string) => void }) {
  const list = swatches(style), now = list.some((s) => s.id === ink) ? ink : list[0].id;
  return (
    <>
      <div role="radiogroup" aria-label="刷り方" className="flex justify-center gap-7">
        {(Object.keys(STYLE_NAME) as CardStyle[]).map((s) => (
          <button key={s} role="radio" aria-checked={s === style} onClick={() => { haptic.select(); onChange(s, ink); }}
            className="pressable tap-44 relative py-2 text-[15px] font-bold" style={{ color: s === style ? 'var(--label-primary)' : 'var(--label-tertiary)' }}>
            {STYLE_NAME[s]}
            {s === style && <span aria-hidden className="absolute inset-x-0 bottom-0.5 h-[2px] rounded-full" style={{ backgroundColor: 'var(--label-primary)' }} />}
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="色" className="mt-2 flex justify-between max-w-[340px] mx-auto">
        {list.map((s) => (
          <button key={s.id} role="radio" aria-checked={s.id === now} aria-label={s.name} onClick={() => { haptic.select(); onChange(style, s.id); }}
            className="pressable flex h-11 w-[38px] items-center justify-center">
            <span className="block h-[28px] w-[28px] rounded-full" style={{
              // 左上が主役の字の色、右下が紙の色
              background: `linear-gradient(135deg, ${s.main} 50%, ${s.paper} 50%)`,
              boxShadow: s.id === now ? '0 0 0 2px var(--bg-primary), 0 0 0 4px var(--label-primary)' : 'inset 0 0 0 1px rgba(0,0,0,.14)',
            }} />
          </button>
        ))}
      </div>
    </>
  );
}

const AT = [['上', 0], ['中', .5], ['下', 1]] as const;
export function PhotoField({ photo, at, keepOld, onChange }: {
  photo: string | null; at: number; onChange: (photo: string | null, at: number) => void;
  /** 保存してある絵が使っている写真。差し替えても、保存するまで消さない */
  keepOld?: string | null;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const drop = () => { if (photo && photo !== keepOld) removePhoto(photo); };
  const put = async (src: string | Blob) => {
    setBusy(true);
    try { const id = await savePhoto(src); drop(); onChange(id, .5); } catch { toast('この写真は使えませんでした。別の写真でお試しください', 'error'); }
    setBusy(false);
  };
  const pick = async () => {
    if (busy) return;
    haptic.select();
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    const r = await pickPhoto();
    if (r.status === 'denied') toast('写真が許可されていません。端末の設定から許可してください', 'error');
    if (r.status === 'picked') await put(r.dataUrl);
  };
  return (
    <>
      <div className="flex items-center gap-4">
        <span className="flex-1 min-w-0"><span className="block text-[15px]">写真</span><span className="block text-[11px] text-label-secondary">自分で撮った写真</span></span>
        {photo && <button onClick={() => { haptic.select(); drop(); onChange(null, .5); }} className="pressable tap-44 text-[13px] text-label-secondary">外す</button>}
        <button onClick={pick} disabled={busy} className="pressable tap-44 text-[13px] font-bold disabled:opacity-50">{photo ? '変える' : '写真を入れる'}</button>
      </div>
      {photo && (
        <div role="radiogroup" aria-label="写真の見せる所" className="mt-2 flex items-center gap-5">
          <span className="flex-1 text-[13px] text-label-secondary">見せる所</span>
          {AT.map(([label, v]) => (
            <button key={label} role="radio" aria-checked={at === v} onClick={() => { haptic.select(); onChange(photo, v); }} className="pressable tap-44 text-[13px] font-bold"
              style={{ color: at === v ? 'var(--label-primary)' : 'var(--label-tertiary)' }}>{label}</button>
          ))}
        </div>
      )}
      {!hasNativePhotoPicker() && (
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void put(f); }} />
      )}
    </>
  );
}

/** 罫線で区切った1行 */
export function Row({ children }: { children: React.ReactNode }) {
  return <div className="py-3" style={{ borderTop: '0.5px solid var(--separator)' }}>{children}</div>;
}
/** 見出しが左、書く所が右の1行 */
export function TextRow({ label, value, max, onChange }: { label: string; value: string; max: number; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-3 min-h-[48px]" style={{ borderTop: '0.5px solid var(--separator)' }}>
      <span className="w-[92px] flex-shrink-0 text-[15px]">{label}</span>
      <input value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent py-3 text-[16px] font-bold outline-none" style={{ color: 'var(--input-text)' }} />
    </label>
  );
}
