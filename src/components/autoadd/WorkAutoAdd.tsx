import { useNavigate } from 'react-router-dom';
import Toggle from '../ui/Toggle';
import { useToast } from '../ui/Toast';
import { haptic } from '../../lib/haptics';
import { EMPTY_RULE, saveAutoAddDraft, type SavedRule } from '../../lib/autoAdd';
import type { AutoAddRule } from '../../lib/autoAddMatch';
import { usePremiumGate } from '../../hooks/usePremiumGate';

// 作品ごとの「新しい予定を自動で入れる」（フォロー中の画面と、おまかせ登録のはじめの画面・2026-12-16）。
// 押すだけなら作品の予定ぜんぶ。アクスタだけ、のように絞っているときは、その中身を出す

export default function WorkAutoAdd({ workId, rules, add, setEnabled, label }: {
  workId: string;
  rules: SavedRule[] | null;
  add: (rule: AutoAddRule) => Promise<SavedRule | null>;
  setEnabled: (ids: string[], enabled: boolean) => Promise<boolean>;
  /** 左の文。省くと「新しい予定を自動で入れる」 */
  label?: React.ReactNode;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const gate = usePremiumGate();
  const mine = (rules ?? []).filter((r) => r.rule.workId === workId);
  const active = mine.filter((r) => r.enabled);
  const narrow = active.length && active.every((r) => r.rule.categories.length || r.rule.keywords.length || r.rule.kind)
    ? [...new Set(active.flatMap((r) => [...r.rule.keywords, ...(r.rule.categories.length ? r.rule.categories : [r.rule.kind === 'goods' ? 'グッズ' : r.rule.kind === 'event' ? 'イベント' : ''])]))].filter(Boolean).join('・')
    : '';
  const flip = async (on: boolean) => {
    haptic.select();
    if (on) {
      const rule = { ...EMPTY_RULE, workId };
      saveAutoAddDraft(rule);               // 案内から戻ったら、この条件の続きから
      if (await gate('autoAdd')) {
        if (!window.location.pathname.startsWith('/premium')) saveAutoAddDraft(null);   // 案内へ行かなかった
        return;
      }
      saveAutoAddDraft(null);
      const ok = mine.length ? await setEnabled(mine.map((r) => r.id), true) : !!(await add(rule));
      if (!ok) toast('変更できませんでした。時間をおいてお試しください', 'error');
    } else if (!(await setEnabled(active.map((r) => r.id), false))) toast('変更できませんでした。時間をおいてお試しください', 'error');
  };
  return (
    <div className="flex items-center gap-3 min-h-[40px]">
      <div className="flex-1 min-w-0 text-[13px] text-label-secondary">
        {label ?? '新しい予定を自動で入れる'}
        {narrow && <button onClick={() => { haptic.select(); navigate('/auto-add'); }} className="pressable block max-w-full truncate text-[13px] font-bold text-label-primary">{narrow}だけ</button>}
      </div>
      <Toggle checked={active.length > 0} disabled={!rules} onChange={(v) => void flip(v)} />
    </div>
  );
}
