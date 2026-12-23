// ⚠️ 1行目に置く。アプリの部品が localStorage を読む前に、メモリだけのものへ置き換える（memoryStorage.ts）
import '../memoryStorage';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
// 書体はアプリの src/main.tsx と同じもの
import '@fontsource/line-seed-jp/400.css';
import '@fontsource/line-seed-jp/700.css';
import '@fontsource/line-seed-jp/800.css';
import '@fontsource/outfit/latin-700.css';
import '@fontsource/outfit/latin-800.css';
import '../../index.css';
import '../../design/skins.css';
import './app.css';
import { ToastProvider } from '../../components/ui/Toast';
import { applyGuideLook } from './look';
import { CardScene, ExploreScene, FollowScene, HomeScene, LaunchScene, LockScene } from './scenes';
import DebugPanel from './debug';
import { deadlineItem, sampleChips } from '../sample';
import { isGuideMessage, type GuideScene, type ToApp, type ToOuter } from '../protocol';

// 体験ページの iframe の中（guide/app.html）。外枠（src/guide/outer.ts）から言われた場面を出し、起きたことを外枠に知らせる。
// 場面の中の移り（ホーム→探す、ロック画面→予定）は、ここで持つ。

applyGuideLook();

const debug = new URLSearchParams(location.search).has('debug');
const send = (m: ToOuter) => parent.postMessage(m, location.origin);

function App() {
  const [scene, setScene] = useState<GuideScene>('launch');
  const sceneRef = useRef<GuideScene>('launch');
  const [oshi, setOshi] = useState('');
  // フォローした作品の名前（見本の予定はこの作品のものにする）
  const [work, setWork] = useState('');
  const [openedNew, setOpenedNew] = useState(false);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [tapped, setTapped] = useState(false);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!isGuideMessage<ToApp>(e) || e.data.type !== 'guide:scene') return;
      const next = e.data;
      setOshi(next.oshi);
      // 同じ場面をもう一度言われたとき（読み込みが済んだ合図への返事など）は、場面の中の状態を残す
      if (sceneRef.current === next.scene) return;
      sceneRef.current = next.scene;
      // 最初からやり直すとき（もう一度体験する）は、場面の中の状態も戻す
      if (next.scene === 'launch' || next.scene === 'follow') { setWork(''); setAddedIds([]); }
      setOpenedNew(false);
      setTapped(false);
      setScene(next.scene);
      scrollTo(0, 0);
    };
    addEventListener('message', onMessage);
    send({ type: 'guide:ready' });
    return () => removeEventListener('message', onMessage);
  }, []);

  // 作品を選ばずに先へ進んだとき（外枠からは進めないが、念のため）は推しの名前、それも無ければ見本の作品
  const shownWork = work || oshi.trim() || '推しの作品';

  // 場面が変わったらトーストも消す（前の場面の「カレンダーに追加しました」がロック画面に残っていた）
  return <ToastProvider key={scene}>{screen()}</ToastProvider>;

  function screen() {
  switch (scene) {
    case 'launch':
      return <LaunchScene />;
    case 'follow':
      return <FollowScene chips={sampleChips(oshi)} onFollowed={(name) => { setWork(name); send({ type: 'guide:followed', work: name }); }} />;
    case 'home':
      return openedNew
        ? <ExploreScene work={shownWork} onSwiped={(dir, e) => {
            if (dir === 'right') setAddedIds((ids) => [...ids, e.id]);
            send({ type: 'guide:swiped', dir });
          }} />
        : <HomeScene work={shownWork} onOpenNew={() => { setOpenedNew(true); scrollTo(0, 0); send({ type: 'guide:opened-new' }); }} />;
    case 'lock': {
      const item = deadlineItem(shownWork, addedIds);
      return tapped
        ? <CardScene item={item} />
        : <LockScene item={item} onTap={() => { setTapped(true); send({ type: 'guide:tapped-notif' }); }} />;
    }
  }
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {debug && <DebugPanel />}
  </StrictMode>,
);
