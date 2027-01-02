// 推しカード・日めくりの「絵に出る中身」。画面とも保存とも切り離した、絵を作る部品への渡し方（2026-12-28）

/** 刷り方。荷札＝紙に2色で刷った札、特大＝字を図形として大きく組む */
export type CardStyle = 'nifuda' | 'tokudai';

/** 載せる物。値段が無ければ日付を出す */
export type CardItem = { name: string; price?: string; date?: string };

/** 推しカード「推しを1人」 */
export type OshiArt = {
  kind: 'oshi';
  /** 自分の名前。空なら出さない */
  name: string;
  oshi: string;
  work: string;
  /** 推しポイント（3つまで） */
  points: string[];
  /** 「2024.10」。空なら出さない */
  since: string;
  /** 「3年目」 */
  years: string;
  goods?: { items: CardItem[]; more: number; total: string };
};
/** 推しカード「作品をならべる」 */
export type WorksArt = { kind: 'works'; name: string; works: string[]; since: string; years: string };
/** 日めくり */
export type DayArt = {
  kind: 'day';
  work: string;
  item: string;
  /** あと何日。0 は当日 */
  days: number;
  /** 「発売」「締切」「開催」など */
  verb: string;
  /** 「1.8 金」 */
  date: string;
  no: number;
  price?: string;
  word?: string;
};
export type Art = OshiArt | WorksArt | DayArt;

/** 利用者が選んだ写真。at は見せたい高さ（0=上 1=下） */
export type CardPhoto = { image: CanvasImageSource & { width: number; height: number }; at?: number };

export const CARD_W = 1080, CARD_H = 1350;
