import RollNumber from '../ui/RollNumber';
import { MARKS } from '../board/boardModel';

/** いちばん気になる日まで「あと◯日」。数字だけ大きく、締切の3日前からは赤 */
export default function BigCountdown({ label, value, rollKey, large }: { label: string; value: string; rollKey: string; /** 券の中（画像の無い予定の主役） */ large?: boolean }) {
  const m = value.match(/^あと(約)?(\d+)(.*)$/);
  // 赤は締切と支払いだけ（発売・開催が近いのは、急いで何かする日ではない）
  const soon = m ? /^(締切|支払い)/.test(label) && Number(m[2]) <= 3 && m[3] === '日' : /^本日(締切|支払い)/.test(value);
  const ink = soon ? MARKS['〆'].color : 'var(--label-primary)';
  return (
    <div className="min-w-0" style={{ color: ink }}>
      {label && <div className="text-[13px] font-bold" style={{ color: soon ? ink : 'var(--label-secondary)' }}>{label}</div>}
      {m ? (
        <div className="flex items-baseline mt-0.5">
          <span className="text-[13px] font-extrabold mr-0.5">あと{m[1] ?? ''}</span>
          <span className={`num font-extrabold leading-[0.9] ${large ? 'text-[64px]' : 'text-[46px]'}`}><RollNumber value={Number(m[2])} rollKey={rollKey} from="down" /></span>
          <span className="text-[15px] font-extrabold ml-0.5">{m[3]}</span>
        </div>
      ) : <div className="text-[28px] font-extrabold leading-tight whitespace-nowrap">{value}</div>}
    </div>
  );
}
