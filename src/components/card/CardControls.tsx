import { useEffect, useRef, useState } from 'react';
import { moreSwatches, swatches, STYLE_NAME, type Swatch } from '../../lib/card/palettes';
import { cardImage, removePhoto, savePhoto, type CardLook } from '../../lib/card';
import { useMoreInks } from '../../lib/card/tryInk';
import type { Art, CardStyle } from '../../lib/card/types';
import { LAB } from '../../lib/lab';
import { hasNativePhotoPicker, pickPhoto } from '../../lib/pickPhoto';
import Chip from '../ui/Chip';
import { useToast } from '../ui/Toast';
import { prefersReducedMotion } from '../../lib/fluid';
import { haptic } from '../../lib/haptics';
import { isComposing } from '../../lib/ime';

// 推しカードと日めくりで同じ、絵の下の操作（刷り方・色・写真）

/** 今の中身で描いた、刷り方ごとの小さな絵。見れば分かるので名前は書かない（2026-12-28 柴野）。描くのは手が止まってから（打っている間に2枚分を描いて重くしない）。
 *  選んでいる方は上の絵と同じ物なので描き直さず、もう片方は先に出来ているので、押すとすぐ替わる */
function StyleThumb({ art, look }: { art: Art | null; look: CardLook }) {
  const [url, setUrl] = useState('');
  const key = art && JSON.stringify([art, look]);
  useEffect(() => {
    if (!art) return;
    let alive = true, t = 0;
    const draw = () => {
      if (document.activeElement instanceof HTMLInputElement) { t = window.setTimeout(draw, 500); return; }
      cardImage(art, look).then((b) => { if (alive) setUrl(URL.createObjectURL(b)); }).catch(() => { /* 紙の形だけ残る */ });
    };
    t = window.setTimeout(draw, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url ? <img src={url} alt="" draggable={false} className="block h-full w-full" /> : null;
}

/** 色の丸。左上が主役の字の色、右下が紙の色 */
function InkDot({ s, on, onClick, style }: { s: Swatch; on: boolean; onClick: () => void; style?: React.CSSProperties }) {
  return (
    <button role="radio" aria-checked={on} aria-label={s.name} onClick={onClick} className="pressable flex h-11 w-[38px] items-center justify-center" style={style}>
      <span className="block h-[28px] w-[28px] rounded-full" style={{
        background: `linear-gradient(135deg, ${s.main} 50%, ${s.paper} 50%)`,
        boxShadow: on ? '0 0 0 2px var(--bg-primary), 0 0 0 4px var(--label-primary)' : 'inset 0 0 0 1px rgba(0,0,0,.14)',
      }} />
    </button>
  );
}

export function StylePicker({ art, look, onChange }: { art: Art | null; look: CardLook; onChange: (style: CardStyle, ink: string) => void }) {
  const { style, ink } = look, list = swatches(style), more = moreSwatches(style), isMore = more.some((s) => s.id === ink), now = isMore || list.some((s) => s.id === ink) ? ink : list[0].id;
  // 足す組（買い切り「ほかの色」）。まだの人は、押すまで畳んでおく。使える人には初めから並べる
  const { price, has } = useMoreInks();
  const [opened, setOpened] = useState(false);
  const open = has || opened || isMore;
  const dot = (s: Swatch, style2?: React.CSSProperties) => <InkDot key={s.id} s={s} on={s.id === now} style={style2} onClick={() => { haptic.select(); onChange(style, s.id); }} />;
  return (
    <>
      <div role="radiogroup" aria-label="刷り方" className="flex justify-center gap-5">
        {(Object.keys(STYLE_NAME) as CardStyle[]).map((s) => (
          <button key={s} role="radio" aria-checked={s === style} aria-label={STYLE_NAME[s]} onClick={() => { haptic.select(); onChange(s, ink); }} className="pressable">
            <span className="block w-[64px] overflow-hidden rounded-[4px]" style={{ aspectRatio: '4 / 5', backgroundColor: 'var(--fill-tertiary)', boxShadow: s === style ? '0 0 0 2px var(--bg-primary), 0 0 0 4px var(--label-primary)' : '0 0 0 1px var(--border-default)' }}>
              <StyleThumb art={art} look={{ ...look, style: s }} />
            </span>
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="色" className="mt-4 flex justify-between max-w-[340px] mx-auto">
        {list.map((s) => dot(s))}
      </div>
      {LAB && price !== null && (
        // 丸の列が上の8つとそろう間（上は justify-between なので、同じ計算にする）
        <div role={open ? 'radiogroup' : undefined} aria-label={open ? 'ほかの色' : undefined} className="flex h-11 items-center max-w-[340px] mx-auto" style={{ columnGap: 'calc((100% - 304px) / 7)' }}>
          {open && more.map((s) => dot(s, opened ? { animation: 'fadeIn .18s ease' } : undefined))}
          {!open && <button onClick={() => { haptic.select(); setOpened(true); }} className="pressable tap-44 ml-auto pr-[5px] py-2 text-[13px] text-label-secondary">ほかの色</button>}
          {open && !has && <span className="ml-auto pr-[5px] text-[13px] text-label-secondary">¥{price}</span>}
        </div>
      )}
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
        <Chip onClick={() => void pick()}>{photo ? '変える' : '写真を入れる'}</Chip>
      </div>
      {photo && (
        <div role="radiogroup" aria-label="写真の見せる所" className="mt-2 flex items-center gap-2">
          <span className="flex-1 text-[13px] text-label-secondary">見せる所</span>
          {AT.map(([label, v]) => (
            <Chip key={label} active={at === v} onClick={() => { haptic.select(); onChange(photo, v); }}>{label}</Chip>
          ))}
        </div>
      )}
      {!hasNativePhotoPicker() && (
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void put(f); }} />
      )}
    </>
  );
}

/** 絵と共有の所へ戻す（名前・ひとことを書き終えた時） */
export const toCard = () => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });

/** 罫線で区切った1行 */
export function Row({ children }: { children: React.ReactNode }) {
  return <div className="py-3" style={{ borderTop: '0.5px solid var(--separator)' }}>{children}</div>;
}
/** 書く欄。形はほかの画面の入力欄と同じ。改行（完了）を押したらキーボードを閉じる */
export function Field({ onChange, onEnter, onDone, ...p }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  onChange: (v: string) => void; onEnter?: () => void;
  /** 書き終えた時。直していない時・ほかの所を押して閉じた時・次の欄へ移った時は呼ばない */
  onDone?: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null), was = useRef(''), away = useRef(false);
  const press = useRef((e: PointerEvent) => { away.current = e.target !== ref.current; });
  const unwatch = () => document.removeEventListener('pointerdown', press.current, true);
  useEffect(() => unwatch, []);
  const done = onDone && {
    onFocus: () => { was.current = ref.current!.value; away.current = false; document.addEventListener('pointerdown', press.current, true); },
    onBlur: () => {
      unwatch();
      // ほかのアプリへ移っただけの時は、まだこの欄にいる
      if (away.current || ref.current!.value === was.current || document.activeElement === ref.current) return;
      // キーボードの「次へ」・Tab で移った先は、閉じた後に決まる
      requestAnimationFrame(() => { if (document.activeElement === document.body) onDone(); });
    },
  };
  return (
    <input ref={ref} type="text" enterKeyHint="done" {...p} {...done} onChange={(e) => { away.current = false; onChange(e.target.value); }}
      onKeyDown={(e) => { if (e.key !== 'Enter' || isComposing(e)) return; away.current = false; if (onEnter) onEnter(); else e.currentTarget.blur(); }}
      className="h-11 w-full min-w-0 flex-1 rounded-[12px] px-3 text-[16px] outline-none placeholder:text-label-tertiary" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }} />
  );
}
/** 見出しが左、書く所が右の1行 */
export function TextRow({ label, value, max, placeholder, onChange, onDone }: { label: string; value: string; max: number; placeholder?: string; onChange: (v: string) => void; onDone?: () => void }) {
  return (
    <label className="flex items-center gap-3 py-2" style={{ borderTop: '0.5px solid var(--separator)' }}>
      <span className="w-[72px] flex-shrink-0 text-[15px]">{label}</span>
      <Field value={value} maxLength={max} placeholder={placeholder} onChange={onChange} onDone={onDone} />
    </label>
  );
}
