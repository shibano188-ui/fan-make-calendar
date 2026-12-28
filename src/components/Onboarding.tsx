import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { setAdsSuppressed } from '../lib/adSuppress';
import { ONBOARDING_KEY, TOUR_STEP_KEY } from '../lib/constants';
import OnboardingWorkPicker from './OnboardingWorkPicker';
import OnboardingIntro from './OnboardingIntro';
import { startTour } from './OnboardingTour';
import { logScreen } from '../lib/screenLog';
import { loadExploreRange } from '../lib/onboardingPreload';
import { displayImageUrls, optimizedImage } from '../lib/image';
import { todayStr } from '../design/tokens';
import { useAuth } from '../contexts/AuthContext';
import { useHiddenContent } from '../hooks/useHiddenContent';
import RollNumber from './ui/RollNumber';
import { blankDraft, eventsInWorks, poolOf } from './autoadd/ruleDraft';
import { buildTourDeck } from './autoadd/tourDeck';
import type { Work } from '../lib/api';
import type { CalendarEvent } from '../types';

// 初回オンボーディング: ようこそ（OnboardingIntro）→ 推しの作品を選ぶ（2026-09-29 柴野の方針で作り直し）。
//  - **スキップは無い**。1つ選ぶか、見つからない作品の追加を依頼するまで「次へ」を押せない。既定の作品を勝手に入れることもしない
//  - 「次へ」のあとは説明のカードではなく、本物の画面で案内する（OnboardingTour）:
//    選んだ作品の予定をカードで1枚ずつ → おまかせの条件を1つ → カレンダーに入ったのを見る → ベルで通知をON（2026-12-28）
//  - 1つだけだと、そのあとに出る予定が少なくてがっかりさせる。選ぶたびに今ある予定の数が増えるのを見せて、3つまで誘う
//    （1つでも進める）
//  - 前にあった説明カード3枚とAI入力の体験は外した。AI入力の体験は投稿の入口を作り替えてから戻す
//
// 表示条件: 案内を見終えていない（ONBOARDING_KEY が無い）かつ、案内の続き（TOUR_STEP_KEY）にまだ入っていない。
// ホームの上にだけ出す（予定詳細などをリンクから開いた人は、ホームに来たときに出る）。

/** ここまで選んでもらえると、予定がたくさんある感じになる */
const PICK_GOAL = 3;

export default function Onboarding() {
  const [show, setShow] = useState(() => {
    try { return !localStorage.getItem(ONBOARDING_KEY) && !localStorage.getItem(TOUR_STEP_KEY); } catch { return false; }
  });
  // 最初はようこその画面（ロゴのアニメーション・先読み）。「はじめる」で作品選びへ
  const [intro, setIntro] = useState(true);
  const [picked, setPicked] = useState<Work[]>([]);
  // 1つ目を選んだ瞬間だけ「次へ」を揺らす。数が増えるたびに揺らすとうるさい
  const [nudge, setNudge] = useState(0);
  // 見つからない作品の追加を依頼したか。選んでいなくても先へ進める
  const [requested, setRequested] = useState(false);
  const prevCount = useRef(0);
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { isHidden } = useHiddenContent(user?.id);

  const visible = show && pathname === '/';

  // バナー広告はWebViewの外に出るので、この画面を重ねても隠れない。ネイティブ側に伏せてもらう
  useEffect(() => {
    if (visible) setAdsSuppressed(true);
  }, [visible]);

  // どこで離れたかを見るため、案内の段階も画面として記録する
  useEffect(() => {
    if (visible) logScreen(intro ? '/onboarding/intro' : '/onboarding/works');
  }, [visible, intro]);

  // 今ある予定。ようこその画面が先読みを始めている（同じ物を受け取るだけ）。次のカードにもそのまま渡す
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void loadExploreRange().then((es) => { if (alive) setEvents(es); });
    return () => { alive = false; };
  }, [visible]);
  const today = todayStr();
  const pool = useMemo(() => (events && picked.length ? poolOf(events, picked, user?.id, isHidden) : []), [events, picked, user?.id, isHidden]);
  const count = useMemo(() => eventsInWorks(pool, blankDraft({ allWorks: true }), today).length, [pool, today]);
  // 選んだ順（picked は新しく選んだ作品が先頭）
  const inOrder = useMemo(() => [...picked].reverse(), [picked]);
  // 次に出るカードの絵を先に読んでおく
  useEffect(() => {
    if (!pool.length) return;
    const t = setTimeout(() => {
      for (const e of buildTourDeck(pool, inOrder, new Set(), today).slice(0, 2)) {
        const src = displayImageUrls(e.imageUrl, e.authorId)[0];
        if (src) { const im = new Image(); im.src = optimizedImage(src, 828); }
      }
    }, 300);
    return () => clearTimeout(t);
  }, [pool, inOrder, today]);

  const onChange = (works: Work[]) => {
    if (prevCount.current === 0 && works.length > 0) setNudge((k) => k + 1);
    prevCount.current = works.length;
    setPicked(works);
  };

  const onRequested = () => {
    if (prevCount.current === 0 && !requested) setNudge((k) => k + 1);
    setRequested(true);
  };

  if (!visible) return null;
  if (intro) return <OnboardingIntro onStart={() => setIntro(false)} />;

  const canNext = picked.length > 0 || requested;
  const next = () => {
    if (!canNext) return;
    setShow(false);
    startTour(inOrder, events?.length ? events : null);
  };

  return (
    <div className="fixed inset-0 z-[300] max-w-app mx-auto flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="flex-1 flex flex-col px-6 min-h-0" style={{ paddingTop: 'max(24px, calc(var(--sat) + 16px))' }}>
        <OnboardingWorkPicker onChange={onChange} onRequested={onRequested} />
      </div>

      {/* 高さはいつも空けておく（数が出たときに、上の作品の並びがずれないように） */}
      <div className="flex-shrink-0 px-8 pt-3 h-[52px] flex items-end justify-between">
        {count > 0 ? (
          <p className="flex items-baseline gap-1 text-[15px] font-bold">予定
            <b key={count} className="num text-[32px] leading-none font-extrabold inline-block origin-bottom" style={{ animation: 'countGrow .36s ease' }}><RollNumber value={count} rollKey="onboarding-count" from="up" /></b>件
          </p>
        ) : <span />}
        {picked.length < PICK_GOAL && <p className="text-[15px] font-bold text-label-secondary">あと<span className="num">{PICK_GOAL - picked.length}</span>つ</p>}
      </div>
      <div className="px-8 pt-3" style={{ paddingBottom: 'max(40px, var(--sab))' }}>
        {/* 選ぶ前は薄く、選んだら濃くなって1回揺れる（文字で「次へを押して」とは書かない） */}
        <button
          key={nudge}
          onClick={next}
          disabled={!canNext}
          className="w-full py-3.5 rounded-full text-[15px] font-bold pressable"
          style={{
            ...(canNext
              ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
              : { backgroundColor: 'color-mix(in srgb, var(--accent-color) 15%, transparent)', color: 'var(--accent-text)', opacity: 0.6 }),
            transition: 'background-color 0.25s ease, color 0.25s ease, opacity 0.25s ease',
            animation: nudge > 0 && canNext ? 'onboardingNudge 0.7s cubic-bezier(0.34,1.4,0.64,1) both' : undefined,
          }}
        >
          次へ
        </button>
      </div>
    </div>
  );
}
