import { applySettingsToCSS, loadCalendarSettings } from '../../contexts/ThemeContext';
import type { SkinId } from '../../design/skins';

// 体験ページの中のアプリ画面の見た目（スキン）。**ここ1か所**で切り替える。
//   theme … 'system'（端末の明るい・暗いに合わせる。アプリの初期設定と同じ）/ 'simple'（明るい）/ 'dark'（暗い）
//   skin  … 外皮。今は 'classic' だけ（src/design/skins.ts の SKIN_IDS）
// 外枠で明るい・暗いを選べるようにするときは、applyGuideLook({ theme }) を呼び直せばよい。

export type GuideLook = { theme: 'system' | 'simple' | 'dark'; skin: SkinId };

export const GUIDE_LOOK: GuideLook = { theme: 'system', skin: 'classic' };

export function applyGuideLook(look: Partial<GuideLook> = {}): void {
  const { theme, skin } = { ...GUIDE_LOOK, ...look };
  // localStorage はメモリだけのもの（memoryStorage.ts）なので、設定は既定の値（何も変えていない人と同じ）
  applySettingsToCSS({ ...loadCalendarSettings(''), theme }, skin);
}
