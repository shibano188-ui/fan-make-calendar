import { useEffect, useState } from 'react';
import { setSurveyAdsSuppressed } from '../lib/adSuppress';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../contexts/AuthContext';
import { clearPendingSurvey, markSurveyShown, shouldAskSurvey, takePendingSurvey, SURVEY_ID } from '../lib/survey';
import { sendFeedback } from '../lib/api';
import { IS_AUTOMATED } from '../lib/screenLog';
import SurveyFlow from './survey/SurveyFlow';
import { newsPending, newsShownThisLaunch } from './AppNews';
import { markHintShownToday } from '../lib/hintsSeen';
import { CALENDAR, takeOverlay, useLeftFirstScreen } from '../lib/firstScreen';

// アンケート。だれに出すかは lib/survey.ts。カレンダーの上には出さず、
// 起動して最初の画面からほかのタブへ移った時に出す（2027-01-02。前は今日の予定が見えて約1秒で覆っていた）。
// 2026-12-05 柴野: 答えるまで閉じられない全画面にした（前は下からのカードで「あとで」を選べた）。
// お知らせのカード（SupportNoticeSheet）やストーリーなど、ほかに開いているものがあれば閉じるのを待ってから出す

const DELAY_MS = 400;
const RETRY_MS = 1500;
/** 更新の知らせが決まるのを待つ回数。版を確かめる通信が返らなくても、いつまでも待たない */
const NEWS_WAITS = 7;

export default function SurveySheet() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const left = useLeftFirstScreen();
  const ready = left && pathname !== CALENDAR;
  const [open, setOpen] = useState(false);
  useEffect(() => { setSurveyAdsSuppressed(open); return () => setSurveyAdsSuppressed(false); }, [open]);

  // 前に送れなかった回答を送り直す
  useEffect(() => {
    if (!user) return;
    const body = takePendingSurvey();
    if (!body) return;
    sendFeedback(['other'], body, { platform: Capacitor.getPlatform(), build: __BUILD_TIME__, page: `survey:${SURVEY_ID}` })
      .then(clearPendingSurvey)
      .catch(() => { /* 次に開いたときにまた送る */ });
  }, [user]);

  useEffect(() => {
    if (!ready || !user || IS_AUTOMATED || !shouldAskSurvey(user.created_at)) return;
    let t = 0;
    let waits = 0;
    const tryOpen = () => {
      // 更新の知らせを出した起動では続けて出さない（次に開いたときに出る）
      if (newsShownThisLaunch()) return;
      // まだ決まっていなければ待つ（待たないと、アンケートの後に知らせが続けて出る）
      if (newsPending() && waits < NEWS_WAITS) { waits++; t = window.setTimeout(tryOpen, RETRY_MS); return; }
      // 通知から開いたカードの束が出る前も待つ
      if (document.querySelector('[role="dialog"][aria-modal="true"]') || new URLSearchParams(window.location.search).has('story')) { t = window.setTimeout(tryOpen, RETRY_MS); return; }
      // この起動でもう何かをかぶせていたら、次の起動へ
      if (!takeOverlay('survey')) return;
      markSurveyShown();
      setOpen(true);
    };
    t = window.setTimeout(tryOpen, DELAY_MS);
    return () => clearTimeout(t);
  }, [user, ready]);

  if (!open) return null;
  // 答えた日は、ヒント・投稿の声かけを続けて出さない（合わせて1日1つ）
  const finish = () => { markHintShownToday(); setOpen(false); };

  return createPortal(
    <div className="fixed inset-0 z-[390] overflow-y-auto overscroll-contain" style={{ backgroundColor: 'var(--bg-primary)' }}
      role="dialog" aria-modal="true" aria-label="アンケート">
      <div className="mx-auto w-full max-w-app min-h-full">
        <SurveyFlow forced onFinish={finish} />
      </div>
    </div>,
    document.body,
  );
}
