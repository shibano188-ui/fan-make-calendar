import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Heart, Share2, ChevronRight, ChevronLeft, ImageOff, BellRing } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useFeature, isPreorderSoon } from '../../lib/premium';
import { FEATURE_PREMIUM } from '../../lib/constants';
import { todayStr } from '../../design/tokens';
import PromoLine from '../ui/PromoLine';
import type { CalendarEvent } from '../../types';
import type { StoryGroup } from '../../lib/story';
import { deriveStatus, deriveItemType, itemDateLines } from '../../design/tokens';
import { parseImageUrls } from '../../lib/constants';
import { optimizedImage } from '../../lib/image';
import PrBadge from '../PrBadge';
import { getOffers, priceSpan, isStockStale, stockBadge, offerUrl, isSearchPageUrl, isAffiliateUrl, isOfficialOffer } from '../../lib/affiliate';
import type { Offer } from '../../types';
import { useLike, setLike } from '../../lib/likeStore';
import { syncNotifyWithLike } from '../../lib/notifications';
import { likeEffect } from '../../lib/likeEffect';
import { useShareEvent } from '../../hooks/useShareEvent';
import { haptic } from '../../lib/haptics';
import { setStoryAdsSuppressed } from '../../lib/adSuppress';
import StatusBadge from '../ui/StatusBadge';
import OptImg from '../ui/OptImg';
import ReactionButton from '../item/ReactionButton';
import NotifyBell from '../item/NotifyBell';
import WorkBadge from './WorkBadge';
import { useBackToClose } from '../../lib/backStack';

// ホームのストーリー（2026-10-04 柴野）。詳細ページをもとに、1画面で読めるようにしたもの。
// 5秒で次へ進む（画像を読み終えてから数え始める）。押している間は止まる（2026-10-04 柴野「自動で進めよう」）。
// 左3分の1＝前へ・右3分の2＝次へ・下へスワイプ＝閉じる。作品を見終えたら次の作品へ。最後まで見たら閉じる。

export type StoryPosition = { group: number; page: number };

/** 1件を見せる長さ */
const PAGE_MS = 5000;
/** これより長く押したら「止めて見る」。指を離しても次へは進めない */
const HOLD_MS = 250;

function timeAgo(iso?: string): string {
  if (!iso) return '';
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m}分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時間前`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d}日前` : new Date(iso).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' });
}

/** その場で開けるお店（2026-10-04 柴野「在庫ありとか隠さずに、リンクに飛べちゃった方がいい。多すぎるとダメ」）。
 *  詳細ページの代表販路（primaryOffer）と同じ順＝在庫あり・セットでない・公式・安い順で、上の2店だけ。
 *  検索ページは商品が特定できないので、商品ページが1つでもあれば出さない */
const STORY_SHOPS = 2;
function storyShops(e: CalendarEvent): { shown: Offer[]; rest: number } {
  const offers = getOffers(e).filter((o) => o.url);
  const products = offers.filter((o) => !isSearchPageUrl(o.url));
  const base = products.length ? products : offers;
  const out = (o: Offer) => o.inStock === false && !isStockStale(e, o);
  const sorted = [...base].sort((a, b) =>
    (Number(out(a)) - Number(out(b))) ||
    (Number(!!a.isSet) - Number(!!b.isSet)) ||
    (Number(isOfficialOffer(b)) - Number(isOfficialOffer(a))) ||
    (Number(isAffiliateUrl(offerUrl(b))) - Number(isAffiliateUrl(offerUrl(a)))) ||
    ((a.price ?? Infinity) - (b.price ?? Infinity)));
  return { shown: sorted.slice(0, STORY_SHOPS), rest: Math.max(0, offers.length - STORY_SHOPS) };
}

export default function StoryViewer({ groups, initial, onClose, onSeen, onOpenDetail, onLike, likedIds }: {
  groups: StoryGroup[];
  initial: StoryPosition;
  onClose: () => void;
  onSeen: (e: CalendarEvent) => void;
  /** 詳細へ。戻ってきたときに続きから開けるよう、今の位置も渡す */
  onOpenDetail: (e: CalendarEvent, pos: StoryPosition, tab?: 'stock') => void;
  onLike: (e: CalendarEvent, want: boolean) => Promise<{ liked: boolean; count: number } | void>;
  /** 保存済みの予定。ストーリーの予定は全予定の一覧から来るので likedByMe が入っていない */
  likedIds: Set<string>;
}) {
  const [pos, setPos] = useState<StoryPosition>(initial);
  const navigate = useNavigate();
  // Android の戻るで閉じる（前はアプリごと終わっていた）
  useBackToClose(true, onClose);
  const instantAlerts = useFeature('instantAlerts');
  // 押した側に矢印を一瞬出す（戻ったのか進んだのか分かるように）
  const [flash, setFlash] = useState<{ side: 'prev' | 'next'; n: number } | null>(null);
  const flashSide = (side: 'prev' | 'next') => setFlash((f) => ({ side, n: (f?.n ?? 0) + 1 }));
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 350); return () => clearTimeout(t); }, [flash]);
  const group = groups[pos.group];
  const page = group?.pages[pos.page];

  // 開いている間はバナーを伏せ、下の画面がスクロールしないようにする
  useEffect(() => {
    setStoryAdsSuppressed(true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { setStoryAdsSuppressed(false); document.body.style.overflow = prev; };
  }, []);

  useEffect(() => { if (page) onSeen(page.event); }, [page?.event.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 画像を読み終えてから数え始める（読み込み中に進むと、画像を見ないまま次へ行ってしまう）
  // 予定ごとに覚える（表示したあとで「まだ」に戻すと、キャッシュ済みの画像は先に読み終わっていて止まったままになる）
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const loaded = !page || !parseImageUrls(page.event.imageUrl)[0] || loadedId === page.event.id;
  const setLoaded = () => { if (page) setLoadedId(page.event.id); };
  // 押している間・アプリが裏に回っている間は止める
  const [holding, setHolding] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  const paused = holding || hidden || !loaded;
  // 次の予定の画像を先に読んでおく（めくった瞬間に出るように）
  useEffect(() => {
    const following = group?.pages[pos.page + 1]?.event ?? groups[pos.group + 1]?.pages[groups[pos.group + 1]?.start ?? 0]?.event;
    const src = parseImageUrls(following?.imageUrl)[0];
    if (src) { const im = new Image(); im.src = optimizedImage(src, 828); }
  }, [pos.group, pos.page]); // eslint-disable-line react-hooks/exhaustive-deps

  /** byTap: 押してめくったときだけ振動させる（5秒ごとに鳴るとうるさい） */
  const next = (byTap = true) => {
    if (!group) return onClose();
    if (byTap) { haptic.select(); flashSide('next'); }
    if (pos.page < group.pages.length - 1) return setPos({ group: pos.group, page: pos.page + 1 });
    // 次の作品へ（中身のある作品だけ）。最後まで見たら閉じる
    for (let g = pos.group + 1; g < groups.length; g++) {
      if (groups[g].pages.length) return setPos({ group: g, page: groups[g].start });
    }
    onClose();
  };
  const prev = () => {
    haptic.select();
    flashSide('prev');
    if (pos.page > 0) return setPos({ group: pos.group, page: pos.page - 1 });
    for (let g = pos.group - 1; g >= 0; g--) {
      if (groups[g].pages.length) return setPos({ group: g, page: groups[g].pages.length - 1 });
    }
  };

  // 押した位置で前後を決める。ボタン・リンクを押したときはめくらない。長押し（止めて見た）のあとはめくらない
  const pressAt = useRef(0);
  const onPointerDown = (ev: React.PointerEvent) => {
    if ((ev.target as HTMLElement).closest('button, a, [role="button"]')) return;
    pressAt.current = Date.now();
    setHolding(true);
  };
  const onPointerUp = () => setHolding(false);
  const onTap = (ev: React.MouseEvent) => {
    if ((ev.target as HTMLElement).closest('button, a, [role="button"]')) return;
    if (Date.now() - pressAt.current > HOLD_MS) return;
    const x = ev.clientX / window.innerWidth;
    if (x < 1 / 3) prev(); else next();
  };
  // 下へスワイプで閉じる
  const touchY = useRef<number | null>(null);
  const onTouchStart = (ev: React.TouchEvent) => { touchY.current = ev.touches[0].clientY; };
  const onTouchEnd = (ev: React.TouchEvent) => {
    if (touchY.current != null && ev.changedTouches[0].clientY - touchY.current > 90) onClose();
    touchY.current = null;
  };

  if (!group || !page) return null;
  const e = page.event;
  const type = deriveItemType(e);
  const img = parseImageUrls(e.imageUrl)[0];
  const span = priceSpan(e);
  const price = span ? `¥${span.min.toLocaleString()}${span.max > span.min ? '〜' : ''}` : null;
  const shops = storyShops(e);

  // 下のタブ（z-[100]）より上に出す。親の重なり順に左右されないよう body の直下に描く
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="ストーリー" className="fixed inset-0 z-[110] flex flex-col select-none" style={{ backgroundColor: 'var(--bg-primary)' }}
      onClick={onTap} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
      onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={onPointerUp}>
      <style>{'@keyframes story-fill { from { width: 0% } to { width: 100% } } @keyframes story-flash { from { opacity: 0.9 } to { opacity: 0 } }'}</style>
      {flash && (
        <span key={flash.n} className="fixed top-1/2 -translate-y-1/2 z-[1] w-14 h-14 rounded-full flex items-center justify-center pointer-events-none"
          style={{ [flash.side === 'prev' ? 'left' : 'right']: 12, backgroundColor: 'rgba(0,0,0,0.45)', color: '#fff', animation: 'story-flash 0.35s ease-out forwards' }}>
          {flash.side === 'prev' ? <ChevronLeft size={32} /> : <ChevronRight size={32} />}
        </span>
      )}
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col min-h-0" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
        {/* 進み具合（1本＝1予定）。今の1本が5秒で埋まり、埋まったら次へ。
            多すぎると線が見えないので、21件からは今の1件の線だけにする。
            何件目かは常に大きく出す（戻ったのか進んだのか分かりにくかった） */}
        <div className="flex items-center gap-2 px-3">
          {group.pages.length <= 20 ? (
            <div className="flex-1 flex gap-1">
              {group.pages.map((p, i) => (
                <span key={p.event.id} className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }}>
                  {i < pos.page && <span className="block h-full w-full" style={{ backgroundColor: 'var(--label-primary)' }} />}
                  {i === pos.page && <ProgressFill key={`${pos.group}-${pos.page}`} paused={paused} onDone={() => next(false)} />}
                </span>
              ))}
            </div>
          ) : (
            <span className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }}>
              <ProgressFill key={`${pos.group}-${pos.page}`} paused={paused} onDone={() => next(false)} />
            </span>
          )}
          <span className="flex-shrink-0 px-2 py-0.5 rounded-full text-[14px] font-bold tabular-nums" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
            {pos.page + 1}<span className="text-label-tertiary font-semibold"> / {group.pages.length}</span>
          </span>
        </div>
        <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
          <WorkBadge title={group.title} color={group.color} image={group.image} size={32} />
          <span className="text-[14px] font-semibold truncate">{group.title}</span>
          <span className="text-[12px] text-label-tertiary flex-shrink-0">{timeAgo(e.createdAt)}</span>
          <button onClick={onClose} aria-label="閉じる" className="pressable tap-44 ml-auto p-1"><X size={24} /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden px-4 flex flex-col">
          {/* なぜ出ているか（締切まであと2日・今週発売・人気・新着）を画像の上に大きく */}
          {(page.badge || (group.key === 'week' && e.workName)) && (
            <div className="flex items-center gap-2 mb-2 min-w-0">
              {page.badge && (
                <span className="flex-shrink-0 text-[15px] font-bold rounded-full px-3 py-1"
                  style={page.badge === '新着' || page.badge === '再入荷'
                    ? { backgroundColor: 'var(--color-destructive)', color: '#fff' }
                    : { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                  {page.badge}
                </span>
              )}
              {group.key === 'week' && e.workName && <span className="text-[13px] text-label-secondary truncate">{e.workName}</span>}
            </div>
          )}
          {/* 予定ごとに作り直す。同じ img を使い回すと、次の画像を読み終えるまで前の予定の画像が出たままになる */}
          {/* 小さい画面（SE）では画像の方を縮めて、下の文字とお店が切れないようにする（前はタイトルが潰れて消えていた） */}
          <div key={e.id} className="w-full rounded-[12px] overflow-hidden bg-fill-3 flex items-center justify-center min-h-[120px]" style={{ height: '36vh' }}>
            {img
              ? <OptImg src={img} w={828} alt={e.title} className="w-full h-full object-contain"
                  style={{ opacity: loaded ? 1 : 0, transition: 'opacity 0.15s' }}
                  onLoad={setLoaded} onError={setLoaded} />
              : <ImageOff size={32} className="text-label-tertiary" />}
          </div>
          <div className="flex-shrink-0 flex flex-col">
          <div className="mt-3 flex items-center gap-1.5 flex-wrap">
            <StatusBadge status={deriveStatus(e)} type={type} />
            {/* お店のリンク（広告を含む）を出すときは PR の印 */}
            {shops.shown.length > 0 && <PrBadge />}
          </div>
          <div className="mt-1.5 text-[18px] font-bold leading-snug line-clamp-3">{e.title}</div>
          <div className="mt-1 text-[13px] text-label-secondary">{itemDateLines(e).join(' / ')}</div>
          {price && <div className="mt-1 text-[20px] font-bold" style={{ color: 'var(--accent-text)' }}>{price}</div>}
          {/* お店はその場で開ける（2店まで）。ほかは詳細の在庫タブへ */}
          {shops.shown.length > 0 && (
            <div className="mt-2 flex flex-col gap-1.5">
              {shops.shown.map((o, i) => {
                const b = !isStockStale(e, o) && stockBadge(o);
                const color = b && (b.tone === 'ok' ? 'var(--color-success)' : b.tone === 'out' ? 'var(--color-destructive)' : 'var(--status-info)');
                return (
                  <a key={`${i}-${o.url}`} href={offerUrl(o)} target="_blank" rel="noopener nofollow" onClick={() => haptic.select()}
                    className="pressable flex items-center gap-2 rounded-[10px] px-3 py-2" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                    <span className="flex-1 min-w-0 text-[13px] truncate" style={b && b.tone === 'out' ? { opacity: 0.55 } : undefined}>
                      {o.label && <span className="font-semibold">{o.label}<span className="text-label-tertiary font-normal"> ・ </span></span>}
                      {o.retailer || 'お店'}{isSearchPageUrl(o.url) && o.label !== '検索結果' ? '（検索）' : ''}
                    </span>
                    {b && <span className="flex-shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ color: color as string, background: 'var(--fill-secondary, rgba(120,120,128,0.16))' }}>{b.text}</span>}
                    <span className="flex-shrink-0 text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>{o.price ? `¥${o.price.toLocaleString()}` : '開く ↗'}</span>
                  </a>
                );
              })}
              {shops.rest > 0 && (
                <button onClick={() => { haptic.select(); onOpenDetail(e, pos, 'stock'); }}
                  className="pressable self-start flex items-center gap-0.5 text-[12px] text-label-secondary">
                  ほか{shops.rest}店を見る<ChevronRight size={14} className="text-label-tertiary" />
                </button>
              )}
            </div>
          )}
          {/* 受付開始の即時通知の案内（無料の人・予約受付がこれから始まるグッズだけ）。押したら閉じて課金の案内へ */}
          {FEATURE_PREMIUM && !instantAlerts && isPreorderSoon({ type, preorderStart: e.preorderStart }, todayStr()) && (
            <PromoLine className="mt-2" icon={<BellRing size={15} />} text="予約受付が始まった瞬間に通知" badge="プレミアム"
              onClick={() => { onClose(); navigate('/premium'); }} />
          )}
          </div>
        </div>

        <div className="px-4 pt-2" style={{ paddingBottom: 'calc(var(--sab) + 14px)' }}>
          <StoryActions event={e} likedInit={likedIds.has(e.id)} onLike={(want) => onLike(e, want)} />
          <button onClick={() => { haptic.select(); onOpenDetail(e, pos); }}
            className="pressable w-full mt-3 py-3 rounded-full text-[15px] font-semibold"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
            詳細を見る
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 今の1件の進み具合。CSS のアニメーションで埋め、止めるときは animation-play-state で止める */
function ProgressFill({ paused, onDone }: { paused: boolean; onDone: () => void }) {
  return (
    <span className="block h-full" onAnimationEnd={onDone}
      style={{ backgroundColor: 'var(--label-primary)', animation: `story-fill ${PAGE_MS}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }} />
  );
}

/** 詳細ページと同じ操作の列（いいね・リアクション・通知・共有）。いいねで FanHive のカレンダーに入る */
function StoryActions({ event, likedInit, onLike }: { event: CalendarEvent; likedInit: boolean; onLike: (want: boolean) => Promise<{ liked: boolean; count: number } | void> }) {
  const { liked, count } = useLike(event.id, { liked: likedInit, count: event.likes ?? 0 });
  const shareEvent = useShareEvent();
  const like = async (el?: HTMLElement) => {
    const prev = { liked, count };
    if (!liked && el) likeEffect(el);
    setLike(event.id, { liked: !prev.liked, count: prev.count + (prev.liked ? -1 : 1) });
    const notify = syncNotifyWithLike(event, !prev.liked);
    try { const r = await onLike(!prev.liked); if (r && typeof r === 'object') setLike(event.id, r); }
    catch { setLike(event.id, prev); }
    await notify;
  };
  return (
    <div className="flex items-center justify-around py-2 rounded-[12px] border border-subtle" style={{ backgroundColor: 'var(--bg-secondary)' }}>
      <button onClick={(ev) => { haptic.select(); void like(ev.currentTarget); }} className="pressable flex flex-col items-center gap-0.5" aria-label="いいね">
        <Heart size={22} fill={liked ? 'var(--accent-color)' : 'none'} style={{ color: liked ? 'var(--accent-color)' : 'var(--label-secondary)' }} />
        <span className="text-[10px] text-label-tertiary leading-none">{count > 0 ? count : 'いいね'}</span>
      </button>
      <ReactionButton eventId={event.id} size={22} variant="labeled" />
      <NotifyBell event={event} liked={liked} onSave={() => like()} variant="labeled" />
      <button onClick={() => { haptic.select(); void shareEvent(event, event.workName); }} className="pressable flex flex-col items-center gap-0.5" aria-label="共有">
        <Share2 size={22} className="text-label-secondary" />
        <span className="text-[10px] text-label-tertiary leading-none">共有</span>
      </button>
    </div>
  );
}
