import { useCallback, useEffect, useState } from 'react';
import { listAutoAddRules, saveAutoAddRule, setAutoAddRuleEnabled, type SavedRule } from '../lib/autoAdd';
import type { AutoAddRule } from '../lib/autoAddMatch';

// おまかせ登録の条件を、条件の画面の外（カレンダー・フォロー中・マイページ）から見る・足す・止める

export function useAutoAddRules(userId: string | undefined) {
  const [rules, setRules] = useState<SavedRule[] | null>(null);
  useEffect(() => {
    if (!userId) { setRules([]); return; }
    let alive = true;
    listAutoAddRules(userId).then((rs) => { if (alive) setRules(rs); }).catch(() => {});
    return () => { alive = false; };
  }, [userId]);

  const add = useCallback(async (rule: AutoAddRule): Promise<SavedRule | null> => {
    if (!userId) return null;
    const saved = await saveAutoAddRule(userId, rule, 'add').catch(() => null);
    if (saved) setRules((rs) => [...(rs ?? []), saved]);
    return saved;
  }, [userId]);

  const setEnabled = useCallback(async (ids: string[], enabled: boolean): Promise<boolean> => {
    const flip = (to: boolean) => setRules((rs) => (rs ?? []).map((r) => (ids.includes(r.id) ? { ...r, enabled: to } : r)));
    flip(enabled);
    const ok = (await Promise.all(ids.map((id) => setAutoAddRuleEnabled(id, enabled).catch(() => false)))).every(Boolean);
    if (!ok) flip(!enabled);
    return ok;
  }, []);

  return { rules, add, setEnabled };
}
