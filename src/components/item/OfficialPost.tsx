import { useEffect, useRef, useState } from 'react';
import { embedPost, officialPostId } from '../../lib/officialX';
import { openExternal } from '../../lib/openExternal';
import { haptic } from '../../lib/haptics';
import { logMoment } from '../../lib/screenLog';

/** 公式の X のポストを、押したらその場に出す（lib/officialX.ts）。公式のポストでなければ何も出さない */
export default function OfficialPost({ url }: { url?: string | null }) {
  const id = officialPostId(url);
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'shown' | 'failed'>('idle');
  const run = useRef(0);
  // 別の予定に移ったら、前のポストを片付ける
  useEffect(() => {
    const el = box.current;
    setState('idle');
    return () => { run.current++; el?.replaceChildren(); };
  }, [id]);
  if (!id || !url) return null;

  const open = async () => {
    haptic.select();
    if (state === 'failed') { void openExternal(url); return; }
    const el = box.current;
    if (!el) return;
    const me = ++run.current;
    logMoment('/item/official-post');
    setState('loading');
    // 間に合わなかったポストが後から出てこないよう、毎回新しい入れ物に描く
    const slot = document.createElement('div');
    el.replaceChildren(slot);
    try {
      await embedPost(id, slot, document.documentElement.dataset.theme === 'dark');
      if (run.current === me) setState('shown');
    } catch {
      if (run.current === me) { el.replaceChildren(); setState('failed'); }
    }
  };
  return (
    <div className="mt-2">
      {state !== 'shown' && (
        <button onClick={() => void open()} disabled={state === 'loading'} aria-busy={state === 'loading'}
          className="pressable w-full h-11 rounded-full text-[15px] font-bold disabled:opacity-60" style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }}>
          {state === 'failed' ? 'X で公式のポストを見る' : state === 'loading' ? '読み込み中' : '公式のポストを見る'}
        </button>
      )}
      <div ref={box} className={state === 'shown' ? '' : 'h-0 overflow-hidden'} />
    </div>
  );
}
