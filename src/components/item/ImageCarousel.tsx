import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import type { ImagePage } from '../../lib/imageCredit';
import { openExternal } from '../../lib/openExternal';
import { haptic } from '../../lib/haptics';
import { logMoment } from '../../lib/screenLog';
import PrBadge from '../PrBadge';
import NoImageArt from './NoImageArt';
import OptImg from '../ui/OptImg';

/** 詳細画面の画像カルーセル。複数画像は横スワイプ＋ドット。詳細では全体を見せたいので object-contain。 */
export default function ImageCarousel({ images, alt, event, color, page, count }: { images: string[]; alt: string; event: CalendarEvent; color?: string | null; /** 画像を見られる販売元のページ（画像が無いときだけ使う） */ page?: ImagePage | null; /** 券の中に出す残り日数 */ count?: { label: string; value: string } | null }) {
  const [idx, setIdx] = useState(0);

  // 画像なし。提携先の画像だけを出すようにしたので（lib/image の isLicensedImage・2026-12-09）、画像の無い予定が増えた。
  // 正方形の灰色の枠だと壊れて見えるので、日付の券（低め）にして、押すと画像のある販売元のページが開く（2026-12-17）
  if (images.length === 0) {
    return (
      <div className="relative w-full aspect-[5/3]">
        <NoImageArt category={event.category} color={color} size="lg" event={event} action={!!page} count={count} />
        {page && (
          <button onClick={() => { haptic.select(); logMoment('/item/image-page'); void openExternal(page.url); }}
            className="pressable absolute inset-0 flex items-end justify-center pb-2.5">
            <span className="h-8 px-3.5 max-w-[92%] rounded-full flex items-center gap-1.5 text-[13px] font-bold" style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--label-primary)' }}>
              <span className="truncate">{page.label}で画像を見る</span>{page.ad && <PrBadge />}<ExternalLink size={14} aria-hidden className="flex-shrink-0" />
            </span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full aspect-square" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
      <div
        className="w-full h-full flex overflow-x-auto no-scrollbar snap-x snap-mandatory"
        onScroll={(e) => {
          const el = e.currentTarget;
          setIdx(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {images.map((src, i) => (
          <OptImg key={i} src={src} w={828} alt={alt} className="w-full h-full object-contain flex-shrink-0 snap-center" />
        ))}
      </div>
      {images.length > 1 && (
        // 何枚目か。地が白に近いので、黒い点（いまの1枚は長く）
        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1 px-1.5 py-1 rounded-full" style={{ backgroundColor: 'color-mix(in srgb, var(--bg-primary) 70%, transparent)' }}>
          {images.map((_, i) => (
            <span
              key={i}
              className="h-1.5 rounded-full transition-all"
              style={{ width: i === idx ? 14 : 6, backgroundColor: i === idx ? 'var(--label-primary)' : 'var(--label-tertiary)' }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
