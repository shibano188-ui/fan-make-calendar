import { useNavigate } from 'react-router-dom';
import { logMoment } from '../lib/screenLog';
import { usePremium, canFollowMore } from '../lib/premium';

// 作品をもう1つフォローしようとしたときの関所。上限に当たったら止めて、その場でプレミアムの案内へ送る
// （欲しいと思った瞬間が一番効く。間に窓は挟まない: usePremiumGate と同じ）。**今フォロー中のものは触らない**（不利益変更にしない）。
// 返り値の関数は「止めたら true」。
export function useFollowGate(): (count: number) => Promise<boolean> {
  const premium = usePremium();
  const navigate = useNavigate();
  return async (count: number) => {
    if (canFollowMore(count, premium)) return false;
    logMoment('/gate/follow');
    navigate('/premium?from=follow');
    return true;
  };
}
