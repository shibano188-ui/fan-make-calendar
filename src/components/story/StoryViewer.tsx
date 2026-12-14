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

import { optimizedImage, displayImageUrls } from '../../lib/image';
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
import { loadHintsSeen, markHintsSeen } from '../../lib/hintsSeen';

// ホームのストーリー（2026-10-04 柴野）。詳細ページをもとに、1画面で読めるようにしたもの。
// 自分でめくる（2026-12-03 柴野）。前は5秒で自動で進めていたが、
//   ・端末の「動きを減らす」（Android のアニメーション削除・省電力など）が有効だと、index.css でアニメーションが 0.01ms になり、
//     全件が一瞬で流れて閉じていた（「まとめて見るが走馬灯のように流れる」の報告）
//   ・スタンプを選んでいる間・詳細を見ようとしている間にも進んでしまった
// 左右のはし（4分の1ずつ）＝前へ・次へ／横にスワイプ＝前へ・次へ／真ん中＝詳細へ／下へスワイプ＝閉じる。
// 作品を見終えたら次の作品へ。最後まで見たら閉じる。初めて開いたときだけ、めくり方を重ねて出す。

export type StoryPosition = { group: number; page: number };

/** 左右のはしの幅（画面の幅に対して）。ここを押すと前へ・次へ */
const EDGE = 0.25;
const HINT_ID = 'story-paging';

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
  /** 1件見るたび。pos はどこまで見たかを覚えるのに使う */
  onSeen: (e: CalendarEvent, pos: StoryPosition) => void;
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

  useEffect(() => { if (page) onSeen(page.event, pos); }, [page?.event.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 画像は読み終えてから出す（前の予定の画像が残って見えないように）
  // 予定ごとに覚える（表示したあとで「まだ」に戻すと、キャッシュ済みの画像は先に読み終わっていて止まったままになる）
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const loaded = !page || !displayImageUrls(page.event.imageUrl, page.event.authorId)[0] || loadedId === page.event.id;
  const setLoaded = () => { if (page) setLoadedId(page.event.id); };
  // めくり方の案内（初めてのときだけ。どこかを押したら消える）
  const [hint, setHint] = useState(() => !loadHintsSeen().has(HINT_ID));
  // 次の予定の画像を先に読んでおく（めくった瞬間に出るように）
  useEffect(() => {
    const following = group?.pages[pos.page + 1]?.event ?? groups[pos.group + 1]?.pages[groups[pos.group + 1]?.start ?? 0]?.event;
    const src = displayImageUrls(following?.imageUrl)[0];
    if (src) { const im = new Image(); im.src = optimizedImage(src, 828); }
  }, [pos.group, pos.page]); // eslint-disable-line react-hooks/exhaustive-deps

  const next = () => {
    if (!group) return onClose();
    haptic.select();
    flashSide('next');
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

  // 押した位置で決める。はし＝前へ・次へ、真ん中＝詳細へ。ボタン・リンクを押したときは何もしない。
  // スタンプの選択など、ここから開いた別の層（portal）を押したときも React では親へ伝わってくるので、この画面の中だけを見る
  const onTap = (ev: React.MouseEvent) => {
    if (!ev.currentTarget.contains(ev.target as Node)) return;
    if (hint) { setHint(false); markHintsSeen(HINT_ID); return; }
    if ((ev.target as HTMLElement).closest('button, a, [role="button"]')) return;
    if (swiped.current) { swiped.current = false; return; }
    const x = ev.clientX / window.innerWidth;
    if (x < EDGE) prev();
    else if (x > 1 - EDGE) next();
    else if ((ev.target as HTMLElement).closest('[data-story-body]')) { if (page) { haptic.select(); onOpenDetail(page.event, pos); } }
  };
  // 横にスワイプ＝前へ・次へ、下へスワイプ＝閉じる
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const onTouchStart = (ev: React.TouchEvent) => {
    if (!ev.currentTarget.contains(ev.target as Node)) return;
    touch.current = { x: ev.touches[0].clientX, y: ev.touches[0].clientY };
    swiped.current = false;
  };
  const onTouchEnd = (ev: React.TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = ev.changedTouches[0].clientX - t.x;
    const dy = ev.changedTouches[0].clientY - t.y;
    if (dy > 90 && dy > Math.abs(dx)) { onClose(); return; }
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped.current = true;
      if (hint) { setHint(false); markHintsSeen(HINT_ID); }
      if (dx < 0) next(); else prev();
    }
  };

  if (!group || !page) return null;
  const e = page.event;
  const type = deriveItemType(e);
  const img = displayImageUrls(e.imageUrl, e.authorId)[0];
  const span = priceSpan(e);
  const price = span ? `¥${span.min.toLocaleString()}${span.max > span.min ? '〜' : ''}` : null;
  const shops = storyShops(e);

  // 下のタブ（z-[100]）より上に出す。親の重なり順に左右されないよう body の直下に描く
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="ストーリー" className="fixed inset-0 z-[110] flex flex-col select-none" style={{ backgroundColor: 'var(--bg-primary)' }}
      onClick={onTap} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <style>{'@keyframes story-flash { from { opacity: 0.9 } to { opacity: 0 } }'}</style>
      {flash && (
        <span key={flash.n} className="fixed top-1/2 -translate-y-1/2 z-[1] w-14 h-14 rounded-full flex items-center justify-center pointer-events-none"
          style={{ [flash.side === 'prev' ? 'left' : 'right']: 12, backgroundColor: 'rgba(0,0,0,0.45)', color: '#fff', animation: 'story-flash 0.35s ease-out forwards' }}>
          {flash.side === 'prev' ? <ChevronLeft size={32} /> : <ChevronRight size={32} />}
        </span>
      )}
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col min-h-0" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
        {/* 進み具合（1本＝1予定）。見た分と今の1本を塗る。
            多すぎると線が見えないので、21件からは全体のうちどこまで来たかの1本にする。
            何件目かは常に大きく出す（戻ったのか進んだのか分かりにくかった） */}
        <div className="flex items-center gap-2 px-3">
          {group.pages.length <= 20 ? (
            <div className="flex-1 flex gap-1">
              {group.pages.map((p, i) => (
                <span key={p.event.id} className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }}>
                  {i <= pos.page && <span className="block h-full w-full" style={{ backgroundColor: 'var(--label-primary)' }} />}
                </span>
              ))}
            </div>
          ) : (
            <span className="flex-1 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-secondary, rgba(120,120,128,0.24))' }}>
              <span className="block h-full" style={{ width: `${((pos.page + 1) / group.pages.length) * 100}%`, backgroundColor: 'var(--label-primary)' }} />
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

        <div data-story-body className="flex-1 min-h-0 overflow-hidden px-4 flex flex-col">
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
          <div key={e.id} className="relative w-full rounded-[12px] overflow-hidden bg-fill-3 flex items-center justify-center min-h-[120px]" style={{ height: '36vh' }}>
            {img
              ? <OptImg src={img} w={828} alt={e.title} className="w-full h-full object-contain"
                  style={{ opacity: loaded ? 1 : 0, transition: 'opacity 0.15s' }}
                  onLoad={setLoaded} onError={setLoaded} />
              : <ImageOff size={32} className="text-label-tertiary" />}
            {/* はしを押すとめくれることの目印 */}
            <ChevronLeft size={22} className="absolute left-1 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--label-tertiary)', opacity: 0.7 }} />
            <ChevronRight size={22} className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--label-tertiary)', opacity: 0.7 }} />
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
      {/* 初めてのときのめくり方。どこかを押すか、スワイプしたら消える */}
      {hint && (
        <div className="fixed inset-0 z-[2] flex text-white text-[15px] font-bold" style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <div className="flex flex-col items-center justify-center gap-1" style={{ width: `${EDGE * 100}%`, borderRight: '1px dashed rgba(255,255,255,0.5)' }}>
            <ChevronLeft size={32} />前へ
          </div>
          <div className="flex-1 flex flex-col items-center justify-center">タップで詳細</div>
          <div className="flex flex-col items-center justify-center gap-1" style={{ width: `${EDGE * 100}%`, borderLeft: '1px dashed rgba(255,255,255,0.5)' }}>
            <ChevronRight size={32} />次へ
          </div>
        </div>
      )}
    </div>,
    document.body,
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
