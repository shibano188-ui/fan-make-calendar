import { useEffect, useState } from 'react';
import { cardImage, type CardLook } from '../../lib/card';
import type { Art } from '../../lib/card/types';

/** 推しカード・日めくりの1枚。絵が出来るまでは、紙の形だけを置く（直している間は前の絵のまま差し替える） */
export default function CardImage({ art, look, keep, alt, onDraw, className = '' }: {
  art: Art | null; look: CardLook; keep?: boolean; alt: string;
  /** 描けたら PNG、描けなければ null（初めて作るのに通信が無い時など） */
  onDraw?: (blob: Blob | null) => void;
  className?: string;
}) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const key = art && JSON.stringify([art, look]);
  useEffect(() => {
    if (!art) return;
    let alive = true;
    // 打っている間は毎字描かない。初めの1枚と、出来ている絵はすぐ
    const t = setTimeout(() => {
      cardImage(art, look, keep).then((b) => { if (!alive) return; setFailed(false); setUrl(URL.createObjectURL(b)); onDraw?.(b); })
        .catch(() => { if (!alive) return; setFailed(true); onDraw?.(null); });
    }, url ? 180 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [key, retry]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <div className={`relative overflow-hidden rounded-[6px] ${className}`} style={{ aspectRatio: '4 / 5', backgroundColor: 'var(--fill-tertiary)', boxShadow: '0 6px 20px rgba(0,0,0,.12)' }}>
      {url && <img src={url} alt={alt} draggable={false} className="block w-full h-full" />}
      {failed && !url && (
        <button onClick={() => { setFailed(false); setRetry((n) => n + 1); }} className="absolute inset-0 text-[13px] text-label-secondary">もう一度読み込む</button>
      )}
    </div>
  );
}
