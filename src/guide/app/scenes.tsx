import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, EyeOff, Heart, Search } from 'lucide-react';
import type { CalendarEvent } from '../../types';
import WorkChipGrid from '../../components/WorkChipGrid';
import SwipeRow from '../../components/ui/SwipeRow';
import ItemCard from '../../components/item/ItemCard';
import { WorkStoryCard, AddWorkCard } from '../../components/story/WorkStoryCard';
import { useToast } from '../../components/ui/Toast';
import { getLike, setLike } from '../../lib/likeStore';
import { nextDateOf, type StoryGroup } from '../../lib/story';
import { buildWorkColorMap } from '../../lib/workColors';
import { haptic } from '../../lib/haptics';
import { LEAD_DAYS, sampleNewItems, sampleWorkId } from '../sample';

// 体験ページの iframe の中の画面（場面ごと）。本物のアプリの部品に見本のデータを渡して描く。
// 部品の外側（見出し・「N 件の新着」・ロック画面）はアプリの画面（Home.tsx・Explore.tsx）から写したもの。
// アプリの画面を変えたら、ここも見直す。見た目は仮（デザインはあとでやり直す）。

// 予定のカードの右の余白（体験ページの中だけ）。カードの右端のベルが、スマホの枠の縁に付いて切れて見えていた（2026-12-05）
const CARD_RIGHT_GAP = 12;

const FREE_FOLLOW_LIMIT = 1; // 無料のフォローは1作品まで（src/lib/premium.ts の FREE_FOLLOW_LIMIT_NEW）

/** 場面1の間。アプリを開く前の画面 */
export function LaunchScene() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-3" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <img src="/icon.svg" alt="" width={72} height={72} className="rounded-[18px]" />
      <span className="text-[17px] font-extrabold">FanHive</span>
    </div>
  );
}

/** 場面2。オンボーディングの「推しの作品を選ぶ」（OnboardingWorkPicker と同じ見出し・チップ） */
export function FollowScene({ chips, onFollowed }: { chips: { id: string; name: string }[]; onFollowed: (name: string) => void }) {
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  const canAdd = followed.size < FREE_FOLLOW_LIMIT;
  const toggle = (w: { id: string; name: string }) => {
    haptic.select();
    const on = followed.has(w.id);
    if (!on && !canAdd) return;
    setFollowed(on ? new Set() : new Set([w.id]));
    if (!on) onFollowed(w.name);
  };
  return (
    <div className="h-[100dvh] flex flex-col px-6 pb-6" style={{ paddingTop: 24, backgroundColor: 'var(--bg-primary)' }}>
      <p className="text-[22px] font-bold text-label-primary leading-snug text-center">推しの作品を選ぶ</p>
      <p className="mt-2 text-[14px] text-label-secondary leading-relaxed text-center">選んだ作品の予定が、ホームと「探す」に届きます。</p>
      {/* 検索欄は見た目だけ（体験では見本の作品から選ぶ） */}
      <div className="mt-5 flex items-center gap-2 rounded-[10px] px-3 py-2.5" style={{ backgroundColor: 'var(--fill-tertiary)' }} aria-hidden>
        <Search size={16} className="text-label-tertiary flex-shrink-0" />
        <span className="flex-1 min-w-0 text-[14px] text-label-tertiary">作品名で検索</span>
      </div>
      {!canAdd && (
        <p className="mt-2 text-[12px] text-label-tertiary text-center">無料プランのフォローは{FREE_FOLLOW_LIMIT}作品までです（プレミアムで増やせます）</p>
      )}
      <WorkChipGrid chips={chips} followedIds={followed} canAdd={canAdd} ready onToggle={toggle} />
    </div>
  );
}

/** 場面3の前半。翌朝9時のホーム（Home.tsx の「N 件の新着」と作品カード） */
export function HomeScene({ work, onOpenNew }: { work: string; onOpenNew: () => void }) {
  const items = useMemo(() => sampleNewItems(work), [work]);
  const workId = sampleWorkId(work);
  const color = useMemo(() => buildWorkColorMap([{ id: workId }]).get(workId) ?? 'var(--accent-color)', [workId]);
  const group: StoryGroup = { key: workId, workId, title: work, color, pages: items.map((event) => ({ event, badge: '新着' })), start: 0, unseen: items.length };
  const dates = items.map((e) => nextDateOf(e)).filter((d) => d !== null).sort((a, b) => a.days - b.days);
  const next = { mine: false, main: dates[0] ?? null, after: dates.slice(1) };

  // カードの高さは画面の下まで（Home.tsx と同じ考え方。体験では下のタブが無いぶん余白を小さく）
  const cardsRef = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(420);
  useLayoutEffect(() => {
    const measure = () => {
      const el = cardsRef.current;
      if (el) setCardH(Math.max(330, Math.round(window.innerHeight - el.getBoundingClientRect().top - 24)));
    };
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, []);

  const open = () => { haptic.select(); onOpenNew(); };
  return (
    <div className="min-h-[100dvh]" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="px-4 pb-1" style={{ paddingTop: 8 }}>
        <div className="flex items-center h-11"><h1 className="text-[24px] font-extrabold">ホーム</h1></div>
      </div>
      <button onClick={open} className="pressable mx-4 mt-1 w-[calc(100%-32px)] flex items-end gap-3 text-left">
        <span className="num text-[60px] font-extrabold leading-[0.82]" style={{ color: 'var(--color-destructive)' }}>{items.length}</span>
        <span className="flex-1 min-w-0 pb-0.5">
          <span className="block text-[17px] font-extrabold leading-tight">件の新着</span>
          <span className="block text-[12px] text-label-secondary">作品を押してチェック</span>
        </span>
        <ChevronRight size={20} aria-hidden className="text-label-tertiary flex-shrink-0 mb-1" />
      </button>
      <div ref={cardsRef} className="flex gap-3 overflow-x-auto snap-x snap-mandatory px-4 pt-4 pb-2 scroll-px-4" style={{ scrollbarWidth: 'none' }}>
        <WorkStoryCard group={group} height={cardH} followDays={1} next={next}
          onStory={onOpenNew} onPickIcon={() => {}} onNew={onOpenNew} onSearch={onOpenNew} onOpenEvent={onOpenNew} />
        <AddWorkCard height={cardH} onAdd={() => {}} />
      </div>
    </div>
  );
}

/** 場面3の後半。探すの新着を払って選ぶ（Explore.tsx の renderCard と同じ組み方・同じ文言） */
export function ExploreScene({ work, onSwiped }: { work: string; onSwiped: (dir: 'right' | 'left', e: CalendarEvent) => void }) {
  const toast = useToast();
  const all = useMemo(() => sampleNewItems(work), [work]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [, setTick] = useState(0);
  const items = all.filter((e) => !hidden.has(e.id));
  const isLiked = (e: CalendarEvent) => getLike(e.id)?.liked ?? false;

  const onDismiss = (e: CalendarEvent) => {
    setHidden((s) => new Set(s).add(e.id));
    toast('探すから非表示にしました', 'success', { label: '元に戻す', onClick: () => setHidden((s) => { const n = new Set(s); n.delete(e.id); return n; }) });
    onSwiped('left', e);
  };
  const onSwipeLike = (e: CalendarEvent) => {
    if (isLiked(e)) { toast('もうカレンダーに入っています'); return; }
    setLike(e.id, { liked: true, count: (getLike(e.id)?.count ?? e.likes) + 1 }); // 見本は 0 なので、自分の分の 1 になる
    setTick((n) => n + 1);
    toast('カレンダーに追加しました');
    onSwiped('right', e);
  };

  return (
    <div className="min-h-[100dvh]" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="px-4 pb-2 sticky top-0 z-20" style={{ paddingTop: 8, backgroundColor: 'var(--bg-primary)' }}>
        <div className="flex items-center h-11 gap-2">
          <h1 className="text-[24px] font-extrabold">探す</h1>
          <span className="text-[13px] text-label-secondary truncate">{work}の新着</span>
        </div>
      </div>
      <div className="flex flex-col" style={{ paddingRight: CARD_RIGHT_GAP }}>
        {items.map((e) => (
          <div key={e.id}>
            {/* 左へ払うと非表示、右へ払うと ♡（カレンダーに追加） */}
            <SwipeRow label="非表示" icon={<EyeOff size={16} />} color="#8e8e93" onSwipe={() => onDismiss(e)}
              right={{ label: isLiked(e) ? '追加済み' : 'カレンダーに追加', icon: <Heart size={16} fill="currentColor" />, color: 'var(--accent-color)', onSwipe: () => onSwipeLike(e) }}>
              <ItemCard event={e} layout="wide" workColor="var(--accent-color)" />
            </SwipeRow>
          </div>
        ))}
        {items.length === 0 && (
          <div className="px-6 py-16 text-center">
            <p className="text-[14px] text-label-secondary">新着はすべて非表示にしました</p>
            <button onClick={() => setHidden(new Set())} className="pressable mt-3 text-[14px] font-semibold" style={{ color: 'var(--accent-text)' }}>元に戻す</button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 場面4の前半。締切の3日前の朝9時のロック画面（体験ページで作った図。OS の画面そっくりには描かない）。
 * 通知の文言は src/lib/notifications.ts の「予約締切まであと◯日」（pend1）と同じ
 */
export function LockScene({ item, onTap }: { item: CalendarEvent; onTap: () => void }) {
  const now = new Date();
  const date = now.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'long' });
  const tag = item.workName ? `【${item.workName}】` : '';
  return (
    <div className="guide-lock min-h-[100dvh] flex flex-col items-center px-4" style={{ paddingTop: 56 }}>
      <div className="text-[15px] font-semibold">{date}</div>
      <div className="num text-[76px] font-extrabold leading-none mt-1">9:00</div>
      <button onClick={() => { haptic.select(); onTap(); }} className="guide-lock-notif pressable mt-10 w-full text-left rounded-[18px] p-3 flex gap-3">
        <img src="/icon.svg" alt="" width={36} height={36} className="rounded-[9px] flex-shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between text-[12px] opacity-70"><span>FanHive</span><span>今</span></span>
          <span className="block text-[14px] font-bold leading-snug mt-0.5">{tag}予約締切まであと{LEAD_DAYS}日</span>
          <span className="block text-[13px] leading-snug mt-0.5">「{item.title}」の予約締切が近づいています</span>
        </span>
      </button>
    </div>
  );
}

/** 場面4の後半。通知を押すと、その予定を大きく見せる（第2段階で本物の予定詳細に差し替える） */
export function CardScene({ item }: { item: CalendarEvent }) {
  return (
    <div className="min-h-[100dvh]" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="px-4 pb-2" style={{ paddingTop: 8 }}>
        <div className="flex items-center h-11"><h1 className="text-[20px] font-extrabold">カレンダーに追加した予定</h1></div>
      </div>
      <div style={{ paddingRight: CARD_RIGHT_GAP }}>
        <ItemCard event={item} layout="wide" likedInit workColor="var(--accent-color)" />
      </div>
    </div>
  );
}
