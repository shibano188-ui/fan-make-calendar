import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useTourStep } from '../OnboardingTour';
import { useAuth } from '../../contexts/AuthContext';
import { countUserPostedEvents } from '../../lib/api';
import { markHintShownToday } from '../../lib/hintsSeen';
import { newsPending } from '../AppNews';
import { shouldAskSurvey, surveyShownThisLaunch } from '../../lib/survey';
import { loadPostNudge as loadState, savePostNudge as saveState, postNudgeDue, POST_NUDGE_MAX as MAX_TIMES } from '../../lib/postNudge';
import { coversDueToday } from '../../lib/dueToday';
import { haptic } from '../../lib/haptics';

// 「予定を投稿してみませんか？」の声かけ（2026-12-17 柴野「＋を知らない人が多そう。全員に出したい」）。
// アプリを開いたらすぐ（画面が落ち着く3秒ほど）、下のタブの上に小さく出す
// （初めは40秒待っていた。2026-12-17 柴野「投稿はどんどんしてほしいので、すぐ表示した方がいい。見逃されないように」）。「やってみる」で投稿の案内（PostGuide）。
//   ・出すのは、投稿の案内をまだ見ていない・投稿したことがない人だけ（今使っている人にも出す）
//   ・最初の案内の途中・案内を終えた日・シートやダイアログが開いているとき・下のタブの4画面以外では出さない
//   ・2026-12-29 いったん4日目からに遅らせたが、戻した（柴野「何回も開いてくれるかは分からないので、最初にすぐ」）。
//     更新の知らせ（AppNews）を出した日も、知らせを閉じた後に出す。アンケートを出した起動では出さない。
//     場面ごとのヒント（Hints.tsx）が出ている間は待ち、同じ画面で重ねない
//   ・出したら3日あけて、もう1回まで（全部で2回）。「やってみる」を押したら、もう出ない
//   ・回数は、実際に画面に出てから数える。出すと決めた時点で数えると、確かめている間に別の画面へ移った・
//     入力中で下のバーごと隠れていた回も「出した」ことになり、見ないまま2回を使い切る（2026-12-16）

const SHOW_AFTER_SEC = 3;
const GAP_MS = 3 * 86400000;
// 出てから数えるまで（出てくる動きが終わるころ）
const SEEN_AFTER_MS = 600;
const PATHS = ['/', '/auto-add', '/explore', '/saved', '/mypage'];

// 前に出していた秒数（この起動の間）。画面を切り替えても数え直さないよう、部品の外に持つ
let foregroundSec = 0;

export default function PostNudge({ onTry }: { onTry: () => void }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const tour = useTourStep();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const checked = useRef(false);
  // 画面から消えた後に、問い合わせの答えで出そうとしない
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // この回をもう数えたか
  const counted = useRef(false);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const tourRef = useRef(tour);
  tourRef.current = tour;

  useEffect(() => {
    if (checked.current || !user) return;
    if (!postNudgeDue()) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      foregroundSec++;
      if (foregroundSec < SHOW_AFTER_SEC) return;
      // 出してよい場面になるまで待つ
      if (tourRef.current || document.body.dataset.tourStep || !PATHS.includes(pathRef.current)) return;
      // 今日の締切の行に重ねない。ほかの画面へ移れば、その日のうちに出る
      if (coversDueToday(pathRef.current, user.id)) return;
      if (document.querySelector('[role="dialog"], [data-search-suggest], [data-hint-bubble]') || newsPending()) return;
      // アンケートを出す・出した起動では出さない（次の起動でまた）
      if (surveyShownThisLaunch() || shouldAskSurvey(user.created_at)) { clearInterval(timer); return; }
      clearInterval(timer);
      if (checked.current || !postNudgeDue()) return;
      checked.current = true;
      // 投稿したことがある人には出さない（以後も出さない）
      countUserPostedEvents(user.id).then((count) => {
        if (count > 0) { saveState({ n: MAX_TIMES, next: 0 }); return; }
        // 問い合わせている間にヒント・シートが出ていたら、今回は出さない（次の起動でまた）
        if (document.querySelector('[role="dialog"], [data-search-suggest], [data-hint-bubble]')) { checked.current = false; return; }
        // 問い合わせている間に下のタブの画面から離れていたら、今回は出さない（戻ってきたらまた）
        if (!alive.current || !PATHS.includes(pathRef.current)) { checked.current = false; return; }
        counted.current = false;
        setOpen(true);
        haptic.select();
      }).catch(() => { /* 次の起動でまた */ });
    }, 1000);
    return () => clearInterval(timer);
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 見えたら1回と数える。前に出ていない（アプリが裏にいる）・入力中で下のバーごと隠れている間は数えず、見えるまで待つ
  const countShown = () => {
    if (counted.current) return;
    counted.current = true;
    const s = loadState();
    saveState({ n: s.n + 1, next: Date.now() + GAP_MS });
    markHintShownToday();
  };
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      if (counted.current) { clearInterval(timer); return; }
      const el = document.querySelector('[data-post-nudge]');
      if (!el || document.visibilityState !== 'visible' || getComputedStyle(el).visibility === 'hidden') return;
      countShown();
      clearInterval(timer);
    }, SEEN_AFTER_MS);
    return () => clearInterval(timer);
  }, [open]);

  // ほかの画面へ移ったら閉じる・画面を送り始めたら引っ込める（見えていた回は、上で数えてある）。前は4つのタブについて回っていた
  useEffect(() => { setOpen(false); }, [pathname]);
  const close = (then?: () => void) => {
    setLeaving(true);
    setTimeout(() => { setOpen(false); setLeaving(false); then?.(); }, 200);
  };
  useEffect(() => {
    if (!open) return;
    const y = window.scrollY;
    const on = () => { if (Math.abs(window.scrollY - y) > 24) { window.removeEventListener('scroll', on); close(); } };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [open]);

  if (!open) return null;
  return (
    <div className="absolute inset-x-0 bottom-full flex justify-center px-3 pb-2.5 pointer-events-none">
      <div data-post-nudge className="pointer-events-auto w-full max-w-[420px] rounded-[16px] pl-3 pr-2 py-2.5 shadow-float flex items-center gap-3"
        style={{
          backgroundColor: 'var(--bg-primary)', boxShadow: '0 8px 28px rgba(0,0,0,0.16), inset 0 0 0 0.5px var(--separator)',
          animation: leaving ? 'fadeIn 0.2s reverse both' : 'toastIn 0.45s cubic-bezier(0.34,1.4,0.64,1) both',
        }}>
        <span className="w-10 h-10 rounded-[12px] flex items-center justify-center flex-shrink-0"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          <Plus size={22} strokeWidth={2.6} />
        </span>
        <p className="flex-1 min-w-0 text-[15px] font-bold leading-snug"><span className="inline-block">予定を投稿して</span><span className="inline-block">みませんか？</span></p>
        <button onClick={() => { haptic.select(); countShown(); close(); }} className="pressable flex-shrink-0 px-2 h-9 text-[13px] font-bold text-label-secondary">あとで</button>
        <button onClick={() => { haptic.select(); saveState({ n: MAX_TIMES, next: 0 }); close(onTry); }}
          className="pressable flex-shrink-0 px-3.5 h-9 rounded-full text-[13px] font-bold"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>やってみる</button>
      </div>
    </div>
  );
}
