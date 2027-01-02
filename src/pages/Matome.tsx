import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import SubPageHeader from '../components/SubPageHeader';
import LoadFailed from '../components/ui/LoadFailed';
import { useLoadGate } from '../hooks/useLoadGate';
import { shareImage, saveImage, canShareImage } from '../lib/shareImage';
import { askReviewLater } from '../lib/review';
import { loadSaved, peekSaved } from '../lib/savedStore';
import { buildWorkColorMap, eventColorFrom } from '../lib/workColors';
import { monthRows, drawTimetable } from '../lib/timetableImage';
import { todayStr } from '../design/tokens';
import type { CalendarEvent } from '../types';

// 今月のまとめ画像。♡した予定の、その月の締切・発売・開催を時刻表のように並べる（lib/timetableImage.ts・2026-12-16）。
// 予定の画像を使わないので、画像の無い予定でも作れる。
// 前は「買った」「行った」のスタンプを押した物のコラージュもあったが、スタンプと一緒に外した（2026-12-27 柴野）

let fontLinked = false;
function linkFonts() {
  if (fontLinked) return; fontLinked = true;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Outfit:wght@800&family=DM+Mono:wght@500&display=swap'; document.head.appendChild(l);
}

export default function Matome() {
  const { user, lost, tries, retry } = useLoadGate();
  const [params] = useSearchParams();
  const m = /^(\d{4})-(\d{1,2})$/.exec(params.get('m') ?? '');
  const now = m ? new Date(+m[1], +m[2] - 1, 1) : new Date(), month = now.getMonth() + 1;
  const [evs, setEvs] = useState<CalendarEvent[] | null>(() => user && peekSaved(user.id));
  // 控えだけの間は、0件でも「まだありません」と言わない
  const [fresh, setFresh] = useState(false);
  const [failed, setFailed] = useState(false);
  const cvRef = useRef<HTMLCanvasElement>(null);

  // 字体を先に読み始める（画像を描く前に間に合いやすくする）
  useEffect(linkFonts, []);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    setFailed(false);
    setEvs((cur) => cur ?? peekSaved(user.id));
    void loadSaved(user.id).then((e) => { if (alive) { setEvs(e); setFresh(true); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, tries]);

  // 今月は、今日からの物だけ。ほかの月を開いた時は全部
  const [rows, past] = useMemo(() => {
    if (!evs) return [null, false];
    const colors = buildWorkColorMap(), today = todayStr(), all = (from?: string) => monthRows(evs, now.getFullYear(), month - 1, (e) => eventColorFrom(colors, e), from);
    const list = all(today.startsWith(`${now.getFullYear()}-${String(month).padStart(2, '0')}-`) ? today : undefined);
    return [list, !list.length && !!all().length];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evs, month]);

  useEffect(() => {
    if (!rows?.length || !cvRef.current) return;
    const cv = cvRef.current;
    drawTimetable(cv, rows, now.getFullYear(), month);
    // 字体があとから届いたら描き直す
    let alive = true;
    void Promise.all(['800 60px Outfit', '500 22px "DM Mono"'].map((f) => document.fonts?.load(f).catch(() => null)))
      .then(() => { if (alive) drawTimetable(cv, rows, now.getFullYear(), month); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, month]);

  const blob = () => new Promise<Blob | null>((ok) => { const cv = cvRef.current; if (cv) cv.toBlob(ok, 'image/png'); else ok(null); });
  const name = `fanhive-${month}-plan.png`;
  // 保存・共有できたあとは、評価をお願いする良い場面（lib/review.ts。やめたときは頼まない）
  const save = async () => { const b = await blob(); if (b && await saveImage(b, name) !== 'cancel') askReviewLater(); };
  const share = async () => { const b = await blob(); if (b && await shareImage(b, name, `${month}月の予定 #FanHive`) !== 'cancel') askReviewLater(); };

  return (
    <div className="min-h-[100dvh] pb-10" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <SubPageHeader title={`${month}月のまとめ`} />
      {!rows?.length && !fresh && (failed || lost) && <LoadFailed onRetry={retry} />}
      {!rows?.length && !fresh && !failed && !lost && <p className="px-4 pt-10 text-center text-[15px] text-label-secondary">作っています…</p>}
      {fresh && !rows?.length && <p className="px-4 pt-10 text-center text-[15px] text-label-secondary">{past ? 'これからの ♡ した予定はまだありません' : `${month}月の♡した予定はまだありません`}</p>}
      {!!rows?.length && (
        <>
          <div className="px-4"><canvas ref={cvRef} className="w-full rounded-xl" style={{ aspectRatio: '4 / 5', boxShadow: '0 8px 24px rgba(0,0,0,.12)' }} /></div>
          {!canShareImage() ? <p className="px-4 pt-4 text-center text-[13px] text-label-secondary">アプリを最新にすると、ここから共有・保存できます</p> : (
            <div className="flex gap-2 px-4 pt-4">
              <button onClick={share} className="pressable flex-1 rounded-full py-3 text-[15px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>X などに共有</button>
              <button onClick={save} className="pressable flex-1 rounded-full py-3 text-[15px] font-bold bg-bg-secondary">保存する</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
