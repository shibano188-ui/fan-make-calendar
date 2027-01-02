import { useMemo, useState } from 'react';
import { ChevronRight, Crown, Heart, Undo2, X } from 'lucide-react';
import OptImg from '../ui/OptImg';
import NoImageArt from '../item/NoImageArt';
import GoodsShape from '../item/GoodsShape';
import { GOODS_SHAPES } from '../item/goodsShapes';
import { displayImageUrls } from '../../lib/image';
import { buildWorkColorMap, eventColorFrom } from '../../lib/workColors';
import { deriveStatus, formatItemDate } from '../../design/tokens';
import type { AutoAddRule } from '../../lib/autoAddMatch';
import type { CalendarEvent } from '../../types';
import { areaText } from './areas';

// おまかせの画面（pages/AutoAdd）と、条件を追加（RuleEditor）で使う小さな部品

/** 作品の色を薄く敷いた面と、その上の濃い色（NoImageArt と同じ割合） */
export const tintOf = (color?: string | null) => (color ? `color-mix(in srgb, ${color} 20%, var(--bg-primary))` : 'var(--bg-secondary)');
export const inkOf = (color?: string | null) => (color ? `color-mix(in srgb, ${color} 78%, var(--label-primary))` : 'var(--label-secondary)');

export function Thumb({ e, size, radius = 8 }: { e: CalendarEvent; size: number; radius?: number }) {
  const [bad, setBad] = useState(false);
  const img = displayImageUrls(e.imageUrl, e.authorId)[0];
  const show = !!img && !bad;
  // 画像の無い予定は、作品の色と種類のアイコンの絵にする（カレンダーの行と同じ）
  const color = useMemo(() => (show ? '' : eventColorFrom(buildWorkColorMap(), e)), [show, e]);
  return (
    <div className="overflow-hidden bg-fill-3 flex items-center justify-center flex-shrink-0" style={{ width: size, height: size, borderRadius: radius }}>
      {show
        ? <OptImg src={img} w={192} alt="" loading="lazy" onError={() => setBad(true)} className="w-full h-full object-contain" />
        : <NoImageArt category={e.category} color={color} size="sm" />}
    </div>
  );
}

/** 条件の頭の絵。1つ目の種類の形を、作品の色で */
export function RuleThumb({ rule, color, size = 44, onTint }: { rule: AutoAddRule; color?: string | null; size?: number; onTint?: boolean }) {
  const kind = rule.categories.find((c) => GOODS_SHAPES[c]) ?? (rule.kind === 'event' ? 'イベント' : 'グッズ');
  return (
    <span className="flex-shrink-0 rounded-[14px] flex items-center justify-center" style={{ width: size, height: size, background: onTint ? 'var(--bg-primary)' : tintOf(color), color: inkOf(color) }}>
      <GoodsShape kind={kind} style={{ width: '60%', height: '60%' }} />
    </span>
  );
}

/** 条件の「何を」。種類が多いときは「アクスタ・缶バッジほか3種類」に縮める */
export function whatText(rule: AutoAddRule): string {
  const n = rule.categories.length;
  const cats = n > 3 ? `${rule.categories.slice(0, 2).join('・')}ほか${n - 2}種類` : rule.categories.join('・');
  const whole = rule.kind === 'goods' ? 'グッズ' : rule.kind === 'event' ? 'イベント' : rule.keywords.length ? '' : '予定ぜんぶ';
  return [rule.keywords.join('・'), cats || whole].filter(Boolean).join(' ');
}

/** 条件に添える小さな字（受注・予約だけ・地域・入れない物） */
export function tailText(rule: AutoAddRule): string {
  // 種類・名前を並べている条件では、並べた物がそのまま見えているので書かない
  const no = [...(rule.categories.length ? [] : rule.excludeCategories ?? []), ...(rule.keywords.length ? [] : rule.excludeKeywords ?? [])];
  return [no.length ? `${no.length > 3 ? `${no.slice(0, 2).join('・')}など` : no.join('・')}以外` : '', rule.preorderOnly ? '受注・予約のみ' : '', areaText(rule.prefectures)].filter(Boolean).join('・');
}

/** 「アクスタ・缶バッジ」。種類で絞っていなければ「予定」、多ければ「アクスタ・缶バッジなど」 */
export function kindsText(rules: AutoAddRule[]): string {
  const cats = [...new Set(rules.flatMap((r) => r.categories))];
  if (!cats.length || rules.some((r) => !r.categories.length)) {
    return rules.length && rules.every((r) => !r.categories.length && r.kind === rules[0].kind) && rules[0].kind ? (rules[0].kind === 'goods' ? 'グッズ' : 'イベント') : '予定';
  }
  return cats.length > 3 ? `${cats.slice(0, 2).join('・')}など` : cats.join('・');
}

/** 条件の文。「◯◯の」と「アクスタ・缶バッジ」の間で折り返す */
export function RuleSentence({ rule, workName, className = '' }: { rule: AutoAddRule; workName: string | null; className?: string }) {
  return (
    <span className={`block leading-snug ${className}`}>
      <span className="inline-block max-w-full">{workName ? `${workName}の` : 'フォロー中の作品の'}</span><span className="inline-block max-w-full">{whatText(rule)}</span>
    </span>
  );
}

/** 条件のすすめの1文（見終えた所の「つぎの1つ」・カレンダーの下の行）。auto は自動で入る会員。
 *  作品名の方は字のまま置く（長い名前が2行で切れるように） */
export function RuleOffer({ rule, workName, auto }: { rule: AutoAddRule; workName: string | null; auto: boolean }) {
  return (
    <>
      {workName ? `${workName}の` : 'フォロー中の作品の'}<span className="inline-block max-w-full">{whatText(rule)}{auto ? 'は、' : 'を、'}<span className="whitespace-nowrap">{auto ? '次から自動で入れる' : '候補に出す'}</span></span>
    </>
  );
}

/** プレミアムの物に付ける王冠の印 */
export function CrownBadge({ size = 22 }: { size?: number }) {
  return (
    <span role="img" aria-label="プレミアム" className="flex-shrink-0 rounded-full inline-flex items-center justify-center"
      style={{ width: size, height: size, backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
      <Crown size={Math.round(size * 0.58)} strokeWidth={2.4} aria-hidden />
    </span>
  );
}

/** プレミアムへの入口の1行（黄色い行）。text を分けて渡すと、入りきらないときにその間で折り返す */
export function GoldLine({ text, onClick, className = '' }: { text: string[]; onClick: () => void; className?: string }) {
  return (
    <button onClick={onClick} className={`pressable w-full flex items-center gap-3 px-3.5 py-3 rounded-[18px] text-left ${className}`}
      style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 18%, var(--bg-primary))' }}>
      <CrownBadge size={28} />
      <span className="flex-1 min-w-0 text-[15px] font-bold leading-snug">{text.map((t) => <span key={t} className="inline-block">{t}</span>)}</span>
      <ChevronRight size={18} className="text-label-tertiary flex-shrink-0" />
    </button>
  );
}

/** 「戻す」。払い終えたあと・外したあとに出す */
export function UndoPill({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="pressable tap-44 flex-shrink-0 inline-flex items-center gap-1 h-8 px-3 rounded-full text-[13px] font-bold text-label-secondary" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
      <Undo2 size={15} />戻す
    </button>
  );
}

/** 予定の1行。右は、おまかせで入った予定なら「外す」、候補なら ♡ */
export function EventRow({ e, action, done, onOpen, onAction }: {
  e: CalendarEvent; action: 'remove' | 'like';
  /** もう押した（remove＝外した。薄くして「戻す」を出す／like＝♡ した） */
  done?: boolean;
  onOpen: () => void; onAction: () => void;
}) {
  const removed = action === 'remove' && done;
  return (
    <div className="flex items-center gap-1">
      <button onClick={onOpen} className="pressable flex-1 min-w-0 flex items-center gap-3 text-left py-2" style={{ opacity: removed ? 0.45 : 1 }}>
        <Thumb e={e} size={48} radius={12} />
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-bold leading-snug line-clamp-2">{e.title}</span>
          <span className="block text-[13px] text-label-secondary truncate mt-0.5">{removed ? '外しました' : `${formatItemDate(e, deriveStatus(e))}${e.workName ? `・${e.workName}` : ''}`}</span>
        </span>
      </button>
      {removed ? <UndoPill onClick={onAction} /> : action === 'remove' ? (
        <button onClick={onAction} aria-label="カレンダーから外す" className="pressable tap-44 flex-shrink-0 w-11 h-11 flex items-center justify-center text-label-tertiary"><X size={20} /></button>
      ) : (
        <button onClick={onAction} aria-label={done ? 'カレンダーから外す' : 'カレンダーに入れる'} aria-pressed={!!done} className="pressable tap-44 flex-shrink-0 w-11 h-11 flex items-center justify-center"
          style={{ color: done ? 'var(--accent-color)' : 'var(--label-tertiary)' }}>
          <Heart key={done ? 'on' : 'off'} size={22} fill={done ? 'currentColor' : 'none'} style={{ animation: done ? 'swipePop 0.25s ease-out' : undefined }} />
        </button>
      )}
    </div>
  );
}

/** 条件の入れ方。無料の人の条件は、いつも候補に出すだけ */
export const howText = (r: { mode: 'add' | 'suggest' }, premium: boolean) => (!premium ? '候補に出す' : r.mode === 'suggest' ? '候補だけ知らせる' : '自動で入れる');
