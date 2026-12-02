// SNS に出す予定表の対象の作品と、作品ごとの色・見出しの飾り。
// 作品名は works.name と完全に一致させる。フォントは全作品で同じ（変えるとAIっぽく見えるため・柴野 2026-09-29）。
// 見出しの飾りは色・縁取り・グラデーション・影だけで、ロゴの形は真似ない（商標・公式との混同を避ける）。
export const WORKS = [
  {
    name: '葬送のフリーレン',
    promo: true, // 作品ごとのアプリ紹介も作る（柴野 2026-12-02）
    color: '#3f8f86', // フリーレンの髪・装いの青緑
    title: 'background:linear-gradient(90deg,#2f7d74,#6aa89a 55%,#a88a3d); -webkit-background-clip:text; color:transparent;',
  },
  {
    name: '呪術廻戦',
    color: '#4b3b8f', // 呪力の紫
    title: 'color:#1d1d1f; text-shadow:0 0 18px rgba(92,64,190,.5), 3px 3px 0 #4b3b8f;',
  },
  {
    name: 'ハイキュー!!',
    promo: true, // 作品ごとのアプリ紹介も作る（柴野 2026-12-02）
    color: '#e0620d', // 烏野のオレンジ
    title: 'color:#e0620d; -webkit-text-stroke:3px #1d1d1f; paint-order:stroke fill;',
  },
  {
    name: '進撃の巨人',
    color: '#6b4a2b', // 調査兵団の革ベルト・マントの茶
    title: 'background:linear-gradient(180deg,#b8ad96 0%,#7a6a50 45%,#3e3120 100%); -webkit-background-clip:text; color:transparent;',
  },
  {
    name: '鬼滅の刃',
    color: '#b3263a', // ロゴ・日輪刀の赤
    title: 'color:#1d1d1f; text-shadow:3px 3px 0 #b3263a;',
  },
  {
    name: '僕のヒーローアカデミア',
    promo: true, // 作品ごとのアプリ紹介も作る（柴野 2026-12-02）
    color: '#1f8a4c', // デクのヒーロースーツ・ロゴの緑
    title: 'color:#1f8a4c; -webkit-text-stroke:3px #10331f; paint-order:stroke fill; text-shadow:4px 4px 0 #f2c230;',
  },
  {
    name: 'ちいかわ',
    promo: true, // 作品ごとのアプリ紹介も作る（柴野 2026-12-02）
    color: '#d9669a', // ちいかわのほっぺのピンク（文字として読める濃さに寄せた）
    title: 'color:#d9669a; -webkit-text-stroke:6px #fff; paint-order:stroke fill; text-shadow:0 4px 0 #f3c1d6;',
  },
  {
    name: 'ブルーロック',
    promo: true, // 作品ごとのアプリ紹介も作る（柴野 2026-12-02）
    color: '#1f63c6', // ロゴ・ユニフォームの青
    title: 'background:linear-gradient(180deg,#3d8bff,#0b2f86); -webkit-background-clip:text; color:transparent;',
  },
  // 2026-12-02 追加（9/30 以降にフォローした人の数で、予定表を出していない作品の上位2つ）
  {
    name: '名探偵コナン',
    color: '#1f4e9c', // コナンのジャケットの青
    title: 'color:#1f4e9c; text-shadow:3px 3px 0 #d93a2b;',
  },
  {
    name: '刀剣乱舞',
    color: '#5b3a8c', // 紫（刀装・桜の背景の落ち着いた色）
    title: 'background:linear-gradient(180deg,#7a55b0,#3b2266); -webkit-background-clip:text; color:transparent; text-shadow:none;',
  },
];
