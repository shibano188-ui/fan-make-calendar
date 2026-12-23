// 体験ページの外枠（outer.ts）と iframe の中（app/main.tsx）のやりとり。postMessage で送る（同じオリジンのときだけ受け取る）。
//
// 外枠 → 中: どの場面を出すか
//   launch … 場面1（名前を入れている間）。アプリを開く前の画面
//   follow … 場面2。好きな作品を選ぶ（オンボーディングと同じチップ・5作品まで）
//   home   … 場面3。翌朝9時のホーム（新着）。中で「新着を見る」を押すと探すへ移る
//   lock   … 場面4。締切の前日のロック画面。中で通知を押すと予定のカードへ移る
// 中 → 外枠: 何が起きたか（外枠が説明文・ボタンを切り替え、計測を送る）

export type GuideScene = 'launch' | 'follow' | 'home' | 'lock';

export type ToApp = {
  type: 'guide:scene';
  scene: GuideScene;
  /** 場面1で入れた推しの名前（飛ばしたら空） */
  oshi: string;
};

export type ToOuter =
  | { type: 'guide:ready' }
  /** 作品を選んだ・外したとき。count は今フォローしている数 */
  | { type: 'guide:followed'; count: number }
  | { type: 'guide:opened-new' }
  | { type: 'guide:swiped'; dir: 'right' | 'left' }
  | { type: 'guide:tapped-notif' };

export function isGuideMessage<T extends { type: string }>(e: MessageEvent): e is MessageEvent<T> {
  return e.origin === location.origin && typeof e.data?.type === 'string' && e.data.type.startsWith('guide:');
}
