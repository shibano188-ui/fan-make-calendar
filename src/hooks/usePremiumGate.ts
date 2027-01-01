import { useNavigate } from 'react-router-dom';
import { logMoment } from '../lib/screenLog';
import { usePremium, type PremiumFeature } from '../lib/premium';

// 課金者向けの機能を無料の人が押したときの関所（2026-12-05）。その場でプレミアムの案内へ送る
// （useFollowGate と同じ考え。欲しいと思った瞬間が一番効く）。
// 間に確かめの窓は挟まない（2027-01-02）。案内の1枚目がその機能の絵で、同じ事を2回言っていた。
// 使い方: const gate = usePremiumGate(); … if (await gate('filters')) return;
// 返り値の関数は「止めたら true」。プレミアムの人は何も出さずに false。
export function usePremiumGate(): (feature: PremiumFeature) => Promise<boolean> {
  const premium = usePremium();
  const navigate = useNavigate();
  return async (feature: PremiumFeature) => {
    if (premium) return false;
    logMoment(`/gate/${feature}`);
    navigate(`/premium?from=${feature}`);
    return true;
  };
}
