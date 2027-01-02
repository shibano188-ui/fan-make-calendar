import type { CSSProperties, ReactNode } from 'react';
import { openExternal } from '../lib/openExternal';

// 規約などのページ。iOS は画面を同梱しているので、<a href> だと WebView ごと移って戻れなくなる。
// アプリの中のブラウザ（閉じれば元の画面）で本番の URL を開く
export default function SiteLink({ path, children, className = '', style }: {
  path: string; children: ReactNode; className?: string; style?: CSSProperties;
}) {
  return (
    <button type="button" onClick={() => { void openExternal(`https://fanhive.jp${path}`); }}
      className={`pressable underline ${className}`} style={style}>{children}</button>
  );
}
