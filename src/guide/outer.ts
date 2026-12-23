import { isGuideMessage, type GuideScene, type ToApp, type ToOuter } from './protocol';
import { openStore, submitOshi, trackDownload, trackPageView, trackStep, type Store } from './track';

// 体験ページの外枠。場面を進め、iframe（guide/app.html）にどの場面を出すかを伝え、計測を送る。
//
// 場面（body の data-step）:
//   name   … 1 あなたの推しは？（名前を入れる。iframe はアプリを開く前の画面）
//   follow … 2 推しの作品をフォロー
//   home   … 3 翌朝9時。新着を見る → 払って選ぶ
//   lock   … 4 締切の前日。通知 → 予定
//   end    … 6 おわり（5作品まで無料・ストアのボタン）
// 場面の中の段階は state のフラグで持ち、HTML の data-when（空白区切り・! で否定・全部満たすと出す）で出し分ける。

type Step = 'name' | 'follow' | 'home' | 'lock' | 'end';

const SCENE_OF: Record<Step, GuideScene> = { name: 'launch', follow: 'follow', home: 'home', lock: 'lock', end: 'lock' };

const state = {
  step: 'name' as Step,
  oshi: '',
  followed: false,
  openedNew: false,
  added: false,
  tapped: false,
};

const debug = new URLSearchParams(location.search).has('debug');
const frame = document.getElementById('g-app') as HTMLIFrameElement;
const nameInput = document.getElementById('g-name') as HTMLInputElement;

function sendScene(): void {
  const m: ToApp = { type: 'guide:scene', scene: SCENE_OF[state.step], oshi: state.oshi };
  frame.contentWindow?.postMessage(m, location.origin);
}

function render(): void {
  document.body.dataset.step = state.step;
  document.querySelectorAll<HTMLElement>('.g-panel').forEach((el) => { el.hidden = el.dataset.step !== state.step; });
  const flags = state as unknown as Record<string, boolean>;
  document.querySelectorAll<HTMLElement>('[data-when]').forEach((el) => {
    el.hidden = !el.dataset.when!.split(/\s+/).every((t) => (t.startsWith('!') ? !flags[t.slice(1)] : !!flags[t]));
  });
}

function go(step: Step): void {
  state.step = step;
  render();
  sendScene();
}

// 場面1: 名前を入れて「次へ」／「飛ばす」。空欄で「次へ」を押したときも飛ばした扱い（名前は送らない）
function finishName(skip: boolean): void {
  const name = skip ? '' : nameInput.value.trim().slice(0, 20);
  nameInput.blur(); // キーボードを閉じる
  state.oshi = name;
  if (name) {
    submitOshi(name);
    trackStep('s1_next');
  } else {
    trackStep('s1_skip');
  }
  go('follow');
}
document.getElementById('g-name-form')!.addEventListener('submit', (e) => { e.preventDefault(); finishName(false); });
document.getElementById('g-skip')!.addEventListener('click', () => finishName(true));

// ⏩ のボタンと「もう一度体験する」
document.querySelectorAll<HTMLElement>('[data-go]').forEach((el) => {
  el.addEventListener('click', () => {
    const to = el.dataset.go;
    if (to === 'home') { trackStep('s3_open'); go('home'); }
    else if (to === 'lock') { trackStep('s4_open'); go('lock'); }
    else if (to === 'end') { trackStep('s6_end'); go('end'); }
    else if (to === 'restart') {
      // 名前は入れたまま残す（同じタブでは名前をもう一度送らない。track.ts の submitOshi）
      Object.assign(state, { followed: false, openedNew: false, added: false, tapped: false });
      go('name');
    }
  });
});

// 無料とプレミアムの違い（おわりの画面から開く）。開いている間は、後ろの画面を押せないようにする
const plan = document.getElementById('g-plan')!;
const planOpen = document.getElementById('g-plan-open')!;
const planClose = document.getElementById('g-plan-close')!;
function showPlan(open: boolean): void {
  plan.hidden = !open;
  document.querySelectorAll('.g-stage, .g-bar').forEach((el) => el.toggleAttribute('inert', open));
  (open ? planClose : planOpen).focus();
}
planOpen.addEventListener('click', () => showPlan(true));
planClose.addEventListener('click', () => showPlan(false));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !plan.hidden) showPlan(false); });

// iframe の中で起きたこと
addEventListener('message', (e) => {
  if (!isGuideMessage<ToOuter>(e)) return;
  const m = e.data;
  switch (m.type) {
    case 'guide:ready':
      sendScene(); // 読み込みが済む前に進んでいても、今の場面を出し直す
      break;
    case 'guide:followed':
      state.followed = m.count > 0; // 全部外したら、先へ進むボタンも引っ込める
      if (state.followed) trackStep('s2_follow');
      break;
    case 'guide:opened-new':
      state.openedNew = true;
      trackStep('s3_new');
      break;
    case 'guide:swiped':
      trackStep('s3_swipe');
      if (m.dir === 'right') state.added = true;
      break;
    case 'guide:tapped-notif':
      state.tapped = true;
      trackStep('s4_tap');
      break;
  }
  render();
});

// ストアのボタン（下の帯＝guide・おわりの画面＝guide_end）。計測を先に送ってから移る
document.querySelectorAll<HTMLElement>('[data-store]').forEach((el) => {
  el.addEventListener('click', () => {
    const store = el.dataset.store as Store;
    trackDownload(store, el.dataset.placement === 'guide_end' ? 'guide_end' : 'guide');
    openStore(store);
  });
});

render();
trackPageView();

// 最初の画面（場面1）を描き終えてから、iframe（React とアプリの部品）を読み込む
const loadApp = () => { frame.src = `/guide/app.html${debug ? '?debug=1' : ''}`; };
if (document.readyState === 'complete') loadApp(); else addEventListener('load', loadApp);

// ?debug=1: iframe の中の置き換え・通信と、本物の localStorage に書き込みが漏れていないかを出す
if (debug) {
  const out = document.getElementById('g-debug')!;
  out.hidden = false;
  try { localStorage.removeItem('guide_probe'); } catch { /* noop */ }
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'guide-debug') return;
    let leaked: string | null = null;
    try { leaked = localStorage.getItem('guide_probe'); } catch (err) { leaked = `error: ${err}`; }
    out.textContent = JSON.stringify({
      ua: navigator.userAgent,
      viewport: `${innerWidth}x${innerHeight}`,
      step: state.step,
      // null なら iframe の中の書き込みは本物の localStorage に届いていない（＝置き換えが効いている）
      probeInRealStorage: leaked,
      iframe: e.data.report,
    }, null, 1);
  });
}
