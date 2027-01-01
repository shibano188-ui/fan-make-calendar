import { useRef, useState } from 'react';
import { useToast } from '../../components/ui/Toast';
import { haptic } from '../haptics';
import { buyOnce, useOffer, useOwned } from '../onetime';
import { usePremium } from '../premium';
import type { CardLook } from './index';
import { moreSwatches } from './palettes';
import type { CardStyle } from './types';

/** 「ほかの色」の値段（売っていなければ null）と、使える人か。会員は全部使える */
export function useMoreInks(): { price: number | null; has: boolean } {
  const price = useOffer('inks'), owned = useOwned('inks'), premium = usePremium();
  return { price, has: premium || owned };
}

/** 買っていない色を、自分の絵で試す（推しカードと日めくりで同じ）。試している色は画面の中だけで、onChange には渡さない＝保存されない。
 *  look … 見せる色（試していれば、その色）／pick … StylePicker に渡す／buy … 試している間だけ、CardActions に渡す */
export function useTryInk(saved: CardLook, onChange: (style: CardStyle, ink: string) => void) {
  const { price, has } = useMoreInks();
  const toast = useToast();
  const [picked, setTrying] = useState<string | null>(null);
  const busy = useRef(false);
  const trying = price !== null && !has ? picked : null;
  const pick = (style: CardStyle, ink: string) => {
    // もう使っている色（ink === saved.ink）は、持っていない人になっても取り上げない
    if (price !== null && !has && ink !== saved.ink && moreSwatches(style).some((s) => s.id === ink)) {
      setTrying(ink);
      if (style !== saved.style) onChange(style, saved.ink);
      return;
    }
    setTrying(null);
    // 刷り方を変えた先に、試している色の組が無い時は、元の色に戻る
    onChange(style, ink === trying ? saved.ink : ink);
  };
  const onBuy = async () => {
    if (!trying || busy.current) return;
    haptic.select(); busy.current = true;
    const r = await buyOnce('inks').catch(() => 'failed' as const);
    busy.current = false;
    if (r === 'done') { onChange(saved.style, trying); setTrying(null); }
    else if (r === 'failed') toast('購入できませんでした。時間をおいてお試しください', 'error');
  };
  return { look: trying ? { ...saved, ink: trying } : saved, pick, buy: trying && price !== null ? { price, onBuy: () => void onBuy() } : undefined };
}
