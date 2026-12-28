import type { CardStyle } from './types';

// 色の組。前の4つが落ち着いた組、後ろの4つが鮮やかな組（2026-12-28 柴野「ゴテゴテにしすぎず、ニュートラルさも」）。
// 画面（色の丸）でも使うので、絵を作る部品とは別のファイルにしてある

/** 荷札: p=紙・a=大きな字の版・b=細かい字の版・c=差し色（札の輪と丸い判だけ。無ければ a と b で刷る） */
export type NifudaInk = { id: string; name: string; p: string; a: string; b: string; c?: string; dark?: boolean };
export const NIFUDA_INKS: NifudaInk[] = [
  { id: 'kinari', name: 'きなり', p: '#f6f1e6', a: '#c9bfae', b: '#2c2a28', c: '#c8452e' },
  { id: 'ai', name: 'あい', p: '#f6f1e6', a: '#a9bfd6', b: '#1f3558' },
  { id: 'shiro', name: 'しろ', p: '#fafaf8', a: '#cbced1', b: '#1d1e20' },
  { id: 'suna', name: 'すな', p: '#f4efe4', a: '#dcb27a', b: '#2e2b2d' },
  { id: 'sango', name: 'さんご', p: '#faf6ea', a: '#ff6f7d', b: '#2f4fa3' },
  { id: 'fuji', name: 'ふじ', p: '#f9f6ef', a: '#bba6f2', b: '#c8372d' },
  { id: 'hakka', name: 'はっか', p: '#fcf5f0', a: '#7ed8c4', b: '#c62f4c' },
  { id: 'yoru', name: 'よる', p: '#1f2547', a: '#e8604f', b: '#efe3c4', dark: true },
];
/** 特大: p=紙・k=主役・s=小さい字 */
export type TokudaiInk = { id: string; name: string; p: string; k: string; s: string };
export const TOKUDAI_INKS: TokudaiInk[] = [
  { id: 'kinari', name: 'きなり', p: '#f3eee2', k: '#2a2826', s: '#b9472f' },
  { id: 'ai', name: 'あい', p: '#f3eee2', k: '#23406f', s: '#23406f' },
  { id: 'shiro', name: 'しろ', p: '#f5f5f3', k: '#1b1b1d', s: '#7b7f84' },
  { id: 'matsu', name: 'まつ', p: '#dcd8cc', k: '#2f5145', s: '#2b2a27' },
  { id: 'yuyake', name: 'ゆうやけ', p: '#cbb9ff', k: '#f23a1d', s: '#2b0b3a' },
  { id: 'suika', name: 'すいか', p: '#a9e5cd', k: '#f0482a', s: '#0b3a30' },
  { id: 'sumire', name: 'すみれ', p: '#ffefd2', k: '#8a64f0', s: '#2b0b3a' },
  { id: 'hoshi', name: 'ほしぞら', p: '#14224f', k: '#86c5ff', s: '#fff1d6' },
];
export const STYLE_NAME: Record<CardStyle, string> = { nifuda: '荷札', tokudai: '特大' };

/** 色の丸に使う2色。[紙, 主役] */
export function swatches(style: CardStyle): { id: string; name: string; paper: string; main: string; ink: string }[] {
  return style === 'nifuda' ? NIFUDA_INKS.map((i) => ({ id: i.id, name: i.name, paper: i.p, main: i.a, ink: i.b })) : TOKUDAI_INKS.map((i) => ({ id: i.id, name: i.name, paper: i.p, main: i.k, ink: i.s }));
}
/** 刷り方を変えた時に、同じ名前の組が無ければ最初の組 */
export const inkIndex = (style: CardStyle, id: string): number => Math.max(0, (style === 'nifuda' ? NIFUDA_INKS : TOKUDAI_INKS).findIndex((i) => i.id === id));
