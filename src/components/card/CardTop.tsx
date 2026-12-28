import { useLayoutEffect, useRef, type ReactNode } from 'react';

const PAD = 8;
const isText = (el: EventTarget | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'text';

/** 作る画面の絵。下へ送ると、その分だけ小さくなって見出しの下に残る（下の項目を直しながら絵が見えるように）。
 *  見出し（SubPageHeader）のすぐ次に、同じ親の中へ置く。送った量に合わせるだけなので、下の並びは動かない */
export default function CardTop({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), back = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current!, bg = back.current!, img = card.current!, page = el.parentElement!, head = el.previousElementSibling as HTMLElement, vv = window.visualViewport;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const size = () => { const full = img.offsetHeight; return { full, small: Math.min(full, Math.max(112, Math.min(168, window.innerHeight * .2))) }; };
    // iPhone はキーボードが出ると、画面の並びはそのままで見える所だけが下へずれる。見出しごと上に隠れないように、ずれた分だけ下げる
    const top = () => Math.max(head.offsetHeight, vv && vv.scale < 1.01 ? vv.offsetTop : 0);
    const draw = () => {
      const { full, small } = size(), range = full - small, s = Math.min(range, Math.max(0, window.scrollY));
      el.style.top = `${top()}px`;
      bg.style.transform = `translateY(${-s}px)`;
      // 動きを減らす設定では、縮めながら動かさない。ふつうに送って、小さい絵に入れ替わるだけ
      img.style.transform = still.matches && s < range ? `translateY(${-s}px)` : `scale(${(full - s) / full})`;
    };
    // 書いている欄が、絵とキーボードの間に来るようにする
    const reveal = () => {
      const a = document.activeElement; if (!isText(a) || !page.contains(a) || window.matchMedia('(pointer: fine)').matches) return;
      const from = top() + PAD * 2 + size().small + 12, r = (a.closest('label, [data-field]') ?? a).getBoundingClientRect(), until = vv ? vv.offsetTop + Math.min(vv.height, window.innerHeight * .55) : window.innerHeight * .55;
      if (r.top < from || r.bottom > until - 12) window.scrollBy(0, r.top - from);
    };
    // 書いている間だけ、下の欄でも絵のすぐ下まで送れるように高さを足す（余白だと、上に残る絵がその分だけ押し上げられる）
    let t = 0;
    const onFocus = (e: FocusEvent) => { if (!isText(e.target)) return; clearTimeout(t); if (!page.style.minHeight) page.style.minHeight = `${page.offsetHeight + window.innerHeight * .7}px`; requestAnimationFrame(reveal); };
    const onBlur = () => { clearTimeout(t); t = window.setTimeout(() => { if (!isText(document.activeElement)) page.style.minHeight = ''; }, 150); };
    const onView = () => { draw(); reveal(); };
    draw();
    const ro = new ResizeObserver(draw); ro.observe(img); ro.observe(head);
    window.addEventListener('scroll', draw, { passive: true }); window.addEventListener('resize', draw);
    vv?.addEventListener('resize', onView); vv?.addEventListener('scroll', draw);
    page.addEventListener('focusin', onFocus); page.addEventListener('focusout', onBlur);
    return () => {
      clearTimeout(t); page.style.minHeight = ''; ro.disconnect(); window.removeEventListener('scroll', draw); window.removeEventListener('resize', draw);
      vv?.removeEventListener('resize', onView); vv?.removeEventListener('scroll', draw);
      page.removeEventListener('focusin', onFocus); page.removeEventListener('focusout', onBlur);
    };
  }, []);
  return (
    <div ref={box} className="pointer-events-none sticky z-10" style={{ paddingBlock: PAD }}>
      <div ref={back} aria-hidden className="scroll-edge absolute inset-0" style={{ backgroundColor: 'var(--bg-primary)' }} />
      <div ref={card} className="pointer-events-auto relative mx-auto w-[64%] max-w-[280px] origin-top">{children}</div>
    </div>
  );
}
