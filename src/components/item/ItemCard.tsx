import { useState } from 'react';
import { Check, Heart, Lock, Palette } from 'lucide-react';
import NoImageArt from './NoImageArt';
import type { CalendarEvent } from '../../types';
import { useLike } from '../../lib/likeStore';
import { sendLike } from '../../lib/likeQueue';
import { deriveStatus, deriveItemType, itemDateLines, todayStr } from '../../design/tokens';
import { countdownLabel } from '../../lib/relativeDay';
import { parseCategories, LIKED_EVENT } from '../../lib/constants';
import { isBirthdayEvent, birthdayName, birthdayWording } from '../../lib/birthday';
import BirthdayArt from '../birthday/BirthdayArt';
import { likeEffect } from '../../lib/likeEffect';
import { primaryOffer, getOffers, priceSpan, isStockStale } from '../../lib/affiliate';
import StatusBadge from '../ui/StatusBadge';
import OptImg from '../ui/OptImg';
import ReactionButton from './ReactionButton';
import NotifyBell from './NotifyBell';
import { displayImageUrls } from '../../lib/image';

interface Props {
  event: CalendarEvent;
  /** wide＝1行に1件の大きいカード（探すのグッズ）。画像を大きく、締切までの日数と販路の在庫まで出す */
  layout?: 'grid' | 'list' | 'wide' | 'compact';
  isNew?: boolean;
  /** 見た印（ホームの新着で、開いて戻ってきたもの） */
  viewed?: boolean;
  likedInit?: boolean;
  /** 作品ごとの色。カード左端の縦バーで示す。未指定なら表示しない。 */
  workColor?: string;
  onOpen?: () => void;
  /** want … 押したあとの状態（♡を付ける＝true） */
  onLike?: (want: boolean) => void | Promise<{ liked: boolean; count: number } | void>;
  onCalendar?: () => void;
  /** カレンダーの中のカードだけ渡す。色とアイコンを選ぶボタンが出る */
  onStyle?: () => void;
}

function yen(n?: number): string {
  return n != null ? `¥${n.toLocaleString()}` : '';
}

const SEASON_KANJI: Record<string, string> = { 春頃: '春', 夏頃: '夏', 秋頃: '秋', 冬頃: '冬' };

// 日めくりバッジの上段(月)・下段(日 or ラベル)を決める。予約日を最優先。
// 期間がある場合は日部分に「〜」を付ける（開始日のみ→"20〜"、締切のみ→"〜22"）。
function badgeDate(e: CalendarEvent): { top: string; bottom: string } {
  if (e.preorderStart || e.preorderEnd) {
    if (e.preorderStart) {
      const [, m, d] = e.preorderStart.split('-');
      // 終了日未入力でも受付は期間もの（発売日まで等）なので、単日受付でない限り「〜」を付ける
      const single = e.preorderEnd === e.preorderStart;
      return { top: `${+m}月`, bottom: `${+d}${single ? '' : '〜'}` };
    }
    const [, m, d] = e.preorderEnd!.split('-');
    return { top: `${+m}月`, bottom: `〜${+d}` };
  }
  if (e.dateLabel) {
    if (SEASON_KANJI[e.dateLabel]) return { top: SEASON_KANJI[e.dateLabel], bottom: '頃' };
    const m = e.date ? +e.date.split('-')[1] : null;
    // 「中」＝月のみ（日部分なし）は月だけ表示。上旬/中旬/下旬は月＋ラベル。
    if (e.dateLabel === '中') return { top: '', bottom: m ? `${m}月` : '未定' };
    return { top: m ? `${m}月` : '', bottom: e.dateLabel };
  }
  if (e.date) {
    const [, m, d] = e.date.split('-');
    const range = !!e.endDate && e.endDate !== e.date;
    return { top: `${+m}月`, bottom: `${+d}${range ? '〜' : ''}` };
  }
  return { top: '', bottom: '未定' };
}

/** 画像右下に重ねる日めくりカレンダー風の日付バッジ。 */
function DateBadge({ event }: { event: CalendarEvent }) {
  const { top, bottom } = badgeDate(event);
  const bottomBig = /^〜?\d+〜?$/.test(bottom); // 数字の日(〜付き含む)は大きく、ラベルは小さく
  return (
    <div className="absolute bottom-1.5 right-1.5 w-10 rounded-[8px] overflow-hidden shadow-md" style={{ backgroundColor: '#fff' }}>
      {top ? (
        <div className="text-center text-[11px] font-bold leading-none py-[3px]" style={{ backgroundColor: 'var(--color-destructive)', color: '#fff' }}>{top}</div>
      ) : null}
      <div className={`text-center font-bold leading-none py-1 ${bottomBig ? 'text-[17px]' : 'text-[13px]'}`} style={{ color: '#1a1a1a' }}>
        {bottom}
      </div>
    </div>
  );
}

/** 「締切まであと16日」→ 上段「締切まで」下段「あと16日」。画像の下の細い幅に収めるため2段に分ける。
 *  「本日開催」「本日まで」のように分けられないものは1段で出す。 */
export function splitCountdown(text: string | null): { label: string; value: string } | null {
  if (!text) return null;
  // 「発売まで」／「あと12日」「あと約3か月」の2行に分ける
  const m = text.match(/^(.+?まで)(あと.+)$/);
  return m ? { label: m[1], value: m[2] } : { label: '', value: text };
}

/** 「あと12日」の数字だけを大きく */
function CountdownValue({ text }: { text: string }) {
  const m = text.match(/^(あと約?)(\d+)(.+)$/);
  if (!m) return <span className="text-[17px] font-extrabold">{text}</span>;
  return (
    <span className="font-extrabold">
      {m[1] === 'あと約' && <span className="text-[13px]">約</span>}
      <span className="num text-[28px] leading-none tracking-[-0.03em]">{m[2]}</span>
      <span className="text-[13px] ml-0.5">{m[3]}</span>
    </span>
  );
}

/** カテゴリの名前（2026-12-16 色の点はやめた。作品の色の点と見分けがつかないため）。複数サブカテゴリは全部表示（親「グッズ」は種別がある時だけ省く）。 */
function CategoryLine({ event }: { event: CalendarEvent }) {
  let cats = parseCategories(event.category);
  if (cats.length > 1) cats = cats.filter((c) => c !== 'グッズ');
  return (
    <div className="flex items-center gap-1 text-[11px] text-label-secondary truncate min-h-[1.25em]">
      <span className="truncate">{cats.join('・')}</span>
    </div>
  );
}

/** 探す/ホームの基本カード。メルカリ流＝画像が主役・価格を最強・枠線で区切り。 */
export default function ItemCard({ event, layout = 'grid', isNew, viewed, likedInit, workColor, onOpen, onLike, onStyle }: Props) {
  const type = deriveItemType(event);
  const status = deriveStatus(event);
  // 種類違いが並ぶ予定は「¥330〜」（カードは狭いので下限だけ。幅は詳細ページで出す）。＋αで直した値段（幅も）を優先
  const span = priceSpan(event);
  const price = span ? `${yen(span.min)}${span.max > span.min ? '〜' : ''}` : '';
  const isSet = !!primaryOffer(getOffers(event))?.isSet;
  const setTag = <span className="text-[9px] font-bold text-label-secondary px-1 py-px rounded flex-shrink-0" style={{ background: 'var(--fill-secondary, rgba(120,120,128,0.16))' }}>セット</span>;
  // 購入導線はカードに出さず詳細ページに一本化（PR表記＝「広告を含みます」を購入リンク直近に置くため）。
  const [imgError, setImgError] = useState(false);
  // 共有ストアで状態を持ち、詳細ページや他タイルと同期する
  const { liked, count: likeCount } = useLike(event.id, {
    liked: likedInit ?? !!event.likedByMe,
    count: event.likes ?? 0,
  });
  // 「いいね＝カレンダーに追加」は likeEffect のサーキットライン（タブへ走る線）が毎回教える
  // 続けて押しても順番に保存する（同時に送ると、最後に押した向きと逆の表示で終わることがあった）。
  // 通知の許可もここで聞く。ベルから来たときは、聞き終えてからベルの処理へ戻る（lib/likeQueue.ts）
  const handleLike = async () => {
    await sendLike(event, !liked, liked, async (want) => {
      const r = await onLike?.(want);
      return r && typeof r === 'object' ? r : undefined;
    });
  };
  const firstImg = displayImageUrls(event.imageUrl, event.authorId)[0];
  const showImg = !!firstImg && !imgError;
  // 画像の代わりに日付の券が出ている行では、券と「あと◯日」で分かることを重ねて書かない（2026-12-17）
  const ticket = !showImg && !isBirthdayEvent(event);
  const dateLines = itemDateLines(event);
  const sameAsTicket = ticket && !!event.date && !event.dateLabel && !event.time && !event.preorderStart && !event.preorderEnd && (!event.endDate || event.endDate === event.date);

  // 商品画像は切らずに全体を見せる（2026-11-06 柴野「見切れは気になる」）。
  // grid も切らない: アニメイト（A8）の規約で、商品画像は「縦横比を変えずに縮小のみ」（2026-12-09）
  const contain = true;
  const Thumb = (
    // data-fly-art: ♡ を押したとき、この絵がカレンダーへ飛ぶ（lib/likeFly.ts）
    <div data-fly-art className="relative w-full h-full flex items-center justify-center overflow-hidden" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
      {showImg ? (
        <OptImg
          src={firstImg}
          w={384}
          alt={event.title}
          loading="lazy"
          onError={() => setImgError(true)}
          className={`w-full h-full ${contain ? 'object-contain' : 'object-cover'}`}
        />
      ) : isBirthdayEvent(event) ? (
        // 画像のない誕生日は、名前入りのケーキの絵
        <BirthdayArt name={birthdayName(event.title)} color={workColor} className="w-full h-full" />
      ) : (
        // 画像のない予定は、作品の色の券（2026-12-17）
        <NoImageArt category={event.category} color={workColor} event={event} />
      )}
      <div className="absolute top-1.5 left-1.5">
        {/* キャラの誕生日には「開催前」などの段階を出さない（誕生日は1日だけ。詳細でも段階の流れは出していない） */}
        {!isBirthdayEvent(event) && !(ticket && layout !== 'grid' && status === 'sale_soon') && <StatusBadge status={status} type={type} />}
      </div>
      {isNew && (
        <span className="absolute top-1.5 right-1.5 text-[11px] font-bold rounded-full px-1.5 py-0.5" style={{ backgroundColor: 'var(--color-destructive)', color: '#fff' }}>{event.restockedAt ? '再入荷' : '新着'}</span>
      )}
      {viewed && !isNew && (
        <span aria-label="見た" className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
          <Check size={13} strokeWidth={3} />
        </span>
      )}
    </div>
  );

  // 予定パネル（探すのグッズ・イベント、カレンダーの一覧で共通）。
  // 左＝画像とその下に「あと◯日」、右＝文字、右下にいいね・リアクション・通知を大きめにまとめる。
  // 購入リンクは出さない（PR表記が要るので詳細ページに一本化したまま）。
  // compact＝ホーム用に少し低くしたもの（画像を小さく・タイトルは2行まで）
  if (layout === 'list' || layout === 'wide' || layout === 'compact') {
      const cdText = countdownLabel(event, type === 'goods', todayStr());
      const countdown = splitCountdown(isBirthdayEvent(event) ? birthdayWording(cdText) : cdText);
    const left = countdown?.label === '締切まで' ? Number(countdown.value.match(/^あと(\d+)日$/)?.[1] ?? NaN) : NaN;
    const urgent = left <= 3 || /^本日.*(締切|まで)/.test(countdown?.value ?? '');
    const offer = primaryOffer(getOffers(event));
    // 節目（予約開始・終了・発売）より前に取ったきりの在庫は出さない（isStockStale）
    const stock = offer && !isStockStale(event, offer) && (offer.inStock === false ? '売り切れ' : offer.stockLabel || (offer.inStock ? '在庫あり' : ''));
    // 2026-11-07 デザインの一新: 箱（枠線・薄い地・左の作品の色の線）をやめ、白地に下の細い線で区切る。
    // 作品の色は作品名の前の点に。あと○日と値段は数字の書体で大きく
    return (
      <div data-skin-part="card" data-card-id={event.id} data-status={status} data-layout="list"
        className="py-3 flex gap-3.5" style={{ backgroundColor: 'var(--bg-primary)', borderBottom: '0.5px solid var(--separator)' }}>
        <button onClick={onOpen} className={`pressable flex-shrink-0 ${layout === 'compact' ? 'w-[108px]' : 'w-[128px]'} flex flex-col items-stretch`}>
          <div data-skin-part="card-media" className={`${layout === 'compact' ? 'w-[108px] h-[108px]' : 'w-[128px] h-[128px]'} rounded-[12px] overflow-hidden`}>{Thumb}</div>
        </button>
        <div className="flex-1 min-w-0 flex flex-col">
          <button onClick={onOpen} className="pressable text-left">
            {/* あと何日か。一覧でいちばん見たい所なので、右の列の先頭に大きく（2026-12-16。前は画像の下に小さく出していた）。
                締切が3日以内だけ赤 */}
            {countdown && (
              <div data-skin-part="card-countdown" className="flex items-baseline gap-1.5 leading-none mb-1.5"
                style={{ color: urgent ? 'var(--color-destructive)' : 'var(--label-primary)' }}>
                {countdown.label && <span className="text-[13px] font-bold">{countdown.label}</span>}
                <CountdownValue text={countdown.value} />
              </div>
            )}
            {event.workName && (
              <div data-skin-part="card-work" className="flex items-center gap-1.5 text-[11px] font-bold text-label-secondary min-w-0">
                {workColor && <span aria-hidden className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: workColor }} />}
                <span className="truncate">{event.workName}</span>
              </div>
            )}
            {/* 自分用の予定の印。「自分にしか見えない」が一目で分かるよう鍵を添える */}
            {event.personal && (
              <span className="inline-flex items-center gap-0.5 self-start mt-0.5 px-1.5 py-[1px] rounded-full text-[11px] font-bold"
                style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)' }}>
                <Lock size={9} strokeWidth={2.6} aria-hidden /> 自分だけ
              </span>
            )}
            <div data-skin-part="card-title" className={`mt-0.5 text-[15px] font-bold leading-snug ${layout === 'compact' ? 'line-clamp-2' : 'line-clamp-3'}`}>{event.title}</div>
            <CategoryLine event={event} />
            {price && <div data-skin-part="card-price" className="num text-[20px] font-extrabold mt-1 flex items-center gap-1">{price}{isSet && setTag}</div>}
            {!sameAsTicket && <div data-skin-part="card-date" className="text-[13px] text-label-secondary mt-0.5">{dateLines.join(' / ')}</div>}
            {offer?.retailer && (
              <div className="text-[13px] text-label-secondary mt-0.5 truncate">
                {offer.retailer}
                {stock && <span className="ml-1.5 font-bold" style={{ color: offer.inStock === false ? 'var(--color-destructive)' : 'var(--label-primary)' }}>{stock}</span>}
              </div>
            )}
          </button>
          <div className="mt-auto pt-2 flex justify-end"><CardActions liked={liked} likeCount={likeCount} onLike={handleLike} event={event} onStyle={onStyle} large /></div>
        </div>
      </div>
    );
  }

  // grid（枠線つきカード・画像は正方形で固定・アクションは必ず最下段）
  return (
    <div data-skin-part="card" data-card-id={event.id} data-status={status} data-layout="grid"
      className="flex flex-col h-full rounded-[12px] border border-subtle overflow-hidden bg-bg-secondary"
      style={workColor ? { borderLeft: `3px solid ${workColor}` } : undefined}>
      <button onClick={onOpen} className="pressable text-left flex flex-col">
        <div data-skin-part="card-media" className="w-full aspect-square relative">{Thumb}<DateBadge event={event} /></div>
        <div className="px-2 pt-1.5">
          <div data-skin-part="card-work" className="text-[11px] text-label-secondary truncate min-h-[1.25em]">{event.workName ?? ''}</div>
          <div data-skin-part="card-title" className="text-[13px] font-normal leading-snug line-clamp-2 min-h-[2.75em]">{event.title}</div>
          <CategoryLine event={event} />
          <div data-skin-part="card-price" className="text-[15px] font-bold mt-0.5 min-h-[1.4em] flex items-center gap-1" style={{ color: 'var(--accent-text)' }}>{price}{price && isSet && setTag}</div>
        </div>
      </button>
      <div className="px-2 pb-2 pt-1 mt-auto">
        <CardActions liked={liked} likeCount={likeCount} onLike={handleLike} event={event} onStyle={onStyle} />
      </div>
    </div>
  );
}

/** large＝予定パネル用（よく押すので大きめ・間隔も広め）。ホームの2列は今の大きさのまま */
function CardActions({ liked, likeCount, onLike, event, onStyle, large }: { liked?: boolean; likeCount?: number; onLike?: () => void; event: CalendarEvent; onStyle?: () => void; large?: boolean }) {
  const size = large ? 23 : 18;
  const styleButton = onStyle && (
    <button onClick={(e) => { e.stopPropagation(); onStyle(); }} aria-label="予定の色とアイコン" className="pressable tap-44 flex items-center text-label-secondary">
      <Palette size={size} />
    </button>
  );
  // 自分用の予定（personal_events）は ♡・リアクションが無い（本人のカレンダーにしか無い）。通知のベルだけ
  if (event.personal) {
    return (
      <div data-skin-part="card-actions" className={`flex items-center ${large ? 'gap-5' : 'gap-4'}`}>
        {styleButton}
        <NotifyBell event={event} liked size={size} />
      </div>
    );
  }
  return (
    <div data-skin-part="card-actions" className={`flex items-center ${large ? 'gap-5' : 'gap-4'}`}>
      <button onClick={(e) => {
        e.stopPropagation();
        if (!liked) {
          likeEffect(e.currentTarget);
          // オンボーディングの案内は保存の通信（4往復）を待たずに進める。保存が済んだら api からも同じ知らせが来るが、案内は1回目だけ見る
          window.dispatchEvent(new CustomEvent(LIKED_EVENT, { detail: { id: event.id, event } }));
        }
        onLike?.();
      }} aria-label="いいね" data-tour="like" className="pressable tap-44 flex items-center gap-1">
        <Heart size={size} fill={liked ? 'var(--accent-color)' : 'none'} style={{ color: liked ? 'var(--accent-color)' : 'var(--label-secondary)' }} />
        {!!likeCount && likeCount > 0 && <span data-skin-part="card-likes" className={`${large ? 'text-[13px]' : 'text-[11px]'} text-label-secondary`}>{likeCount}</span>}
      </button>
      <ReactionButton eventId={event.id} size={size} />
      <NotifyBell event={event} liked={!!liked} onSave={onLike} size={size} />
      {styleButton}
    </div>
  );
}
