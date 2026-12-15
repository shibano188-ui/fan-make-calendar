import { createContext, useContext, useState, useRef, useEffect, useCallback, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { pushAppState } from '../lib/appState';
import { getUserSettings, updateUserSettings } from '../lib/api';
import { accentTokens, getContrastText } from '../lib/color';
import { syncStatusBar } from '../lib/statusbar';
import {
  SKINS, PRESET_SPECS, applySkin, applyThemeSpec, loadSkin, saveSkin, accentForSkin,
  SIGNATURE_ACCENTS, type SkinId,
} from '../design/skins';
import type { ThemeSpec, UserTheme } from '../design/themeSpec';

/** 作りかけのテーマ。画面を移っても消えないよう、ここに置く */
/** 作った版1つぶん。note は「その版にしたときのAIの説明」 */
export type ThemeVersion = { spec: ThemeSpec; note: string };

export type ThemeDraft = {
  spec: ThemeSpec;
  /** 作った順の版。手直しのたびに積む。履歴から選べば前の版に戻れる */
  versions: ThemeVersion[];
  /** 今見ている版（versions の位置）。まだ作っていなければ -1 */
  index: number;
  /** 既にあるテーマを直しているならそのid。null なら新規 */
  editingId: string | null;
  /** 言葉での手直しを使った回数 */
  tweaks: number;
  /** 直前の変更の説明（AIが返す1文） */
  note: string;
  /** 名前を自分で付けたか。付けていたら AI の付ける名前で上書きしない */
  nameLocked: boolean;
};
import { listUserThemes, loadActiveThemeId, saveActiveThemeId } from '../lib/userThemes';
import { usePremium } from '../lib/premium';
import { holdReload } from '../lib/appUpdate';

export type ThemeMode = 'simple' | 'dark' | 'system';
export type FontFamily = 'system' | 'serif' | 'rounded' | 'custom';

/** 'system' を OS 設定に基づいて 'simple' | 'dark' に解決する */
export function resolveTheme(mode: ThemeMode): 'simple' | 'dark' {
  if (mode !== 'system') return mode;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'simple' : 'dark';
}

// プリセットに使用人数は持たせない。以前は 482人 のような**架空の数字**を各テーマに
// 埋め込んでいたが、実体のない人気表示なので消した（実数を出せるのは共有テーマだけ）。
export interface CommunityTheme {
  id: string;
  name: string;
  dark: boolean;
  vars: Record<string, string>;
}

export const COMMUNITY_THEMES: CommunityTheme[] = [
  {
    id: 'sakura',
    name: 'さくらピンク',
    dark: false,
    vars: {
      '--bg-primary': '#fff0f3', '--bg-secondary': '#ffd6e0', '--bg-tertiary': '#fec9d5',
      '--label-primary': '#2a1a1f', '--label-secondary': '#7a4a56', '--label-tertiary': '#b07a88',
      '--border-faint': 'rgba(180,80,100,0.05)', '--border-subtle': 'rgba(180,80,100,0.08)',
      '--border-default': 'rgba(180,80,100,0.15)', '--border-strong': 'rgba(180,80,100,0.30)',
      '--border-selected': 'rgba(180,80,100,0.70)',
      '--separator': 'rgba(180,80,100,0.29)',
      '--fill-primary': 'rgba(180,80,100,0.2)', '--fill-secondary': 'rgba(180,80,100,0.16)',
      '--fill-tertiary': 'rgba(180,80,100,0.12)', '--fill-quaternary': 'rgba(180,80,100,0.08)',
      '--input-text': '#2a1a1f', '--input-placeholder': 'rgba(42,26,31,0.35)', '--input-caret': '#2a1a1f',
      '--color-destructive': '#ff3b30', '--color-success': '#34c759', '--color-warning': '#ff9500',
    },
  },
  {
    id: 'midnight',
    name: 'ミッドナイト',
    dark: true,
    vars: {
      '--bg-primary': '#080c14', '--bg-secondary': '#111827', '--bg-tertiary': '#1a2535',
      '--label-primary': '#c8d8f0', '--label-secondary': '#7890b0', '--label-tertiary': '#4a5a70',
      '--border-faint': 'rgba(100,150,220,0.05)', '--border-subtle': 'rgba(100,150,220,0.08)',
      '--border-default': 'rgba(100,150,220,0.15)', '--border-strong': 'rgba(100,150,220,0.30)',
      '--border-selected': 'rgba(100,150,220,0.70)',
      '--separator': 'rgba(100,150,220,0.29)',
      '--fill-primary': 'rgba(100,150,220,0.2)', '--fill-secondary': 'rgba(100,150,220,0.16)',
      '--fill-tertiary': 'rgba(100,150,220,0.12)', '--fill-quaternary': 'rgba(100,150,220,0.08)',
      '--input-text': '#c8d8f0', '--input-placeholder': 'rgba(200,216,240,0.30)', '--input-caret': '#c8d8f0',
      '--color-destructive': '#ff453a', '--color-success': '#30d158', '--color-warning': '#ffd60a',
    },
  },
  {
    id: 'matcha',
    name: '抹茶グリーン',
    dark: true,
    vars: {
      '--bg-primary': '#1a2614', '--bg-secondary': '#263520', '--bg-tertiary': '#344a28',
      '--label-primary': '#c8e8b0', '--label-secondary': '#7aaa60', '--label-tertiary': '#4a7040',
      '--border-faint': 'rgba(100,180,80,0.05)', '--border-subtle': 'rgba(100,180,80,0.08)',
      '--border-default': 'rgba(100,180,80,0.15)', '--border-strong': 'rgba(100,180,80,0.30)',
      '--border-selected': 'rgba(100,180,80,0.70)',
      '--separator': 'rgba(100,180,80,0.29)',
      '--fill-primary': 'rgba(100,180,80,0.2)', '--fill-secondary': 'rgba(100,180,80,0.16)',
      '--fill-tertiary': 'rgba(100,180,80,0.12)', '--fill-quaternary': 'rgba(100,180,80,0.08)',
      '--input-text': '#c8e8b0', '--input-placeholder': 'rgba(200,232,176,0.30)', '--input-caret': '#c8e8b0',
      '--color-destructive': '#ff453a', '--color-success': '#30d158', '--color-warning': '#ffd60a',
    },
  },
  {
    id: 'ivory',
    name: 'アイボリー',
    dark: false,
    vars: {
      '--bg-primary': '#faf8f2', '--bg-secondary': '#f0ece0', '--bg-tertiary': '#e6e0cc',
      '--label-primary': '#2c2820', '--label-secondary': '#6a6050', '--label-tertiary': '#9a9080',
      '--border-faint': 'rgba(80,60,40,0.05)', '--border-subtle': 'rgba(80,60,40,0.08)',
      '--border-default': 'rgba(80,60,40,0.15)', '--border-strong': 'rgba(80,60,40,0.30)',
      '--border-selected': 'rgba(80,60,40,0.70)',
      '--separator': 'rgba(80,60,40,0.29)',
      '--fill-primary': 'rgba(80,60,40,0.2)', '--fill-secondary': 'rgba(80,60,40,0.16)',
      '--fill-tertiary': 'rgba(80,60,40,0.12)', '--fill-quaternary': 'rgba(80,60,40,0.08)',
      '--input-text': '#2c2820', '--input-placeholder': 'rgba(44,40,32,0.35)', '--input-caret': '#2c2820',
      '--color-destructive': '#ff3b30', '--color-success': '#34c759', '--color-warning': '#ff9500',
    },
  },
  {
    id: 'mahou',
    name: '魔法少女の夢',
    dark: true,
    vars: {
      '--bg-primary': '#1a0d2e', '--bg-secondary': '#2d1448', '--bg-tertiary': '#401a60',
      '--label-primary': '#f0c0f8', '--label-secondary': '#b080c8', '--label-tertiary': '#6840a0',
      '--border-faint': 'rgba(200,100,240,0.05)', '--border-subtle': 'rgba(200,100,240,0.08)',
      '--border-default': 'rgba(200,100,240,0.15)', '--border-strong': 'rgba(200,100,240,0.30)',
      '--border-selected': 'rgba(200,100,240,0.70)',
      '--separator': 'rgba(200,100,240,0.29)',
      '--fill-primary': 'rgba(200,100,240,0.2)', '--fill-secondary': 'rgba(200,100,240,0.16)',
      '--fill-tertiary': 'rgba(200,100,240,0.12)', '--fill-quaternary': 'rgba(200,100,240,0.08)',
      '--input-text': '#f0c0f8', '--input-placeholder': 'rgba(240,192,248,0.30)', '--input-caret': '#f0c0f8',
      '--color-destructive': '#ff453a', '--color-success': '#30d158', '--color-warning': '#ffd60a',
    },
  },
  {
    id: 'neon',
    name: 'ネオン街',
    dark: true,
    vars: {
      '--bg-primary': '#0a0a12', '--bg-secondary': '#12121e', '--bg-tertiary': '#1a1a2e',
      '--label-primary': '#d0e8ff', '--label-secondary': '#5080b0', '--label-tertiary': '#304060',
      '--border-faint': 'rgba(80,160,255,0.05)', '--border-subtle': 'rgba(80,160,255,0.08)',
      '--border-default': 'rgba(80,160,255,0.15)', '--border-strong': 'rgba(80,160,255,0.30)',
      '--border-selected': 'rgba(80,160,255,0.70)',
      '--separator': 'rgba(80,160,255,0.29)',
      '--fill-primary': 'rgba(80,160,255,0.2)', '--fill-secondary': 'rgba(80,160,255,0.16)',
      '--fill-tertiary': 'rgba(80,160,255,0.12)', '--fill-quaternary': 'rgba(80,160,255,0.08)',
      '--input-text': '#d0e8ff', '--input-placeholder': 'rgba(208,232,255,0.25)', '--input-caret': '#d0e8ff',
      '--color-destructive': '#ff453a', '--color-success': '#30d158', '--color-warning': '#ffd60a',
    },
  },
  {
    id: 'autumn',
    name: '秋の情景',
    dark: true,
    vars: {
      '--bg-primary': '#1e1208', '--bg-secondary': '#2e1c0c', '--bg-tertiary': '#3e2610',
      '--label-primary': '#f8e0b0', '--label-secondary': '#c09060', '--label-tertiary': '#806040',
      '--border-faint': 'rgba(220,140,40,0.05)', '--border-subtle': 'rgba(220,140,40,0.08)',
      '--border-default': 'rgba(220,140,40,0.15)', '--border-strong': 'rgba(220,140,40,0.30)',
      '--border-selected': 'rgba(220,140,40,0.70)',
      '--separator': 'rgba(220,140,40,0.29)',
      '--fill-primary': 'rgba(220,140,40,0.2)', '--fill-secondary': 'rgba(220,140,40,0.16)',
      '--fill-tertiary': 'rgba(220,140,40,0.12)', '--fill-quaternary': 'rgba(220,140,40,0.08)',
      '--input-text': '#f8e0b0', '--input-placeholder': 'rgba(248,224,176,0.30)', '--input-caret': '#f8e0b0',
      '--color-destructive': '#ff453a', '--color-success': '#30d158', '--color-warning': '#ffd60a',
    },
  },
];

export interface UserSettings {
  theme: ThemeMode;
  font: FontFamily;
  accentColor: string;
  backgroundImageUrl: string;
  bgImageOffsetX: number;
  bgImageOffsetY: number;
  customFontUrl: string;
  customFontName: string;
  communityThemeId: string;
  calWeekday: string;
  calSaturday: string;
  calSunday: string;
  calOtherMonth: string;
  calGridColor: string;
}

const DEFAULT_SETTINGS: UserSettings = {
  theme: 'system',
  font: 'system',
  accentColor: '#FBBF00',
  backgroundImageUrl: '',
  bgImageOffsetX: 50,
  bgImageOffsetY: 50,
  customFontUrl: '',
  customFontName: '',
  communityThemeId: '',
  calWeekday: '',
  calSaturday: '',
  calSunday: '',
  calOtherMonth: '',
  calGridColor: '',
};

const ACCENT_COLORS = ['#2C2C2A', '#888780', '#D85A30', '#1D9E75', '#378ADD', '#D4537E'] as const;
export { ACCENT_COLORS };

export const THEME_VARS: Record<'simple' | 'dark', Record<string, string>> = {
  dark: {
    '--bg-primary':        '#0e0e10',
    '--bg-secondary':      '#1c1c1e',
    '--bg-tertiary':       '#2c2c2e',
    '--label-primary':     '#ffffff',
    '--label-secondary':   'rgba(235,235,245,0.6)',
    '--label-tertiary':    'rgba(235,235,245,0.3)',
    '--border-faint':      'rgba(255,255,255,0.05)',
    '--border-subtle':     'rgba(255,255,255,0.08)',
    '--border-default':    'rgba(255,255,255,0.15)',
    '--border-strong':     'rgba(255,255,255,0.30)',
    '--border-selected':   'rgba(255,255,255,0.60)',
    '--separator':         'rgba(84,84,88,0.65)',
    '--fill-primary':      'rgba(120,120,128,0.36)',
    '--fill-secondary':    'rgba(120,120,128,0.32)',
    '--fill-tertiary':     'rgba(118,118,128,0.24)',
    '--fill-quaternary':   'rgba(118,118,128,0.18)',
    '--input-text':        '#ffffff',
    '--input-placeholder': 'rgba(255,255,255,0.25)',
    '--input-caret':       '#ffffff',
    '--color-destructive': '#ff453a',
    '--color-success':     '#30d158',
    '--color-warning':     '#ffd60a',
  },
  // 2026-11-07 デザインの一新: 地は白、まとまり（入力欄・一覧のかたまり）はごく薄い灰色にする（前は灰色の地に白いカード）
  simple: {
    '--bg-primary':        '#ffffff',
    '--bg-secondary':      '#f4f4f6',
    '--bg-tertiary':       '#e8e8ed',
    '--label-primary':     '#000000',
    '--label-secondary':   'rgba(60,60,67,0.6)',
    '--label-tertiary':    'rgba(60,60,67,0.3)',
    '--border-faint':      'rgba(0,0,0,0.05)',
    '--border-subtle':     'rgba(0,0,0,0.08)',
    '--border-default':    'rgba(0,0,0,0.15)',
    '--border-strong':     'rgba(0,0,0,0.30)',
    '--border-selected':   'rgba(0,0,0,0.60)',
    '--separator':         'rgba(60,60,67,0.17)',
    '--fill-primary':      'rgba(120,120,128,0.2)',
    '--fill-secondary':    'rgba(120,120,128,0.16)',
    '--fill-tertiary':     'rgba(118,118,128,0.12)',
    '--fill-quaternary':   'rgba(118,118,128,0.08)',
    '--input-text':        '#000000',
    '--input-placeholder': 'rgba(0,0,0,0.30)',
    '--input-caret':       '#000000',
    '--color-destructive': '#ff3b30',
    '--color-success':     '#34c759',
    '--color-warning':     '#ff9500',
  },
};

// カレンダーごとのストレージキー（workId='' はグローバルデフォルト）
function storageKey(workId: string): string {
  return workId ? `cal_settings_${workId}` : 'user_settings';
}

function loadSettings(workId: string): UserSettings {
  try {
    const raw = localStorage.getItem(storageKey(workId));
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) as Partial<UserSettings> };
    // 未設定カレンダーはグローバルデフォルトを引き継ぐ
    if (workId) {
      const globalRaw = localStorage.getItem('user_settings');
      if (globalRaw) return { ...DEFAULT_SETTINGS, ...JSON.parse(globalRaw) as Partial<UserSettings> };
    }
  } catch {}
  return DEFAULT_SETTINGS;
}

function saveSettings(workId: string, s: UserSettings) {
  try {
    localStorage.setItem(storageKey(workId), JSON.stringify(s));
  } catch (e) {
    // 背景画像は data URL で入るので容量超過があり得る。ここで投げると
    // setSettings の中なのでアプリごと白画面になる（保存できなくても表示は続ける）
    console.error('設定を保存できませんでした', e);
  }
}

// ── 作品ごとのカレンダーの見た目 ──
// カスタマイズ画面のタブ（デフォルト／作品…）で設定するもの。デフォルトの上に、
// 設定した項目だけを重ねる。保存は1つのオブジェクトにまとめ、アカウントにも同期する
// （fan_work_settings / user_app_state.work_settings）。効くのはカレンダーの画面だけ。
const WORK_LOOKS_KEY = 'fan_work_settings';
/** 作品ごとに持てる項目（ここに無いものはデフォルトのまま） */
export type WorkLook = Partial<Pick<UserSettings,
  'accentColor' | 'backgroundImageUrl' | 'bgImageOffsetX' | 'bgImageOffsetY' |
  'calWeekday' | 'calSaturday' | 'calSunday' | 'calOtherMonth' | 'calGridColor' | 'theme'>>;

export function loadWorkLooks(): Record<string, WorkLook> {
  try {
    const raw = localStorage.getItem(WORK_LOOKS_KEY);
    const v = raw ? JSON.parse(raw) as Record<string, WorkLook> : null;
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

function saveWorkLooks(map: Record<string, WorkLook>): void {
  try { localStorage.setItem(WORK_LOOKS_KEY, JSON.stringify(map)); }
  catch (e) { console.error('作品ごとの見た目を保存できませんでした', e); }
}

/** デフォルトの上に作品の設定を重ねた実効値 */
export function mergeWorkLook(base: UserSettings, look: WorkLook | undefined): UserSettings {
  return look ? { ...base, ...look } : base;
}

// ウィジェットページなど ThemeProvider 外で使用するユーティリティ
export function loadCalendarSettings(workId: string): UserSettings {
  return mergeWorkLook(loadSettings(workId), workId ? loadWorkLooks()[workId] : undefined);
}

// カレンダーのフォントスタックを返す
function fontStack(settings: UserSettings): string {
  if (settings.font === 'serif') return '"Hiragino Mincho ProN", "Yu Mincho", serif';
  if (settings.font === 'rounded') return '"Hiragino Maru Gothic ProN", "M PLUS Rounded 1c", sans-serif';
  if (settings.font === 'custom' && settings.customFontName) return `"${settings.customFontName}", sans-serif`;
  return '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
}

// テーマ変数の適用 + data-theme / theme-color / ステータスバー同期（共通処理）
// 外皮(skin)は色の上に「形・書体・質感」を重ねる層。コミュニティテーマを
// 選んでいるときは色は使う人のものを優先し、外皮は色を上書きしない。
function applyThemeVars(settings: UserSettings, skin: SkinId, userSpec?: ThemeSpec | null) {
  const root = document.documentElement;
  const communityTheme = settings.communityThemeId
    ? COMMUNITY_THEMES.find(t => t.id === settings.communityThemeId)
    : null;
  const resolved = resolveTheme(settings.theme);
  const vars = communityTheme ? communityTheme.vars : THEME_VARS[resolved];
  Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));

  const isDark = communityTheme ? communityTheme.dark : resolved === 'dark';
  root.dataset.theme = isDark ? 'dark' : 'light';

  // テーマを重ねる（部品の属性・書体の読み込み・色の上書き）。
  // 生成テーマは色を「7色＋階段」から作るので、手の表を持たない経路を通る
  if (userSpec) {
    root.dataset.skin = 'custom';
    applyThemeSpec(userSpec, isDark, !!communityTheme);
  } else {
    applySkin(skin, isDark, !!communityTheme);
  }

  // 背景画像を選んでいる人からは、テーマの質感（点格子・網点）を取り下げる。
  // 画像の上に点を重ねると両方とも汚れて見える。**使う人が置いた画像のほうが強い**
  // （テーマ側の値は書き換えない。ここで属性だけ切る）
  if (settings.backgroundImageUrl) root.setAttribute('data-texture', 'none');

  // ブラウザクローム・ネイティブステータスバーをテーマに追従させる。
  // テーマが地の色を上書きしているときはそちらを見る
  const activeSpec = userSpec ?? SKINS[skin].spec;
  const skinVars = communityTheme ? null : SKINS[skin].vars;
  const skinBg = communityTheme ? undefined
    : userSpec ? (isDark ? userSpec.dark.bg : userSpec.light.bg)
    : skinVars ? (isDark ? skinVars.dark : skinVars.light)['--bg-primary']
    : undefined;
  const bgPrimary = skinBg ?? vars['--bg-primary'] ?? (isDark ? '#0e0e10' : '#f2f2f7');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bgPrimary);
  // ステータスバーのアイコンは「テーマが暗いか」ではなく、**バーの裏に実際に出ている色**で決める。
  // SURGE は上部の帯がアクセント色（黄）なので、暗いテーマのまま白アイコンにすると読めない
  // （実機で確認済み。Android 15 は setBackgroundColor が効かず、裏のアプリの色がそのまま見える）。
  const statusColor = activeSpec.statusBar === 'accent' ? settings.accentColor : bgPrimary;
  syncStatusBar(getContrastText(statusColor) === '#ffffff', statusColor);
}

// アクセントカラー + 派生トークンの適用（共通処理）
function applyAccentVars(accentColor: string) {
  const root = document.documentElement;
  root.style.setProperty('--accent-color', accentColor);
  const { on, textDark, textLight } = accentTokens(accentColor);
  root.style.setProperty('--accent-on', on);
  root.style.setProperty('--accent-text-dark', textDark);
  root.style.setProperty('--accent-text-light', textLight);
}

// ウィジェットページが設定をCSSに反映するためのユーティリティ
// （ThemeProvider の外で描かれるので、外皮は localStorage から直接読む）
export function applySettingsToCSS(settings: UserSettings, skin: SkinId = loadSkin()) {
  const root = document.documentElement;

  // テーマカラー
  applyThemeVars(settings, skin);

  // アクセントカラー
  applyAccentVars(settings.accentColor);

  // 背景画像
  if (settings.backgroundImageUrl) {
    root.style.setProperty('--bg-image', `url(${settings.backgroundImageUrl})`);
  } else {
    root.style.removeProperty('--bg-image');
  }

  // フォント（CSS変数のみ。body全体には適用しない）
  root.style.setProperty('--font-family', fontStack(settings));

  // カスタムフォントの @font-face 登録
  if (settings.font === 'custom' && settings.customFontUrl && settings.customFontName) {
    const existing = document.getElementById('custom-font-style');
    if (existing) existing.remove();
    const style = document.createElement('style');
    style.id = 'custom-font-style';
    style.textContent = `@font-face { font-family: "${settings.customFontName}"; src: url("${settings.customFontUrl}"); }`;
    document.head.appendChild(style);
  }

  // カレンダー文字色
  const calVars: [string, string][] = [
    ['--cal-weekday-color',    settings.calWeekday],
    ['--cal-saturday-color',   settings.calSaturday],
    ['--cal-sunday-color',     settings.calSunday],
    ['--cal-other-month-color', settings.calOtherMonth],
  ];
  for (const [varName, value] of calVars) {
    if (value) root.style.setProperty(varName, value);
    else root.style.removeProperty(varName);
  }

  // グリッド線の色（常に設定 → フォールバック色を保証）
  root.style.setProperty('--cal-grid-color', settings.calGridColor || 'rgba(128,128,128,0.15)');
}

interface ThemeContextValue {
  settings: UserSettings;
  updateSettings: (patch: Partial<UserSettings>) => void;
  currentWorkId: string;
  setCurrentCalendar: (workId: string) => void;
  calFontFamily: string;
  /** 見た目のテーマ（部品の組）。明るさ・アクセント色とは独立した層 */
  skin: SkinId;
  setSkin: (id: SkinId) => void;
  /** 使う人が作ったテーマ。空なら1つも作っていない */
  userThemes: UserTheme[];
  /** userThemes を一度でも読み終えたか（読む前の「0個」を「作っていない」と取り違えないため） */
  userThemesLoaded: boolean;
  /** 今選んでいる生成テーマのid。null ならプリセット（skin）を使っている */
  userThemeId: string | null;
  /** 今効いている設定表（プリセットでも生成テーマでも同じ型） */
  activeSpec: ThemeSpec;
  /** 実際に画面に当たっているアクセント色（テーマの色か、自分で選んだ色か） */
  appliedAccent: string;
  selectUserTheme: (id: string | null) => void;
  /**
   * 下書き。保存する前のテーマを**アプリ全体に当てて見せる**ための一時の層。
   *
   * 作っている途中の状態（版の積み重ね・手直しの回数）まで持たせているのは、
   * **作りながら他のタブを見に行って戻ってこられるようにするため**。
   * 画面の中に置くと、移動した時点で「元に戻す」も編集中のテーマも消える。
   * 保存はしない（再起動すると消える）。
   */
  draft: ThemeDraft | null;
  setDraft: (d: ThemeDraft | null) => void;
  /** 保存・削除のあとに一覧を取り直す */
  reloadUserThemes: () => Promise<UserTheme[]>;

  // ── 作品ごとのカレンダーの見た目 ──
  /** 今カレンダーに使う見た目。'' はデフォルト */
  lookWorkId: string;
  setLookWorkId: (workId: string) => void;
  /** 作品ごとの上書き（設定した項目だけ入っている） */
  workLooks: Record<string, WorkLook>;
  /** この画面で作品の見た目を効かせるか（カレンダーとカスタマイズだけ true にする） */
  setLookActive: (on: boolean) => void;
  /** その作品の上書きを全部消してデフォルトに戻す */
  resetWorkLook: (workId: string) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  // 起動時に最後に開いていたカレンダーの設定を読み込む
  const [currentWorkId, setCurrentWorkId] = useState<string>(() =>
    localStorage.getItem('last_calendar_workId') ?? ''
  );
  const currentWorkIdRef = useRef(currentWorkId);

  const [settings, setSettings] = useState<UserSettings>(() =>
    loadSettings(localStorage.getItem('last_calendar_workId') ?? '')
  );

  // 外皮。保存先は localStorage のみ（本番の user_settings スキーマに触らない）
  const [skin, setSkinState] = useState<SkinId>(() => loadSkin());

  // 作品ごとのカレンダーの見た目。選んでいる作品は端末に覚える（設定の中身はアカウント同期）
  const [workLooks, setWorkLooks] = useState<Record<string, WorkLook>>(() => loadWorkLooks());
  const [lookWorkId, setLookWorkIdState] = useState<string>(() => {
    try { return localStorage.getItem('fan_look_work_id') ?? ''; } catch { return ''; }
  });
  const lookWorkIdRef = useRef(lookWorkId);
  lookWorkIdRef.current = lookWorkId;
  // 効かせるのはカレンダーの画面と、設定中のカスタマイズ画面だけ
  const [lookActive, setLookActive] = useState(false);

  // 生成テーマ。選択は端末に、中身はサーバー（user_themes）に置く
  const [userThemes, setUserThemes] = useState<UserTheme[]>([]);
  const [userThemesLoaded, setUserThemesLoaded] = useState(false);
  const [userThemeId, setUserThemeId] = useState<string | null>(() => loadActiveThemeId());

  // 一覧の最新値。**保存した直後に selectUserTheme を呼ぶと、state はまだ古い**ので
  // （同じ処理の中では再レンダリング前）、色を拾えずアクセントが前のままになる。
  // そこを埋めるための参照。
  const userThemesRef = useRef<UserTheme[]>([]);

  // 保存前の下書き。**あるときは何より優先して当てる**（見ながら直せるようにするため）
  const [draft, setDraft] = useState<ThemeDraft | null>(null);
  const draftSpec = draft?.spec ?? null;
  // 作りかけ（保存前）のテーマはメモリにしか無い。新しい版への切り替えで読み込み直されると消える。
  // 無料の人は「最初の1回」を作った印だけ残って、もう作れなくなる（2026-12-17）。作りかけがある間は読み込み直さない
  const hasDraft = !!draft;
  useEffect(() => { if (!hasDraft) return; return holdReload(); }, [hasDraft]);

  const activeUserTheme = userThemeId ? userThemes.find(t => t.id === userThemeId) ?? null : null;
  const activeSpec: ThemeSpec = draftSpec ?? activeUserTheme?.spec ?? PRESET_SPECS[skin];

  const reloadUserThemes = useCallback(async () => {
    const list = await listUserThemes();
    userThemesRef.current = list;
    setUserThemes(list);
    setUserThemesLoaded(true);
    // 消されたテーマを選んだままにしない（形だけ残って混ざる）
    setUserThemeId(prev => {
      if (prev && !list.some(t => t.id === prev)) { saveActiveThemeId(null); return null; }   // 消されたテーマは外す
      return prev;
    });
    return list;
  }, []);

  useEffect(() => {
    if (!user) return;
    reloadUserThemes().catch(console.error);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * 今のアクセント色が「テーマから来たもの」か「使う人が自分で選んだもの」か。
   *
   * **使う人が明示的に指定したものは、テーマより強い。**
   * テーマは既定値の供給元であって、他の設定値を書き換えない——という原則を、
   * アクセントについてはここ1か所で判定する（プレビューも保存もこれを見る）。
   */
  const accentIsAuto = useCallback((accent: string) => (
    SIGNATURE_ACCENTS.includes(accent.toUpperCase())
    || userThemes.some(t => t.spec.accent.toLowerCase() === accent.toLowerCase())
  ), [userThemes]);

  const followAccent = useCallback((nextAccent: string) => {
    setSettings(prev => {
      if (!accentIsAuto(prev.accentColor)) return prev;
      if (nextAccent.toLowerCase() === prev.accentColor.toLowerCase()) return prev;
      const next = { ...prev, accentColor: nextAccent };
      saveSettings(currentWorkIdRef.current, next);
      return next;
    });
  }, [accentIsAuto]);

  const selectUserTheme = useCallback((id: string | null) => {
    saveActiveThemeId(id);
    setUserThemeId(id);
    const list = userThemesRef.current.length ? userThemesRef.current : userThemes;
    const spec = id ? list.find(t => t.id === id)?.spec : null;
    if (spec) followAccent(spec.accent);
  }, [userThemes, followAccent]);

  const setSkin = useCallback((id: SkinId) => {
    saveSkin(id);
    setSkinState(id);
    // プリセットを選んだら生成テーマの選択は外す（両方は効かせられない）
    saveActiveThemeId(null);
    setUserThemeId(null);
    // アクセントが「テーマから来た色」なら外皮の色に戻す（生成テーマの色が残らないように）。
    // 自分で選んだ色は変えない。accentForSkin は署名色しか見ないので、
    // 生成テーマの色を使っていた人がデフォルトに戻してもその色のままだった。
    // サーバーへは同期しない（外皮の切り替えで本番の設定を書き換えないため）。
    setSettings((prev) => {
      const nextAccent = accentIsAuto(prev.accentColor) ? SKINS[id].accent : prev.accentColor;
      if (nextAccent === prev.accentColor) return prev;
      const next = { ...prev, accentColor: nextAccent };
      saveSettings(currentWorkIdRef.current, next);
      return next;
    });
  }, [accentIsAuto]);

  // カレンダー切り替え（Calendar ページから呼ばれる）
  const setCurrentCalendar = useCallback((workId: string) => {
    if (workId === currentWorkIdRef.current) return;
    currentWorkIdRef.current = workId;
    localStorage.setItem('last_calendar_workId', workId);
    setCurrentWorkId(workId);
    setSettings(loadSettings(workId));
  }, []);

  // 設定更新（現在のカレンダーのストレージキーに保存）
  const setLookWorkId = useCallback((workId: string) => {
    setLookWorkIdState(workId);
    lookWorkIdRef.current = workId;
    try {
      if (workId) localStorage.setItem('fan_look_work_id', workId);
      else localStorage.removeItem('fan_look_work_id');
    } catch { /* 覚えられなくても表示は続く */ }
  }, []);

  const resetWorkLook = useCallback((workId: string) => {
    if (!workId) return;
    setWorkLooks(prev => {
      const next = { ...prev };
      delete next[workId];
      saveWorkLooks(next);
      pushAppState('work_settings', next);
      return next;
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    // 作品のタブを選んでいる間は、その作品の上書きとして保存する（デフォルトは触らない）
    if (lookWorkIdRef.current) {
      const workId = lookWorkIdRef.current;
      setWorkLooks(prev => {
        const next = { ...prev, [workId]: { ...prev[workId], ...patch } as WorkLook };
        saveWorkLooks(next);
        pushAppState('work_settings', next);
        return next;
      });
      return;
    }
    setSettings(prev => {
      const next = { ...prev, ...patch };
      saveSettings(currentWorkIdRef.current, next);
      // グローバル設定のみ Supabase に同期
      if (user && !currentWorkIdRef.current) {
        updateUserSettings(user.id, {
          theme: next.theme,
          font: next.font,
          accentColor: next.accentColor,
        }).catch(console.error);
      }
      return next;
    });
  }, [user]);

  // 起動時にグローバルデフォルトを Supabase から復元
  useEffect(() => {
    if (!user) return;
    getUserSettings(user.id).then(db => {
      if (!db) return;
      // グローバルデフォルト（cal_settings_ なし）のみ更新
      const globalRaw = localStorage.getItem('user_settings');
      const globalSettings = globalRaw
        ? { ...DEFAULT_SETTINGS, ...JSON.parse(globalRaw) as Partial<UserSettings> }
        : DEFAULT_SETTINGS;
      const next = {
        ...globalSettings,
        ...(db.theme      && { theme:       db.theme      as ThemeMode }),
        ...(db.font       && { font:        db.font       as FontFamily }),
        ...(db.accentColor && { accentColor: db.accentColor }),
      };
      // 外皮を切り替えると署名色（黄→橙など）もローカルで変わるが、その色はサーバーへ同期しない。
      // ここで DB の古い署名色をそのまま戻すと、翌起動で外皮と色がちぐはぐになる。
      // 署名色のときだけ今の外皮の色に寄せ、**自分で選んだ色は DB の値を尊重する**。
      next.accentColor = accentForSkin(loadSkin(), next.accentColor);
      saveSettings('', next);
      // カレンダー未選択時のみ現在の表示に反映
      if (!currentWorkIdRef.current) {
        setSettings(next);
      }
    }).catch(console.error);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // カレンダー（とカスタマイズ）では、選んでいる作品の上書きを重ねた値を使う。
  // ほかの画面はデフォルトのまま＝作品の見た目はカレンダーの中だけで効く。
  const merged = lookActive && lookWorkId
    ? mergeWorkLook(settings, workLooks[lookWorkId])
    : settings;
  // 背景画像・カレンダーの文字色はプレミアム（2026-12-05 柴野・今いる人も）。無料の人は当てない。
  // 保存した値は消さない（加入すればそのまま戻る）。カスタマイズの画面も既定の値で見える
  const premium = usePremium();
  const effective = premium ? merged : {
    ...merged,
    backgroundImageUrl: '', bgImageOffsetX: 50, bgImageOffsetY: 50,
    calWeekday: '', calSaturday: '', calSunday: '', calOtherMonth: '', calGridColor: '',
  };

  // テーマカラーを CSS 変数に反映（theme='system' のときは OS 設定変更にも追従）
  useEffect(() => {
    applyThemeVars(effective, skin, draftSpec ?? activeUserTheme?.spec ?? null);
    if (effective.theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeVars(effective, skin, draftSpec ?? activeUserTheme?.spec ?? null);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
    // activeUserTheme は中身が変われば適用し直す（手直しの結果を即反映するため）
  }, [effective.theme, effective.communityThemeId, skin, activeUserTheme, draftSpec]); // eslint-disable-line react-hooks/exhaustive-deps

  // 実際に画面に当たっているアクセント色。テーマを選んでいて、自分で色を選んでいなければ
  // テーマの色が当たる。設定画面の選択表示もこれを見ないと、見た目と印が食い違う
  const themeAccent = draftSpec?.accent ?? activeUserTheme?.spec.accent;
  const appliedAccent = themeAccent && accentIsAuto(effective.accentColor)
    ? themeAccent
    : effective.accentColor;

  // アクセントカラー + 派生トークンを CSS 変数に反映
  useEffect(() => {
    // テーマのアクセントは**当てるときに毎回テーマから引く**。
    // 保存した値に頼ると、あとから走る「設定をサーバーから復元」に上書きされて
    // 「水色のテーマなのにアクセントだけ前の色」という状態が残る（実際に起きた）。
    // ただし**自分で色を選んでいる人のものは奪わない**。
    applyAccentVars(appliedAccent);
  }, [appliedAccent]);

  // カレンダー文字色・グリッド線色を CSS 変数に反映
  useEffect(() => {
    const root = document.documentElement;
    const calVars: [string, string][] = [
      ['--cal-weekday-color',     effective.calWeekday],
      ['--cal-saturday-color',    effective.calSaturday],
      ['--cal-sunday-color',      effective.calSunday],
      ['--cal-other-month-color', effective.calOtherMonth],
    ];
    for (const [varName, value] of calVars) {
      if (value) root.style.setProperty(varName, value);
      else root.style.removeProperty(varName);
    }
    root.style.setProperty('--cal-grid-color', effective.calGridColor || 'rgba(128,128,128,0.15)');
  }, [effective.calWeekday, effective.calSaturday, effective.calSunday, effective.calOtherMonth, effective.calGridColor]);

  // フォントを CSS 変数に反映（body全体に適用）
  useEffect(() => {
    document.documentElement.style.setProperty('--font-family', fontStack(effective));
    if (effective.font === 'custom' && effective.customFontUrl && effective.customFontName) {
      const existing = document.getElementById('custom-font-style');
      if (existing) existing.remove();
      const style = document.createElement('style');
      style.id = 'custom-font-style';
      style.textContent = `@font-face { font-family: "${effective.customFontName}"; src: url("${effective.customFontUrl}"); }`;
      document.head.appendChild(style);
    }
  }, [effective.font, effective.customFontUrl, effective.customFontName]);

  // 背景画像を CSS 変数に反映
  useEffect(() => {
    const root = document.documentElement;
    if (effective.backgroundImageUrl) {
      root.style.setProperty('--bg-image', `url(${effective.backgroundImageUrl})`);
    } else {
      root.style.removeProperty('--bg-image');
    }
  }, [effective.backgroundImageUrl]);

  const calFontFamily = fontStack(effective);

  return (
    <ThemeContext.Provider value={{
      settings: effective, updateSettings, currentWorkId, setCurrentCalendar, calFontFamily,
      skin, setSkin, userThemes, userThemesLoaded, userThemeId, activeSpec, appliedAccent, selectUserTheme, reloadUserThemes,
      draft, setDraft,
      lookWorkId, setLookWorkId, workLooks, setLookActive, resetWorkLook,
    }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
