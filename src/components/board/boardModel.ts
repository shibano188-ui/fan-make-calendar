import type { CalendarEvent } from '../../types';
import { deriveItemType, todayStr } from '../../design/tokens';
import { parseCategories } from '../../lib/constants';
import { priceSpan } from '../../lib/affiliate';
import { OWN_LABEL, ownDatesOf, type OwnKind } from '../../lib/ownDates';

// カレンダーの「ボード」表示（2026-11-06 柴野）で使う、予定を「その日に何が起きるか」に分ける計算。
// 月表示の rangesOf（SavedCalendar.tsx）と同じ材料（日付・受付・締切・日程・ピンした日）から作る。

/** その日に起きること。頭の1文字で見分ける */
export type Mark = '〆' | '受' | '発' | 'イ' | '行' | '自' | '終' | '誕';

// 色は「締切の赤」と「行く日の黄」だけ。ほかは地の黒（種類ごとに青・緑・紫と付けると、作品の色と混ざってにぎやかになりすぎる。2026-12-17 柴野「コテコテになりすぎず、女性男性どちらも」）
export const MARKS: Record<Mark, { color: string; ink: string; short: string; long: string }> = {
  '〆': { color: '#e0483e', ink: '#ffffff', short: '締切', long: '予約締切' },
  '受': { color: 'var(--label-primary)', ink: 'var(--bg-primary)', short: '受付', long: '受付開始' },
  '発': { color: 'var(--label-primary)', ink: 'var(--bg-primary)', short: '発売', long: '発売' },
  'イ': { color: 'var(--label-primary)', ink: 'var(--bg-primary)', short: 'イベント', long: 'イベント' },
  '行': { color: '#f5b800', ink: '#1c1d21', short: '行く日', long: '行く日' },
  '自': { color: '#8e8e93', ink: '#ffffff', short: '自分', long: '自分の予定' },
  // 期間のある予定の終わり（グッズは販売終了、イベントは最終日）。2026-11-07
  '終': { color: '#5f6368', ink: '#ffffff', short: '終了', long: '終了' },
  // キャラの誕生日（今は詳細の日付の行だけで使う。2026-12-03）
  '誕': { color: 'var(--label-primary)', ink: 'var(--bg-primary)', short: '誕生日', long: '誕生日' },
};

/** 同じ日に並べる順。行く日・締切を先に */
const ORDER: Mark[] = ['行', '〆', '終', '受', 'イ', '誕', '自', '発'];

export type Moment = {
  day: string;
  mark: Mark;
  e: CalendarEvent;
  /** 日程の名前（昼の部・二次受付など） */
  label?: string;
  /** 行く日・イベントが何日か続くときの最終日 */
  end?: string;
  /** 日付未定の予定を、自分で仮に置いた日（tentative.ts）。label に「発売 11月下旬」などが入る */
  tentative?: boolean;
  /** 自分で入れた当落・支払い・お届けの日（ownDates.ts）。mark は「自」 */
  own?: OwnKind;
};

/** 締切と同じ赤にする日か（予約の締切と、自分で入れた支払い） */
export const isDue = (m: Moment) => m.mark === '〆' || m.own === 'pay';
/** 並べる順。支払いは締切のすぐ後ろ */
const rank = (m: Moment) => (m.own === 'pay' ? ORDER.indexOf('〆') + 0.5 : ORDER.indexOf(m.mark));

const isGoods = (e: CalendarEvent) => deriveItemType(e) === 'goods';
/** 期間の終わりの呼び方。グッズは販売終了、グルメ（コラボカフェなど）は終了、イベントは最終日 */
const endLabel = (e: CalendarEvent) => (!isGoods(e) ? '最終日' : parseCategories(e.category).includes('グルメ') ? '終了' : '販売終了');

/** 予定1件を、起きることごとに分ける。own（自分で入れた日の控え）は、カレンダーの画面だけが渡す */
export function momentsOf(e: CalendarEvent, own?: Record<string, string>): Moment[] {
  const out: Moment[] = [];
  const push = (day: string | null | undefined, mark: Mark, extra: Partial<Moment> = {}) => {
    if (day) out.push({ day, mark, e, ...extra });
  };
  if (e.personal) {
    push(e.date, '自', { end: e.endDate && e.endDate !== e.date ? e.endDate : undefined });
    // 受付開始・締切も入れられるので、その日にも出す。発売・開催と同じ日なら「自」の1行だけ
    if (e.preorderStart !== e.date) push(e.preorderStart, '受');
    if (e.preorderEnd !== e.date) push(e.preorderEnd, '〆');
    return out;
  }
  const goods = isGoods(e);
  const visits = e.visits ?? [];
  for (const v of visits) push(v.start, '行', { end: v.end !== v.start ? v.end : undefined });

  const hasSession = e.schedules?.some((s) => s.kind === 'session') ?? false;
  const hasPreorder = e.schedules?.some((s) => s.kind === 'preorder') ?? false;
  for (const s of e.schedules ?? []) {
    if (s.kind === 'session') {
      // ピンした日があるイベントは、行く日だけを出す（月表示と同じ「行く日だけ見たい」）。始まり・終わりの日は出さない。
      // 会期はイベントの欄の帯で見えるので、終わりの日も重ねない（2026-11-07 柴野「その方が見やすい」）
      if (!goods && visits.length) continue;
      push(s.start, goods ? '発' : 'イ', { label: s.label, end: s.end && s.end !== s.start ? s.end : undefined });
      // 何日か続く日程は、終わりの日にも出す
      if (s.end && s.end > s.start) push(s.end, '終', { label: `${s.label ? `${s.label} ` : ''}${endLabel(e)}` });
    } else {
      push(s.start, '受', { label: s.label });
      push(s.end, '〆', { label: s.label });
    }
  }
  if (!hasPreorder) {
    push(e.preorderStart, '受');
    push(e.preorderEnd, '〆');
  }
  // 「12月下旬」「春頃」など時期だけの日付は、仮の日（25日など）が入っているだけなので、その日には置かない（日付未定の欄へ）
  if (e.date && !hasSession && !e.dateLabel) {
    if (goods) {
      // 受付開始と発売が同じ日なら「受付」だけにする（同じ日に2つ並ぶと紛らわしい）
      if (!(e.preorderStart && e.preorderStart === e.date && !hasPreorder)) push(e.date, '発');
    } else if (!visits.length) {
      push(e.date, 'イ', { end: e.endDate && e.endDate !== e.date ? e.endDate : undefined });
    }
    // 期間のある予定は、終わりの日にも出す（グッズ・グルメ・キャンペーンの販売期間、イベントの会期）。
    // 2026-11-07 柴野「始まっているものがカレンダーに出ない」。始まる日しか出していなかったので、始まる日が過ぎると
    // 今月のカレンダーにもボードの日ごとの並びにも出なかった。
    // 行く日を選んだイベントは出さない（行く日だけを出す。会期はイベントの欄の帯で見える・2026-11-07 柴野）
    if (e.endDate && e.endDate > e.date && (goods || !visits.length)) push(e.endDate, '終', { label: endLabel(e) });
  }
  if (own) for (const { kind, day } of ownDatesOf(own, e.id)) push(day, '自', { label: OWN_LABEL[kind], own: kind });
  return out;
}

/** 締切・受付開始の時刻（HH:mm）。分からなければ undefined */
export function momentTime(m: Moment): string | undefined {
  const at = (from: 'start' | 'end') => m.e.schedules?.find((s) => s.kind === 'preorder' && s[from] === m.day && s.label === m.label);
  const t = m.mark === '〆' ? at('end')?.endTime ?? (m.e.preorderEnd === m.day ? m.e.preorderEndTime : undefined)
    : m.mark === '受' ? at('start')?.time ?? (m.e.preorderStart === m.day ? m.e.preorderStartTime : undefined)
    : undefined;
  return t?.slice(0, 5) || undefined;
}

/** 日ごとの「起きること」。同じ日の中は 行く日 → 締切 → 受付 → イベント → 発売、同じ種類なら時刻の早い順（無い物は後ろ）、値段の高い順 */
export function buildDays(events: CalendarEvent[], own?: Record<string, string>): Map<string, Moment[]> {
  const days = new Map<string, Moment[]>();
  for (const e of events) {
    for (const m of momentsOf(e, own)) {
      const list = days.get(m.day);
      if (list) list.push(m); else days.set(m.day, [m]);
    }
  }
  const time = (m: Moment) => momentTime(m) ?? '99';
  for (const list of days.values()) {
    list.sort((a, b) => rank(a) - rank(b) || time(a).localeCompare(time(b)) || (b.e.price ?? 0) - (a.e.price ?? 0));
  }
  return days;
}

/** その日の予定を、行で出す物（rows）と小さい絵にたたむ物（rest）に分ける。3件までは全部が行。
 *  4件からは 発売・イベント だけをたたむ（締切・受付開始は、絵では何時までか読めず、見落とす）。行は2つより少なくしない。
 *  pin は必ず行にする予定（案内が指す行） */
export function splitDay(list: Moment[], pin?: string | null): { rows: Moment[]; rest: Moment[] } {
  if (list.length <= 3) return { rows: list, rest: [] };
  const mustRow = (m: Moment) => (m.mark !== '発' && m.mark !== 'イ') || (!!pin && m.e.id === pin);
  let room = 2 - list.filter(mustRow).length;
  const rows: Moment[] = [], rest: Moment[] = [];
  for (const m of list) (mustRow(m) || room-- > 0 ? rows : rest).push(m);
  // 残りが1件だけなら、絵と「すべて見る」より行のほうが低い
  return rest.length === 1 ? { rows: list, rest: [] } : { rows, rest };
}

/** 会期の帯に並べるイベント（2日以上続き、会期中のもの）。行く日を選んだものが上 */
export function longEvents(events: CalendarEvent[], today: string): CalendarEvent[] {
  // 始まる前の物は、始まる日の行に出る。「今日」の箱にも入れると、同じ物が2回並び、何も無い日の「予定なし」も出ない
  const inBox = (e: CalendarEvent) => e.date! <= today && e.endDate! >= today;
  const upcomingVisit = (e: CalendarEvent) => (e.visits ?? []).some((v) => v.end >= today);
  return events
    .filter((e) => !e.personal && !isGoods(e) && e.date && e.endDate && e.endDate > e.date && inBox(e))
    .sort((a, b) => Number(upcomingVisit(b)) - Number(upcomingVisit(a)) || a.date!.localeCompare(b.date!) || a.endDate!.localeCompare(b.endDate!));
}

const SEASONS = ['春頃', '夏頃', '秋頃', '冬頃'];

/** 時期だけの日付を「12月下旬」「2027年春頃」の形に */
export function vagueLabel(date: string | undefined, label: string, today = todayStr()): string {
  const y = date && date.slice(0, 4) !== today.slice(0, 4) ? `${date.slice(0, 4)}年` : '';
  if (SEASONS.includes(label)) return `${y}${label}`;
  const m = date ? Number(date.slice(5, 7)) : 0;
  if (label === '中') return m ? `${y}${m}月` : '時期未定';
  return m ? `${y}${m}月${label}` : label;
}

/** 日付未定の欄に出す予定（2026-11-07）。日付が無いものと、時期だけ決まっているもの（下旬・春頃…）。
 *  label に「12月下旬」などを入れる。時期がもう過ぎたものは出さない。時期の早い順、日付が無いものは最後 */
export function undatedMoments(events: CalendarEvent[], today = todayStr()): Moment[] {
  const out: (Moment & { sort: string })[] = [];
  for (const e of events) {
    if (e.personal) {
      // どの日にも出ない自分の予定は、ここに出さないと開く所が無い
      if (momentsOf(e).length === 0) out.push({ day: '', mark: '自', e, label: '日付未定', sort: '9999' });
      continue;
    }
    const goods = isGoods(e);
    const hasSession = e.schedules?.some((s) => s.kind === 'session') ?? false;
    const mark: Mark = goods ? '発' : 'イ';
    if (e.date && e.dateLabel && !hasSession) {
      // 時期の終わり（月の末・季節は代表の月から2か月後の末）が過ぎていたら出さない
      const d = new Date(e.date + 'T00:00:00');
      const end = new Date(d.getFullYear(), d.getMonth() + (SEASONS.includes(e.dateLabel) ? 3 : 1), 0);
      if (todayStr(end) < today) continue;
      out.push({ day: '', mark, e, label: `${goods ? '発売' : '開催'} ${vagueLabel(e.date, e.dateLabel, today)}`, sort: e.date });
    } else if (momentsOf(e).length === 0) {
      out.push({ day: '', mark, e, label: '日付未定', sort: '9999' });
    }
  }
  return out.sort((a, b) => a.sort.localeCompare(b.sort)).map(({ sort: _s, ...m }) => m);
}

/** 日付未定の予定を、仮に置いた日（tentative）と置いていないものに分ける。過ぎた日に置いたものは置いていない扱い */
export function splitTentative(undated: Moment[], tentative: Record<string, string>, today = todayStr()): { placed: Moment[]; rest: Moment[] } {
  const placed: Moment[] = [], rest: Moment[] = [];
  for (const m of undated) {
    const d = tentative[m.e.id];
    if (d && d >= today) placed.push({ ...m, day: d, tentative: true });
    else rest.push(m);
  }
  return { placed, rest };
}

// ── その月に要るお金の目安（2026-12-16 試し） ──
// ♡ した予定の値段を、月ごとに足す。払う時期は店で違う（予約のとき・発売のとき）ので、あくまで目安。
// どの月に入れるか:
//   グッズ … 予約の締切があれば締切の月、無ければ発売の月。同じ予定は1回だけ数える。
//            締切がいくつもある（二次受付など）ときは、今日からいちばん近い締切。全部過ぎていたら最後の締切
//   イベント … 値段（入場料など）が出ているものだけ。行く日を選んでいればその日、無ければ始まる日
// 値段の無いグッズは足さずに、数だけ数える（「ほか2件は値段未定」）。季節だけ（春頃など）の予定は月が決まらないので入れない

export type MoneyMark = '〆' | '発' | 'イ';
/** min が null なら値段未定。open は「¥330〜」のように幅や種類違いがあるもの（足すのは安いほう） */
export type MoneyItem = { e: CalendarEvent; mark: MoneyMark; day: string; min: number | null; open: boolean };
export type MoneySum = { yen: number; n: number; open: boolean };
export type MonthMoney = { items: MoneyItem[]; sum: Record<MoneyMark, MoneySum>; total: MoneySum; unpriced: number };

function moneyDay(e: CalendarEvent, today: string): { mark: MoneyMark; day: string } | null {
  if (e.personal) return null;
  const firstSession = (e.schedules ?? []).filter((s) => s.kind === 'session').map((s) => s.start).sort()[0];
  if (!isGoods(e)) {
    const visit = (e.visits ?? []).map((v) => v.start).sort()[0];
    const day = visit ?? firstSession ?? (e.dateLabel ? null : e.date);
    return day ? { mark: 'イ', day } : null;
  }
  const ends = momentsOf(e).filter((m) => m.mark === '〆').map((m) => m.day).sort();
  if (ends.length) return { mark: '〆', day: ends.find((d) => d >= today) ?? ends[ends.length - 1] };
  if (e.dateLabel && SEASONS.includes(e.dateLabel)) return null;
  const day = firstSession ?? e.date;
  return day ? { mark: '発', day } : null;
}

/** ym = 'YYYY-MM'。値段のある予定が1つも無い月は null（何も出さない） */
export function monthMoney(events: CalendarEvent[], ym: string, today = todayStr()): MonthMoney | null {
  const items: MoneyItem[] = [];
  for (const e of events) {
    const at = moneyDay(e, today);
    if (!at || at.day.slice(0, 7) !== ym) continue;
    const span = priceSpan(e);
    const priced = !!span && span.min > 0;
    if (!priced && at.mark === 'イ') continue;
    items.push({ e, ...at, min: priced ? span!.min : null, open: priced && span!.max > span!.min });
  }
  const zero = (): MoneySum => ({ yen: 0, n: 0, open: false });
  const sum: Record<MoneyMark, MoneySum> = { '〆': zero(), '発': zero(), 'イ': zero() };
  const total = zero();
  let unpriced = 0;
  for (const it of items) {
    if (it.min == null) { unpriced++; continue; }
    for (const s of [sum[it.mark], total]) { s.yen += it.min; s.n++; s.open = s.open || it.open; }
  }
  if (!total.n) return null;
  // 日付の順。値段未定は後ろへ
  items.sort((a, b) => Number(a.min == null) - Number(b.min == null) || a.day.localeCompare(b.day) || (b.min ?? 0) - (a.min ?? 0));
  return { items, sum, total, unpriced };
}
