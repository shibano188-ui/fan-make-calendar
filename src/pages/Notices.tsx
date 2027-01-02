import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TrendingDown, PackageCheck, BellRing, AlarmClock, Sparkles, MessageCircle, CalendarPlus } from 'lucide-react';
import { listNotices, type Notice, type NoticeKind } from '../lib/api';
import { getNoticesSeenAt, markNoticesSeen } from '../lib/notices';
import { useLoadGate } from '../hooks/useLoadGate';
import SubPageHeader from '../components/SubPageHeader';
import { haptic } from '../lib/haptics';
import { openExternal } from '../lib/openExternal';
import { SkeletonList } from '../components/ui/Skeleton';
import LoadFailed from '../components/ui/LoadFailed';

// これまでに送ったお知らせの一覧。端末の通知欄は一度消すと戻せないので、見返す場所をアプリに持つ。
// 記録しているのはサーバー（Cron）で、ここは読むだけ。

const META: Record<NoticeKind, { icon: typeof TrendingDown; label: string; color: string }> = {
  price_drop:     { icon: TrendingDown, label: '値下がり',   color: 'var(--color-success)' },
  restock:        { icon: PackageCheck, label: '再入荷',     color: 'var(--accent-text)' },
  preorder_start: { icon: BellRing,     label: '受付開始',   color: 'var(--accent-text)' },
  preorder_end:   { icon: AlarmClock,   label: '予約締切',   color: 'var(--color-destructive)' },
  new_events:     { icon: Sparkles,     label: '新着まとめ', color: 'var(--label-secondary)' },
  support:        { icon: MessageCircle, label: '運営から',  color: 'var(--accent-text)' },
  auto_add:       { icon: CalendarPlus, label: 'おまかせ', color: 'var(--accent-text)' },
};

/** 日付の見出し。今日・昨日は文字にする（一覧を上から追うときに効く）。 */
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const diff = Math.floor((Date.parse(today.toDateString()) - Date.parse(d.toDateString())) / 86400000);
  if (diff === 0) return '今日';
  if (diff === 1) return '昨日';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export default function Notices() {
  const navigate = useNavigate();
  const { user, lost, tries, retry } = useLoadGate();
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [failed, setFailed] = useState(false);
  // 「どこから未読だったか」は開いた瞬間に固定する（見ている最中に線が動くと分からなくなる）
  const [seenAt] = useState(getNoticesSeenAt);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    setFailed(false);
    listNotices(user.id)
      .then((ns) => { if (!alive) return; setNotices(ns); markNoticesSeen(); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  let lastDay = '';

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col">
        <SubPageHeader title="お知らせ" />

        <div className="px-3 pt-2 pb-8 flex flex-col gap-2">
          {notices === null ? (
            failed || lost ? <LoadFailed onRetry={retry} /> : <SkeletonList count={5} />
          ) : notices.length === 0 ? (
            <p className="px-1 py-10 text-center text-[13px] text-label-secondary">
              お知らせはまだありません
            </p>
          ) : notices.map((n) => {
            const { icon: Icon, label, color } = META[n.kind] ?? META.new_events;
            const day = dayLabel(n.createdAt);
            const head = day !== lastDay ? day : null;
            lastDay = day;
            const unread = n.createdAt > seenAt;
            return (
              <div key={n.id}>
                {head && <p className="text-[11px] text-label-secondary px-1 pt-2 pb-1">{head}</p>}
                <button onClick={() => { haptic.select(); if (/^https:\/\//.test(n.path)) openExternal(n.path); else navigate(n.path); }}
                  className="pressable w-full text-left rounded-[12px] border border-subtle bg-bg-secondary p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold" style={{ color }}>
                    <Icon size={13} />
                    {label}
                    {unread && <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'var(--accent-color)' }} />}
                    <span className="flex-1" />
                    <span className="text-[11px] font-normal text-label-secondary">
                      {new Date(n.createdAt).toTimeString().slice(0, 5)}
                    </span>
                  </div>
                  <div className="text-[15px] font-bold leading-snug mt-0.5">{n.title}</div>
                  {n.body && <div className="text-[13px] text-label-secondary leading-snug mt-0.5">{n.body}</div>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
