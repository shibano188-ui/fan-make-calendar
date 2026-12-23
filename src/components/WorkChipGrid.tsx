import { useLayoutEffect, useRef, useState } from 'react';

// 作品のチップの並び（オンボーディングの「推しの作品を選ぶ」）。
// OnboardingWorkPicker から見た目だけを切り出した（2026-12-05）。体験ページ（src/guide/）も同じ見た目で使う。
// データの取得・フォローの保存は使う側でやる。ここは並べて、押されたら知らせるだけ。
//
// 画面に収まる数だけ出す（端末の高さで収まる数が変わるので、描いてから測って、はみ出す行のチップは隠す）。

interface Props<W extends { id: string; name: string }> {
  chips: W[];
  followedIds: Set<string>;
  /** まだフォローを増やせるか（無料の上限）。false なら選んでいないチップは押せない */
  canAdd: boolean;
  /** 押してよい状態か。false の間はチップを出さない（オンボーディングではログインが済むまで。押しても何も起きないように見えるため） */
  ready: boolean;
  onToggle: (w: W) => void;
}

export default function WorkChipGrid<W extends { id: string; name: string }>({ chips, followedIds, canAdd, ready, onToggle }: Props<W>) {
  // 画面に収まるチップの数。測り終えるまでは null（全部隠しておく。一瞬全部出てから消えるのを防ぐ）
  const [fit, setFit] = useState<number | null>(null);
  const chipBoxRef = useRef<HTMLDivElement>(null);
  const chipKey = chips.map((w) => w.id).join(',');

  // 収まる数を測る。キーボードが出る・画面が回るなどで高さが変わったら測り直す
  useLayoutEffect(() => {
    const box = chipBoxRef.current;
    if (!box) return;
    const measure = () => {
      const h = box.clientHeight;
      let n = 0;
      for (const el of Array.from(box.children) as HTMLElement[]) {
        // 折り返しは並び順どおりなので、最初にはみ出したチップから後ろは全部はみ出している
        if (el.offsetTop + el.offsetHeight > h) break;
        n++;
      }
      setFit(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [chipKey]);

  return (
    // relative は offsetTop の基準にするため（measure で使う）
    <div ref={chipBoxRef} className="relative mt-4 flex-1 min-h-0 overflow-hidden flex flex-wrap content-start justify-center gap-2">
      {/* data-follow-work: フォローした瞬間の動き（lib/followEffect.ts）が、この印でチップを探す */}
      {chips.map((w, i) => {
        const on = followedIds.has(w.id);
        return (
          // 保存中でも disabled にしない。disabled:opacity-50 で全部のチップが一瞬薄くなり、押すたびに点滅して見える。
          // 二重に押されるのは使う側（toggle の先頭）で止める
          <button key={w.id} onClick={() => onToggle(w)} disabled={!on && !canAdd} aria-pressed={on} data-follow-work={w.id}
            className="pressable flex items-center h-9 px-3.5 rounded-full text-[15px] font-normal max-w-full disabled:opacity-50"
            // 選択中は塗りをアクセント色にし、枠も太く濃くする（色だけに頼らない）。
            // 枠は border ではなく内側の影で描く。border は太さが幅に足されるので、太くすると
            // 折り返しがずれて押すたびに他のチップが動く。影なら幅は変わらない（文字の太さも両方同じにしてある）
            style={{
              ...(on
                ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)', boxShadow: 'inset 0 0 0 2px var(--label-primary)' }
                : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)', boxShadow: 'inset 0 0 0 1px var(--border-default)' }),
              visibility: ready && fit !== null && i < fit ? 'visible' : 'hidden',
            }}>
            <span className="truncate">{w.name}</span>
          </button>
        );
      })}
    </div>
  );
}
