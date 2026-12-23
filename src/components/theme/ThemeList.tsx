import { useCallback } from 'react';
import { Trash2 } from 'lucide-react';
import { useTheme, resolveTheme } from '../../contexts/ThemeContext';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/ConfirmDialog';
import SpecPreview from './SpecPreview';
import { deleteUserTheme } from '../../lib/userThemes';

// 作ったテーマの札。カスタマイズ画面の「テーマ」の並びに、デフォルトと一緒に並べる。
// AIテーマを作る機能は 2026-12-19 に外した（メンバーと相談）。前に作った人のテーマは、選ぶ・消すだけ残す。

export default function ThemeList() {
  const { settings, userThemes, userThemeId, selectUserTheme, reloadUserThemes } = useTheme();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const dark = resolveTheme(settings.theme) === 'dark';

  const remove = useCallback(async (id: string) => {
    const ok = await confirmDialog({
      title: 'このテーマを削除しますか？',
      message: '元に戻せません。',
      confirmLabel: '削除',
      destructive: true,
    });
    if (!ok) return;
    if (!await deleteUserTheme(id)) { toast('削除できませんでした', 'error'); return; }
    localStorage.removeItem(`fan_theme_tweaks_${id}`);
    await reloadUserThemes();
    toast('削除しました');
  }, [confirmDialog, reloadUserThemes, toast]);

  return (
    <>
      {userThemes.map(t => {
        const on = userThemeId === t.id;
        return (
          <div key={t.id}>
            <button
              onClick={() => selectUserTheme(t.id)}
              aria-pressed={on}
              className={`w-full rounded-xl overflow-hidden border-2 transition-colors ${on ? '' : 'border-subtle'}`}
              style={on ? { borderColor: 'var(--accent-color)' } : undefined}
            >
              <SpecPreview spec={t.spec} dark={dark} />
              <div className="bg-bg-secondary py-1.5">
                <p className="text-xs text-label-primary text-center truncate px-1">{t.spec.name}</p>
              </div>
            </button>
            <div className="flex justify-center gap-3 pt-1">
              <button onClick={() => remove(t.id)} className="text-[11px] text-label-tertiary pressable" aria-label="削除">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}
