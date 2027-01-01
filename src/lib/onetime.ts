import { BANNER_ADS } from './ads';
import { getLab, LAB, setLab, useLab, type OnetimeItem } from './lab';

// 買い切り（広告だけ消す・ほかの色）を、画面が使う入口（2027-01-02）。
// この版は見せ方だけで、端末の中で「買った事」にする（lib/lab.ts）。本物にする時は、ここの3つの中身だけを替える。
// その前に直す物: 買い切りだけの人も会員になる（billing.ts の復元）・Android の初月無料が消える（billing.ts）・
// Webhook が買い切りを捨てる（api/revenuecat-webhook.ts）
//
// 「会員は全部使える」は、使う側で usePremium() と合わせる（premium.ts がここを読むので、ここからは読まない）

/** 売っていれば値段、売っていなければ null */
export function useOffer(item: OnetimeItem): number | null {
  const lab = useLab();
  if (!LAB) return null;
  if (item === 'noAds') return BANNER_ADS && lab.k !== 'none' ? lab.ad : null;
  return lab.k === 'both' ? lab.ink : null;
}

/** 買った人か */
export function useOwned(item: OnetimeItem): boolean {
  const lab = useLab(), offer = useOffer(item);
  return offer !== null && lab.own.includes(item);
}

export async function buyOnce(item: OnetimeItem): Promise<'done' | 'canceled' | 'failed'> {
  if (!LAB) return 'failed';
  const { own } = getLab();
  if (!own.includes(item)) setLab({ own: [...own, item] });
  return 'done';
}
