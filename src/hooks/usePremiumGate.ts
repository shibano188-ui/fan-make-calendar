import { useNavigate } from 'react-router-dom';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { logMoment } from '../lib/screenLog';
import { usePremium, PREMIUM_FEATURE_NOTES, PREMIUM_GATE_TITLES, PREMIUM_FEATURES, type PremiumFeature } from '../lib/premium';

// 課金者向けの機能を無料の人が押したときの関所（2026-12-05）。止めて、その場でプレミアムの案内へ送る
// （useFollowGate と同じ考え。欲しいと思った瞬間が一番効く）。
// 使い方: const gate = usePremiumGate(); … if (await gate('filters')) return;
// 返り値の関数は「止めたら true」。プレミアムの人は何も出さずに false。
export function usePremiumGate(): (feature: PremiumFeature) => Promise<boolean> {
  const premium = usePremium();
  const confirm = useConfirm();
  const navigate = useNavigate();
  return async (feature: PremiumFeature) => {
    if (premium) return false;
    logMoment(`/gate/${feature}`);
    const go = await confirm({
      title: PREMIUM_GATE_TITLES[feature] ?? `${PREMIUM_FEATURES[feature]}はプレミアム`,
      message: PREMIUM_FEATURE_NOTES[feature],
      confirmLabel: 'プレミアムを見る',
    });
    if (go) navigate(`/premium?from=${feature}`);
    return true;
  };
}
