import { useNavigate } from 'react-router-dom';
import Toggle from '../ui/Toggle';
import { useToast } from '../ui/Toast';
import { haptic } from '../../lib/haptics';
import { EMPTY_RULE, type SavedRule } from '../../lib/autoAdd';
import type { AutoAddRule } from '../../lib/autoAddMatch';

// 作品ごとの「新しい予定を自動で入れる」（会員のフォロー中の画面・2026-12-16）。自動で入るのは会員だけなので、無料の人には出さない。
// 押すだけなら作品の予定ぜんぶ。アクスタだけ、のように絞っているときは、その中身を出す

export default function WorkAutoAdd({ workId, rules, add, setEnabled }: {
  workId: string;
  rules: SavedRule[] | null;
  add: (rule: AutoAddRule) => Promise<SavedRule | null>;
  setEnabled: (ids: string[], enabled: boolean) => Promise<boolean>;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const mine = (rules ?? []).filter((r) => r.rule.workId === workId);
  const active = mine.filter((r) => r.enabled);
  const narrow = active.length && active.every((r) => r.rule.categories.length || r.rule.keywords.length || r.rule.kind)
    ? [...new Set(active.flatMap((r) => [...r.rule.keywords, ...(r.rule.categories.length ? r.rule.categories : [r.rule.kind === 'goods' ? 'グッズ' : r.rule.kind === 'event' ? 'イベント' : ''])]))].filter(Boolean).join('・')
    : '';
  // フォロー中の作品の予定ぜんぶの条件があれば、この作品も自動で入っている。1作品だけを外す形は条件に無いので、
  // ここで切る時は条件のあるおまかせへ（ほかの作品まで黙って止めない）
  const all = (rules ?? []).some(({ enabled, mode, rule: r }) => enabled && mode === 'add' && !r.workId && !r.kind && !r.categories.length && !r.keywords.length && !r.preorderOnly && !r.prefectures.length);
  const flip = async (on: boolean) => {
    haptic.select();
    if (all) { navigate('/auto-add'); return; }
    if (on) {
      const ok = mine.length ? await setEnabled(mine.map((r) => r.id), true) : !!(await add({ ...EMPTY_RULE, workId }));
      if (!ok) toast('変更できませんでした。時間をおいてお試しください', 'error');
    } else if (!(await setEnabled(active.map((r) => r.id), false))) toast('変更できませんでした。時間をおいてお試しください', 'error');
  };
  return (
    <div className="flex items-center gap-3 min-h-[40px]">
      <div className="flex-1 min-w-0 text-[13px] text-label-secondary">
        新しい予定を自動で入れる
        {(all || narrow) && <button onClick={() => navigate('/auto-add')} className="pressable block max-w-full truncate text-[13px] font-bold text-label-primary">{all ? 'フォロー中の作品の予定ぜんぶ' : `${narrow}だけ`}</button>}
      </div>
      <Toggle checked={all || active.length > 0} disabled={!rules} onChange={(v) => void flip(v)} />
    </div>
  );
}
