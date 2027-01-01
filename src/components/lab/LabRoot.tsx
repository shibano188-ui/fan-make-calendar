import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Chip from '../ui/Chip';
import Sheet from '../ui/Sheet';
import { haptic } from '../../lib/haptics';
import { AD_PRICES, INK_PRICES, setLab, useLab, type Lab } from '../../lib/lab';
import { SAMPLE_AD_H, useSampleAd } from '../../lib/useAdBanner';

// お試しの切り替え（VITE_LAB=1 のビルドだけ。lib/lab.ts）。
// 開き方は2つ: アドレスに ?lab=1 を付ける／マイページの下の build の字を長押し

const HOLD_MS = 600;
/** 本物の広告が出る画面（App.tsx の AD_PATHS と同じ） */
const AD_PATHS = ['/', '/auto-add', '/explore'];
const KINDS: [Lab['k'], string][] = [['none', 'なし'], ['ads', '広告だけ消す'], ['both', '広告＋ほかの色']];

function Pick({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pt-4">
      <p className="pb-2 text-[13px] text-label-secondary">{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export default function LabRoot() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const lab = useLab();
  const [open, setOpen] = useState(false);
  const ad = useSampleAd() && AD_PATHS.includes(pathname);

  useEffect(() => {
    const q = new URLSearchParams(search);
    if (q.get('lab') !== '1') return;
    setOpen(true);
    // 字を外しておく（戻る・開き直しで、もう一度開かないように）
    q.delete('lab');
    navigate({ pathname, search: q.toString(), hash }, { replace: true });
  }, [pathname, search, hash, navigate]);

  useEffect(() => {
    let timer = 0, x = 0, y = 0, held = false;
    const stop = () => clearTimeout(timer);
    const down = (e: PointerEvent) => {
      stop(); held = false;
      const p = e.target instanceof Element ? e.target.closest('p') : null;
      if (!p?.textContent?.startsWith('build ')) return;
      // 長押しで字を選ぶ動きが先に出ると、押している事が切れる
      p.style.setProperty('user-select', 'none'); p.style.setProperty('-webkit-user-select', 'none');
      x = e.clientX; y = e.clientY;
      timer = window.setTimeout(() => { held = true; haptic.select(); setOpen(true); }, HOLD_MS);
    };
    const move = (e: PointerEvent) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); };
    // 長押しの後の「押した」は止める（build の字を押すと、振動の診断が動くため）
    const click = (e: MouseEvent) => { if (held) { held = false; e.stopPropagation(); } };
    document.addEventListener('pointerdown', down, true); document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', stop, true); document.addEventListener('pointercancel', stop, true);
    document.addEventListener('click', click, true);
    return () => {
      stop();
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', stop, true); document.removeEventListener('pointercancel', stop, true);
      document.removeEventListener('click', click, true);
    };
  }, []);

  const set = (patch: Partial<Lab>) => { haptic.select(); setLab(patch); };
  return (
    <>
    {ad && (
      // 高さ0で上に貼り付ける。fixed だと、PC のスマホの枠の中で位置がずれる
      <div aria-hidden className="pointer-events-none sticky top-0 z-30 h-0">
        <div className="absolute inset-x-0 flex items-center justify-center text-[11px] text-label-tertiary"
          style={{ top: 'var(--sat)', height: SAMPLE_AD_H, background: 'linear-gradient(var(--fill-tertiary), var(--fill-tertiary)), var(--bg-primary)' }}>広告（見本）</div>
      </div>
    )}
    <Sheet open={open} onClose={() => setOpen(false)} title="お試しの切り替え" ariaLabel="お試しの切り替え">
      <div className="px-4 pb-4">
        <Pick label="買い切り">{KINDS.map(([k, name]) => <Chip key={k} active={lab.k === k} onClick={() => set({ k })}>{name}</Chip>)}</Pick>
        {lab.k !== 'none' && <Pick label="広告だけ消す">{AD_PRICES.map((ad) => <Chip key={ad} active={lab.ad === ad} onClick={() => set({ ad })}>¥{ad}</Chip>)}</Pick>}
        {lab.k === 'both' && <Pick label="ほかの色">{INK_PRICES.map((ink) => <Chip key={ink} active={lab.ink === ink} onClick={() => set({ ink })}>¥{ink}</Chip>)}</Pick>}
        {lab.own.length > 0 && <button onClick={() => set({ own: [] })} className="pressable tap-44 mt-5 text-[13px] text-label-secondary underline">買った事を消す</button>}
      </div>
    </Sheet>
    </>
  );
}
