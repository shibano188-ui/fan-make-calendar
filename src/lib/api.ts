import { canSave, ensureCanSave, supabase } from './supabase';
import { sortByWorkOrder } from './workOrder';
import type { CalendarEvent, EventSchedule, EventVisit, Offer } from '../types';
import { parseCategories, loadMutedEventIds, loadMutedWorkIds, ANON_NAME, isOfficialUser, isReservedDisplayName, LIKED_EVENT } from './constants';
import { searchWorksByAlias, findWorkByExactAlias } from './workAliases';
import { primaryOffer, getOffers, isSearchPageUrl } from './affiliate';
import { unstretchImage } from './image';
import { requestDeviceCalendarSync } from './deviceCalendar';
import { requestGoogleSync } from './googleLink';
import { noteLiked } from './moments';
import { noteArrival, dropArrival } from './calArrivals';
import { getLike } from './likeStore';
import { keepFollows, keepLikedIds, noteFollow, noteLikes, noteMine, peekLikedIds } from './mineCache';
import { todayStr } from '../design/tokens';
import { loadCachedLarge, setCachedLarge, EXPLORE_EVENTS_KEY } from './swrCache';
import { canAdvance, editsRemoved, keepListed, markEdits, restockEnded, EXPLORE_RECENT_MS, type ExploreStamp } from './exploreWindow';

/** 2つのカテゴリ値（単一文字列 or JSON配列文字列）が完全に重ならない場合 true。
 *  どちらかが空なら false（＝別イベントとは判定しない）。複数カテゴリの重複検知に使う。 */
function categoriesDisjoint(a?: string | null, b?: string | null): boolean {
  const ac = parseCategories(a);
  const bc = parseCategories(b);
  if (ac.length === 0 || bc.length === 0) return false;
  return !ac.some(c => bc.includes(c));
}

/** 表がまだ無い DB（SQL を流す前）。この時だけ「無い」として進む。ほかの失敗は投げる
 *  （失敗を「0件」で返すと、端末の控え・締切の通知・端末のカレンダーまで空にそろえてしまう。2027-01-02） */
const noTable = (error: { code?: string } | null): boolean => error?.code === '42P01' || error?.code === 'PGRST205';

export type Work = {
  id: string;
  name: string;
  participantCount: number;
};

// ─── 作品 ──────────────────────────────────────────────────────────

// フォロー数の多い順。オンボーディングの作品選びは画面に収まる数だけ出すので、多めに取れるよう件数を渡せる
export async function listWorks(limit = 20): Promise<Work[]> {
  const { data, error } = await supabase
    .from('works')
    .select('id, name, participant_count')
    .order('participant_count', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map(w => ({ id: w.id, name: w.name, participantCount: w.participant_count }));
}

// 名前で作品を取得（デフォルト自動フォロー用。listWorks の上位20件制限に依存しない）
export async function getWorksByNames(names: string[]): Promise<Work[]> {
  const { data, error } = await supabase
    .from('works')
    .select('id, name, participant_count')
    .in('name', names);
  if (error) throw error;
  return (data ?? []).map(w => ({ id: w.id, name: w.name, participantCount: w.participant_count }));
}

export async function searchWorks(query: string): Promise<Work[]> {
  // 名前の部分一致＋別名辞書（work_aliases）の両方から探して統合（名寄せ）
  const [byName, byAlias] = await Promise.all([
    supabase
      .from('works')
      .select('id, name, participant_count')
      .ilike('name', `%${query}%`)
      .order('participant_count', { ascending: false })
      .limit(10),
    searchWorksByAlias(query).catch(() => [] as Work[]),
  ]);
  if (byName.error) throw byName.error;
  const out: Work[] = (byName.data ?? []).map(w => ({ id: w.id, name: w.name, participantCount: w.participant_count }));
  const seen = new Set(out.map(w => w.id));
  for (const w of byAlias) {
    if (!seen.has(w.id)) { seen.add(w.id); out.push(w); }
  }
  return out.sort((a, b) => (b.participantCount ?? 0) - (a.participantCount ?? 0)).slice(0, 10);
}

export async function getWorkById(id: string): Promise<Work | null> {
  const { data, error } = await supabase
    .from('works')
    .select('id, name, participant_count')
    .eq('id', id)
    .single();
  if (error) return null;
  return { id: data.id, name: data.name, participantCount: data.participant_count };
}

export async function getOrCreateWork(name: string): Promise<Work> {
  await ensureCanSave();
  const { data: existing } = await supabase
    .from('works')
    .select('id, name, participant_count')
    .eq('name', name)
    .maybeSingle();

  if (existing) {
    return { id: existing.id, name: existing.name, participantCount: existing.participant_count };
  }

  // 別名辞書に登録済みなら既存作品を返す（「転スラ」入力で新規作品が乱立するのを防ぐ）
  const aliased = await findWorkByExactAlias(name).catch(() => null);
  if (aliased) return aliased;

  const { data: created, error } = await supabase
    .from('works')
    .insert({ name })
    .select('id, name, participant_count')
    .single();

  // 競合時（別ユーザーが同時作成）は再取得
  if (error) {
    if (error.code === '23505') {
      const { data: retry } = await supabase
        .from('works')
        .select('id, name, participant_count')
        .eq('name', name)
        .single();
      if (retry) return { id: retry.id, name: retry.name, participantCount: retry.participant_count };
    }
    throw error;
  }

  return { id: created.id, name: created.name, participantCount: created.participant_count };
}

// ─── イベント ──────────────────────────────────────────────────────

// 投稿者名を一括解決するヘルパー
// known: もう分かっている名前。知らない人がいなければ問い合わせない
async function resolveAuthorNames(events: CalendarEvent[], known?: Map<string, string>): Promise<CalendarEvent[]> {
  const authorIds = [...new Set(events.map(e => e.authorId).filter((id): id is string => !!id && !known?.has(id)))];
  if (authorIds.length === 0) return known ? events.map(e => ({ ...e, authorName: e.authorId ? known.get(e.authorId) : undefined })) : events;
  const { data, error } = await supabase
    .from('user_settings')
    .select('user_id, display_name')
    .in('user_id', authorIds);
  // 読めなかった時は名前を付けずに返す（「名無しさん」と控えに書かない）
  if (error) return events;
  const nameMap = Object.fromEntries(
    (data ?? []).map(d => [d.user_id as string, (d.display_name as string | null) ?? ANON_NAME]),
  );
  return events.map(e => ({
    ...e,
    authorName: e.authorId ? (known?.get(e.authorId) ?? nameMap[e.authorId] ?? ANON_NAME) : undefined,
  }));
}

// 「東京都」→「東京」「大阪府」→「大阪」「神奈川県」→「神奈川」に正規化（北海道はそのまま）
function normalizePrefecture(p: string | null | undefined): string | undefined {
  if (!p) return undefined;
  return p.replace(/[都府県]$/, '') || undefined;
}

// ── 取り消された購入リンク（一覧・カード用）─────────────────────────
// 共同編集のパッチ（日付の修正・販路の取り消し）。
// 詳細ページは listEventEdits + applyEdits で1件ずつ重ねるが、一覧・カレンダー・ローカル通知は
// events だけを引くので、直した日付も取り消したリンクも反映されていなかった
// （＝直した締切でカレンダーの帯が動かない・通知が来ない）。パッチは1予定あたり数行なので、
// 1クエリで全部読んで rowToEvent で重ねる。
// ※ 本式は「承認された修正を events 本体に書く」（第2段）。そこまでの間の重ね方。
let editsByEvent = new Map<string, EventEdit[]>();
let editsLoad: Promise<void> | null = null;
export function ensureEventEdits(): Promise<void> {
  if (editsLoad) return editsLoad;
  const load = (async () => {
    const { data, error } = await supabase
      .from('event_edits').select('id, event_id, patch, created_by, created_at')
      .order('created_at', { ascending: true });
    if (error && !noTable(error)) throw error;
    const next = new Map<string, EventEdit[]>();
    for (const r of data ?? []) {
      const eventId = r.event_id as string;
      const list = next.get(eventId) ?? [];
      list.push({
        id: r.id as string,
        patch: (r.patch as EventPatch) ?? {},
        createdBy: (r.created_by as string | null) ?? null,
        createdAt: r.created_at as string,
      });
      next.set(eventId, list);
    }
    editsByEvent = next;
  })();
  editsLoad = load;
  // 失敗した回は覚えない（覚えると、直す前の日付がその起動の間ずっと出る）
  load.catch(() => { if (editsLoad === load) editsLoad = null; });
  return load;
}
/** 修正・取り消し・復活の直後に一覧へ戻っても最新になるよう、次の取得で読み直させる。 */
function invalidateEventEdits(): void { editsLoad = null; invalidateExploreEvents(); }

/** 読み込んだパッチを重ねた実効値にする（詳細ページの applyEdits と同じ結果）。 */
function withCachedEdits(ev: CalendarEvent): CalendarEvent {
  const edits = editsByEvent.get(ev.id);
  if (!edits?.length) return ev;
  return applyEdits(ev, edits);
}

/** 共同編集のパッチを重ねた実効値。一覧・カレンダー・通知はこれを使う。 */
function rowToEvent(e: Record<string, unknown>): CalendarEvent {
  return withCachedEdits(buildEvent(e));
}

/** 記録（src/lib/records.ts）が、予定の行を同じ形にするのに使う */
export function eventFromRow(e: Record<string, unknown>): CalendarEvent {
  return rowToEvent(e);
}

/** 再入荷して14日以内の予定は、createdAt を再入荷した日時にして restockedAt を付ける。それ以外は投稿した日時のまま */
function restockFields(e: Record<string, unknown>): { createdAt: string; restockedAt?: string } {
  const created = e.created_at as string;
  const r = e.restocked_at as string | null | undefined;
  if (!r || r <= created || Date.parse(r) < Date.now() - 14 * 86400_000) return { createdAt: created };
  return { createdAt: r, restockedAt: r };
}

/** DBの行をそのまま CalendarEvent にする（パッチは重ねない）。
 *  詳細ページは自分で listEventEdits + applyEdits を重ねるので、こちらを使う
 *  （重ねたものを渡すと、「戻す」で履歴を消しても画面が元に戻らない）。 */
function buildEvent(e: Record<string, unknown>): CalendarEvent {
  // 不変条件: 曖昧日付（date_label あり）の date は「代表日」であり、期間・時刻は意味を持たない。
  // AI解析が dateLabel と endDate を同時に返して保存された過去の不整合データがあるため、
  // 読み込み時にも end_date / 時刻を無視して表示を守る（書き込み側のガードは createEvents / updateEvent）。
  const ambiguous = !!(e.date_label as string | null);
  return {
    id: e.id as string,
    title: e.title as string,
    date: (e.event_date as string | null) ?? null,
    dateLabel: (e.date_label as string | null) ?? undefined,
    time: ambiguous ? undefined : ((e.event_time as string | null) ?? undefined)?.slice(0, 5),
    endDate: ambiguous ? undefined : ((e.end_date as string | null) ?? undefined),
    endTime: ambiguous ? undefined : ((e.end_time as string | null) ?? undefined)?.slice(0, 5),
    category: (e.category as string | null) ?? undefined,
    link: (e.link_url as string | null) ?? undefined,
    memo: (e.memo as string | null) ?? undefined,
    prefecture: normalizePrefecture(e.prefecture as string | null),
    locationDetail: (e.location_detail as string | null) ?? undefined,
    locationMapLink: (e.location_map_link as string | null) ?? undefined,
    authorId: (e.author_id as string | null) ?? undefined,
    ...(e.pool === -1 || e.pool === -2 ? { pending: true } : {}),
    workId: (e.work_id as string | null) ?? undefined,
    likes: (e.like_count as number) ?? 0,
    likedByMe: false,
    // 再入荷して14日以内なら、新着の時刻を再入荷した日時にする（発売日が古くても新着に「再入荷」で出す・2026-12-02）
    ...restockFields(e),
    imageUrl: unstretchImage(e.image_url as string | null) ?? undefined,
    sourceUrl: (e.source_url as string | null) ?? undefined,
    isOrderMade: (e.is_order_made as boolean | null) ?? false,
    preorderStart: (e.preorder_start_date as string | null) ?? undefined,
    preorderEnd: (e.preorder_end_date as string | null) ?? undefined,
    preorderStartTime: ((e.preorder_start_time as string | null) ?? undefined)?.slice(0, 5),
    preorderEndTime: ((e.preorder_end_time as string | null) ?? undefined)?.slice(0, 5),
    // ピボット拡張カラム
    type: (e.type as 'event' | 'goods' | null) ?? undefined,
    price: (e.price as number | null) ?? undefined,
    stockNote: (e.stock_note as string | null) ?? undefined,
    retailer: (e.retailer as string | null) ?? undefined,
    affiliateUrl: (e.affiliate_url as string | null) ?? undefined,
    hasAffiliate: (e.has_affiliate as boolean | null) ?? undefined,
    offers: Array.isArray(e.offers) ? (e.offers as CalendarEvent['offers']) : undefined,
    relatedEventId: (e.related_event_id as string | null) ?? undefined,
  };
}

// event_date 未設定（お渡し日不明で受付情報のみ）の受注イベントで、受付が終了していないものを取得。
// これらは event_date を条件にする通常クエリ（カレンダー/一覧/発見）から漏れるため補完する。
// 実日付は null のまま（＝日付なし扱いで表示）。お渡し日を持つ受注は通常クエリでその発売月に
// 出るので、ここでは扱わない（将来月の予約を当月フィードに詰め込まない）。
async function listUndatedActivePreorders(workIds: string[]): Promise<CalendarEvent[]> {
  if (workIds.length === 0) return [];
  const { data, error } = await supabase
    .from('events')
    .select('*, works(name)')
    .in('work_id', workIds)
    .eq('pool', 0)
    .eq('is_order_made', true)
    .is('event_date', null);
  if (error) return [];
  const today = new Date().toISOString().slice(0, 10);
  return (data ?? [])
    .map(e => {
      const ev = rowToEvent(e as Record<string, unknown>);
      const works = (e as Record<string, unknown>).works as { name: string } | null;
      return { ...ev, workId: (e as Record<string, unknown>).work_id as string, workName: works?.name ?? undefined };
    })
    // 受付終了日が過ぎたものは除外（終了日なしは受付中として残す）
    .filter(e => !(e.preorderEnd && e.preorderEnd < today));
}

const byDateAsc = (a: CalendarEvent, b: CalendarEvent) => (a.date ?? '').localeCompare(b.date ?? '');
// 日付（YYYY-MM-DD）と uuid は ASCII なので、localeCompare より速いふつうの比較で並べる（8千件で 60→19ms・12/19 軽量化）
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
// id 重複を除いて受注イベントを合流（メインクエリに既に含まれるものは足さない）
function mergeDedup(main: CalendarEvent[], extra: CalendarEvent[]): CalendarEvent[] {
  const ids = new Set(main.map(e => e.id));
  return [...main, ...extra.filter(e => !ids.has(e.id))].sort(byDateAsc);
}

// 期間（from〜to, どちらも 'YYYY-MM-DD'）で1作品の予定を取得。期間に重なる予定を含む。
export async function listEventsRange(workId: string, from: string, to: string): Promise<CalendarEvent[]> {
  await ensureEventEdits(); // 共同編集の修正を重ねた実効値で返す
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .eq('work_id', workId)
    .eq('pool', 0)
    .lte('event_date', to)
    .or(`end_date.gte.${from},and(end_date.is.null,event_date.gte.${from})`)
    .order('event_date', { ascending: true });

  if (error) throw error;
  const main = (data ?? []).map(rowToEvent);
  // 日付なし受注は「現在〜未来」を見ているときだけ合流（過去月ビューには出さない）
  const today = new Date().toISOString().slice(0, 10);
  const undated = to >= today ? await listUndatedActivePreorders([workId]) : [];
  return resolveAuthorNames(mergeDedup(main, undated));
}

export async function listEvents(workId: string, year: number, month: number): Promise<CalendarEvent[]> {
  const m = String(month + 1).padStart(2, '0');
  const lastDay = new Date(year, month + 1, 0).getDate();
  return listEventsRange(workId, `${year}-${m}-01`, `${year}-${m}-${String(lastDay).padStart(2, '0')}`);
}

export async function listEventsByDate(workId: string, date: string, userId?: string): Promise<CalendarEvent[]> {
  await ensureEventEdits(); // 共同編集の修正を重ねた実効値で返す
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .eq('work_id', workId)
    .eq('event_date', date)
    .eq('pool', 0)
    .order('event_time', { ascending: true, nullsFirst: true });

  if (error) throw error;
  // 日付なし（お渡し日不明）の受注はこの日付に該当しないため、ここでは合流しない
  let events = (data ?? []).map(rowToEvent);

  // 投稿者の表示名を一括取得
  const authorIds = [...new Set(events.map(e => e.authorId).filter((id): id is string => !!id))];
  if (authorIds.length > 0) {
    const { data: nameData } = await supabase
      .from('user_settings')
      .select('user_id, display_name')
      .in('user_id', authorIds);
    const nameMap = Object.fromEntries((nameData ?? []).map(d => [d.user_id as string, d.display_name as string | null]));
    events = events.map(e => ({
      ...e,
      authorName: e.authorId ? (nameMap[e.authorId] ?? undefined) : undefined,
    }));
  }

  if (userId && events.length > 0) {
    const { data: likeData } = await supabase
      .from('likes')
      .select('event_id')
      .in('event_id', events.map(e => e.id))
      .eq('user_id', userId);
    const likedSet = new Set((likeData ?? []).map(l => l.event_id as string));
    return events.map(e => ({ ...e, likedByMe: likedSet.has(e.id) }));
  }

  return events;
}

export async function createEvents(
  workId: string,
  events: Pick<CalendarEvent, 'title' | 'date' | 'dateLabel' | 'time' | 'endDate' | 'endTime' | 'category' | 'link' | 'memo' | 'prefecture' | 'locationDetail' | 'locationMapLink' | 'imageUrl' | 'sourceUrl' | 'isOrderMade' | 'preorderStart' | 'preorderEnd' | 'preorderStartTime' | 'preorderEndTime' | 'type' | 'price' | 'stockNote' | 'retailer' | 'affiliateUrl' | 'hasAffiliate' | 'offers' | 'relatedEventId'>[],
  authorId: string,
  /** pending: 「確認中」で作る（pool = -1）。投稿した本人の保存にだけ出て、ボットがポストと照らし合わせてからみんなに公開する
   *  （api/_submissions.ts の checkPending。同じ予定が公開済みならそちらへまとめる）。2026-12-16 */
  opts?: { pending?: boolean },
): Promise<string[]> {
  await ensureCanSave();
  const rows = await Promise.all(events.map(async e => {
    let pool = opts?.pending ? -1 : 0;
    if (e.date && !opts?.pending) {
      const { data: rows } = await supabase
        .from('events')
        .select('pool, prefecture')
        .eq('work_id', workId)
        .eq('event_date', e.date)
        .eq('title', e.title);
      // 場所（都道府県）が違う同名同日は別会場の予定なので重複扱いしない。
      // pool を上げると一覧から消える（.eq('pool', 0)）ため、別会場が見えなくなっていた。
      const pref = normalizePrefecture(e.prefecture);
      const dups = (rows ?? []).filter(d => {
        const p = normalizePrefecture(d.prefecture as string | null);
        return !pref || !p || p === pref;
      });
      if (dups.length > 0) {
        pool = Math.max(...dups.map(d => d.pool as number)) + 1;
      }
    }
    return {
      work_id: workId,
      title: e.title,
      event_date: e.date || null,
      date_label: e.dateLabel ?? null,
      // 不変条件: 曖昧日付（dateLabel あり）に期間・時刻は持たせない（AI解析が両方返しても落とす）
      event_time: e.dateLabel ? null : (e.time ?? null),
      end_date: e.dateLabel ? null : (e.endDate ?? null),
      end_time: e.dateLabel ? null : (e.endTime ?? null),
      category: e.category ?? null,
      link_url: e.link ?? null,
      memo: e.memo ?? null,
      prefecture: normalizePrefecture(e.prefecture) ?? null,
      location_detail: e.locationDetail ?? null,
      location_map_link: e.locationMapLink ?? null,
      ...(e.imageUrl ? { image_url: e.imageUrl } : {}),
      ...(e.sourceUrl ? { source_url: normalizeSourceUrl(e.sourceUrl) } : {}),
      is_order_made: e.isOrderMade ?? false,
      preorder_start_date: e.preorderStart ?? null,
      preorder_end_date: e.preorderEnd ?? null,
      preorder_start_time: e.preorderStartTime ?? null,
      preorder_end_time: e.preorderEndTime ?? null,
      type: e.type ?? 'event',
      price: e.price ?? null,
      stock_note: e.stockNote ?? null,
      retailer: e.retailer ?? null,
      affiliate_url: e.affiliateUrl ?? null,
      has_affiliate: e.hasAffiliate ?? false,
      offers: e.offers ?? [],
      ...(e.relatedEventId ? { related_event_id: e.relatedEventId } : {}),
      author_id: authorId,
      pool,
    };
  }));

  const { data, error } = await supabase.from('events').insert(rows).select('id');
  if (error) throw error;
  invalidateExploreEvents();
  requestDeviceCalendarSync(authorId);
  requestGoogleSync();
  return (data ?? []).map(r => r.id as string);
}

export async function listPreorderEvents(workIds: string[]): Promise<CalendarEvent[]> {
  await ensureEventEdits(); // 共同編集の修正を重ねた実効値で返す
  if (workIds.length === 0) return [];
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .in('work_id', workIds)
    .eq('pool', 0)
    .eq('is_order_made', true)
    .order('preorder_end_date', { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data ?? []).map(rowToEvent).filter(e => {
    if (e.preorderEnd && e.preorderEnd < today) return false;
    if (!e.preorderEnd && e.date && e.date < today) return false;
    return true;
  });
}

// ─── 重複検知 ──────────────────────────────────────────────────────

export type DuplicateMatch = {
  id: string;
  title: string;
  date: string;
  endDate: string | null;
  prefecture: string | null;
  sourceUrl: string | null;
  authorId: string | null;
};

function normalizeTitleForDup(t: string): string {
  return t.replace(/　/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** 名前の空白・記号・括弧を全部落として比べる形（「描き下ろし 指揮者ver.」と「描き下ろし指揮者ver.」、
 *  「シリーズ＆5周年」と「シリーズ5周年」を同じにする。2026-10-04 どちらも同じ予定が2つ入っていた） */
export function squashTitle(t: string): string {
  return t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 1つの商品を指すページか（アニメイト・ムービック・Shopify・楽天・Yahoo!・Amazon・あみあみ・駿河屋・プレバン）。
 *  アフィリエイトの包み（楽天の pc=・バリューコマースの vc_url=）は中身の URL で見る */
export function isProductPageUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  const inner = u.searchParams.get('pc') ?? u.searchParams.get('vc_url');
  if (inner) { try { u = new URL(inner); } catch { /* 包みのまま見る */ } }
  const host = u.host.toLowerCase().replace(/^www\./, '');
  const path = u.pathname;
  return /\/pd\/\d+/.test(path) || (host === 'animate-onlineshop.jp' && u.searchParams.has('product_id'))
    || /^\/shop\/g\/g[^/]+/.test(path)
    || /\/products\/[^/]+/.test(path)
    || (host === 'item.rakuten.co.jp' && /^\/[^/]+\/[^/]+/.test(path))
    || (host === 'store.shopping.yahoo.co.jp' && /^\/[^/]+\/[^/]+\.html/.test(path))
    || (/amazon\.co\.jp$/.test(host) && /\/(dp|gp\/product)\//.test(path))
    || (/amiami\.(jp|com)$/.test(host) && u.searchParams.has('gcode'))
    || (host === 'suruga-ya.jp' && /\/product\/detail\//.test(path))
    || (host === 'p-bandai.jp' && /\/item\/item-\d+/.test(path));
}

/** 2つの名前が同じ商品のものか。作品名・汎用語・記号を除いて同じか、片方がもう片方を含む
 *  （「ステッカーセット」と「ステッカーセット/凪 誠士郎」）。はみ出しが版の違いだけ（「2」「第2弾」「ver.B」）なら別の商品 */
function relatedTitle(a: string, b: string, workName?: string | null): boolean {
  const A = squashTitle(stripForKeywords(a, workName));
  const B = squashTitle(stripForKeywords(b, workName));
  if (!A || !B) return false;
  if (A === B) return true;
  const [short, long] = A.length < B.length ? [A, B] : [B, A];
  if (short.length < 4 || !long.includes(short)) return false;
  return !/^(\d+|vol\d+|第\d+弾|ver[a-z0-9]|[a-z]|其ノ.)$/i.test(long.replace(short, ''));
}

/** 画像の URL を比べる形。X の画像は ?name=orig などの付け方が違っても同じ画像 */
function imageKey(u: string): string | null {
  const t = u.trim();
  if (!/^https?:\/\//.test(t)) return null;
  return t.replace(/[?#].*$/, '');
}

// 重複判定で情報量の少ない汎用語（同日の別イベント同士の誤検知を防ぐ）
const DUP_GENERIC_WORDS = ['発売', '開催', '開始', '決定', '予約', '受付', '販売', '登場', '公開', '情報', '解禁', 'イベント', 'グッズ', 'キャンペーン', 'コラボ'];

// タイトルから記号・作品名・汎用語を除去してキーワード部分だけを残す
function stripForKeywords(title: string, workName?: string | null): string {
  let t = title
    .replace(/[【】「」『』（）()[\]・！!？?～〜:：、。,.\s　]+/g, ' ')
    .toLowerCase()
    .trim();
  // 「アニメ『鬼滅の刃』ハロウィン2026」の「アニメ」「TVアニメ」も中身の無い前置き（単語として独立しているときだけ。「アニメイト」は残す）
  t = t.replace(/(^|\s)(tv)?アニメ(?=\s|$)/g, ' ');
  if (workName) t = t.split(workName.toLowerCase()).join(' ');
  for (const w of DUP_GENERIC_WORDS) t = t.split(w).join(' ');
  return t.replace(/\s+/g, ' ').trim();
}

// 文字バイグラムの重なり率（overlap coefficient）。日本語は分かち書き不要なバイグラム比較が実用的
function bigramSimilarity(a: string, b: string): number {
  const ca = a.replace(/\s+/g, '');
  const cb = b.replace(/\s+/g, '');
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  if (ca.length < 2 || cb.length < 2) return 0;
  const grams = (s: string) => {
    const set = new Set<string>();
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  };
  const A = grams(ca);
  const B = grams(cb);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / Math.min(A.size, B.size);
}

// sourceUrlを正規化: クエリパラメータ除去・twitter.com→x.com統一・末尾スラッシュ除去
export function normalizeSourceUrl(url: string): string {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    if (u.hostname === 'twitter.com') u.hostname = 'x.com';
    return u.toString().replace(/\/$/, '');
  } catch {
    return url.trim();
  }
}

// X/TwitterのツイートIDを抽出（URLフォーマットに依存しない照合用）
function extractTweetId(url: string): string | null {
  const m = url.match(/\/status\/(\d+)/);
  return m?.[1] ?? null;
}

export async function findDuplicateEvents(
  workId: string,
  title: string,
  sourceUrl?: string | null,
  category?: string | null,
  opts?: {
    date?: string | null; endDate?: string | null; workName?: string | null; prefecture?: string | null; buyUrls?: string[];
    /** 予約・受注の期間。同じ期間で名前が同じなら同じ予定（2026-10-04 呪術廻戦PLAZA が発売日の欄ずれですり抜けた） */
    preorderStart?: string | null; preorderEnd?: string | null;
    /** 画像。同じ画像を使う予定は似た投稿として知らせる（1枚の告知画像を別の商品が共有していることも多いので止めない） */
    imageUrls?: string[];
  },
): Promise<{ byUrl: DuplicateMatch[]; byTitle: DuplicateMatch[]; byDateKeyword: DuplicateMatch[]; strong: DuplicateMatch[] }> {
  const seen = new Set<string>();
  const byUrl: DuplicateMatch[] = [];
  const byTitle: DuplicateMatch[] = [];
  const byDateKeyword: DuplicateMatch[] = [];
  // 同じ予定と言い切れるもの。投稿させずに既存の予定へ案内する（「違う予定として投稿」で閉じられる警告では防げなかった）:
  //   同じ商品ページ／空白・記号を除いた名前が同じで、発売日（開催日）か予約・受注の期間も同じ
  const strong: DuplicateMatch[] = [];
  const strongIds = new Set<string>();
  const toMatch = (row: Record<string, unknown>): DuplicateMatch => ({
    id: row.id as string,
    title: row.title as string,
    date: row.event_date as string,
    endDate: (row.end_date as string | null) ?? null,
    prefecture: normalizePrefecture(row.prefecture as string | null) ?? null,
    sourceUrl: row.source_url as string | null,
    authorId: (row.author_id as string | null) ?? null,
  });
  const markStrong = (row: Record<string, unknown>) => {
    if (strongIds.has(row.id as string)) return;
    strongIds.add(row.id as string);
    strong.push(toMatch(row));
  };
  const squashed = squashTitle(title);
  const newPrefStrong = normalizePrefecture(opts?.prefecture ?? null) ?? null;
  // 巡回する POP UP の別会場（同じ名前で都道府県が違う）は同じ予定ではない
  const samePlace = (row: Record<string, unknown>) => {
    const rp = normalizePrefecture(row.prefecture as string | null) ?? null;
    return !newPrefStrong || !rp || newPrefStrong === rp;
  };

  if (sourceUrl) {
    const normUrl = normalizeSourceUrl(sourceUrl);
    const tweetId = extractTweetId(sourceUrl);
    // X/TwitterURLはツイートIDのパターンマッチで検索（twitter.com/x.com・クエリパラメータゆれを吸収）
    // 非TwitterURLは正規化URL・元URLの2クエリで対応
    const queries = tweetId
      ? [supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id').eq('work_id', workId).eq('pool', 0).ilike('source_url', `%/status/${tweetId}%`)]
      : [
          supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id').eq('work_id', workId).eq('pool', 0).eq('source_url', sourceUrl),
          supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id').eq('work_id', workId).eq('pool', 0).eq('source_url', normUrl),
        ];
    const results = await Promise.all(queries);
    const urlDedup = new Set<string>();
    for (const { data } of results) {
      for (const row of data ?? []) {
        if (urlDedup.has(row.id as string)) continue;
        urlDedup.add(row.id as string);
        seen.add(row.id as string);
        byUrl.push({
          id: row.id as string,
          title: row.title as string,
          date: row.event_date as string,
          endDate: (row.end_date as string | null) ?? null,
          prefecture: normalizePrefecture(row.prefecture as string | null) ?? null,
          sourceUrl: row.source_url as string | null,
          authorId: (row.author_id as string | null) ?? null,
        });
      }
    }
  }

  // 購入先の URL が同じ予定（2026-10-04）。タイトルが少し違うと（「クリスマスグッズ」「クリスマスビジュアルグッズ」）
  // タイトルの判定をすり抜けて、同じ商品のページを指す予定が2つできていた。検索結果のページは同じでも別の商品なので見ない
  const buyUrls = [...new Set((opts?.buyUrls ?? []).map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u) && !isSearchPageUrl(u)))].slice(0, 5);
  if (buyUrls.length) {
    const results = await Promise.all(buyUrls.flatMap((u) => [
      supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id').eq('work_id', workId).eq('pool', 0).eq('link_url', u),
      // jsonb の包含は JSON の文字列で渡す。配列のまま渡すと Postgres の配列の書き方（{...}）になり、
      // % や & を含む URL（ほぼすべての購入リンク）で「invalid input syntax for type json」になって何も返らなかった（2026-10-04）
      supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id').eq('work_id', workId).eq('pool', 0).contains('offers', JSON.stringify([{ url: u }])),
    ]));
    for (const [i, { data }] of results.entries()) {
      // 止めるのは商品ページが同じときだけ。公式のお知らせページは別の予定（3日ある試合・各会場の POP UP）も同じページを指す。
      // 名前も同じか、片方がもう片方を含むときだけ（自動で付けた楽天などのリンクが、別の商品の予定にも付いていることがある）
      const product = isProductPageUrl(buyUrls[Math.floor(i / 2)]);
      for (const row of data ?? []) {
        // 発売日が1か月以上離れていれば別の発売（同じ名前の再販・別の弾。まどマギのクリアカード 9/4 と 10/24）
        const farApart = !!opts?.date && !!row.event_date && Math.abs(Date.parse(row.event_date as string) - Date.parse(opts.date)) > 30 * 86400_000;
        if (product && !farApart && relatedTitle(title, row.title as string, opts?.workName)) markStrong(row);
        if (seen.has(row.id as string)) continue;
        seen.add(row.id as string);
        byUrl.push({
          id: row.id as string,
          title: row.title as string,
          date: row.event_date as string,
          endDate: (row.end_date as string | null) ?? null,
          prefecture: normalizePrefecture(row.prefecture as string | null) ?? null,
          sourceUrl: row.source_url as string | null,
          authorId: (row.author_id as string | null) ?? null,
        });
      }
    }
  }

  // 同じ画像（X の同じ画像など）。止めはせず、似た投稿として知らせる
  const imageKeys = [...new Set((opts?.imageUrls ?? []).map(imageKey).filter((k): k is string => !!k))].slice(0, 4);
  if (imageKeys.length) {
    const results = await Promise.all(imageKeys.map((k) =>
      supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id').eq('work_id', workId).eq('pool', 0)
        .ilike('image_url', `%${k.replace(/[%_\\]/g, (c) => `\\${c}`)}%`).limit(20)));
    for (const { data } of results) {
      for (const row of data ?? []) {
        if (seen.has(row.id as string) || !samePlace(row)) continue;
        seen.add(row.id as string);
        byUrl.push(toMatch(row));
      }
    }
  }

  // 予約・受注の期間が同じ予定。名前が（空白・記号を除いて）同じなら同じ予定、片方がもう片方を含むなら似た投稿
  if (opts?.preorderStart) {
    let q = supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, author_id')
      .eq('work_id', workId).eq('pool', 0).eq('preorder_start_date', opts.preorderStart);
    q = opts.preorderEnd ? q.eq('preorder_end_date', opts.preorderEnd) : q.is('preorder_end_date', null);
    const { data } = await q.limit(200);
    const strip = (t: string) => squashTitle(stripForKeywords(t, opts.workName));
    const mine = strip(title);
    for (const row of data ?? []) {
      if (!samePlace(row)) continue;
      const theirs = strip(row.title as string);
      if (squashTitle(row.title as string) === squashed || (mine && mine === theirs)) markStrong(row);
      else if (!(mine && theirs && mine.length >= 4 && theirs.length >= 4 && (mine.includes(theirs) || theirs.includes(mine)))) continue;
      if (seen.has(row.id as string)) continue;
      seen.add(row.id as string);
      byDateKeyword.push(toMatch(row));
    }
  }

  const norm = normalizeTitleForDup(title);
  // プレフィックス+ワイルドカードで検索: 「イベント」→「イベント 東京」等の地名付きも検知
  const [{ data: d1 }, { data: d2 }] = await Promise.all([
    supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, category, author_id').eq('work_id', workId).eq('pool', 0).ilike('title', `${title}%`),
    supabase.from('events').select('id, title, event_date, end_date, prefecture, source_url, category, author_id').eq('work_id', workId).eq('pool', 0).ilike('title', `${norm}%`),
  ]);
  const dedup = new Set<string>();
  const titleData = [...(d1 ?? []), ...(d2 ?? [])].filter(r => {
    if (dedup.has(r.id as string)) return false;
    dedup.add(r.id as string);
    // event_date が null のイベントは壊れたデータとして重複対象から除外
    if (!r.event_date) return false;
    return true;
  });
  for (const row of titleData) {
    const rowCategory = (row.category as string | null) ?? null;
    // 両方カテゴリあって全く重ならない場合はスキップ（別イベント扱い）
    if (categoriesDisjoint(category, rowCategory)) continue;
    // 正規化タイトルがnormと完全一致、またはnorm+スペースで始まる（地名付きバリアント）
    const rowNorm = normalizeTitleForDup(row.title as string);
    const titleMatch = rowNorm === norm || rowNorm.startsWith(`${norm} `);
    if (rowNorm === norm && samePlace(row) && opts?.date && row.event_date === opts.date) markStrong(row);
    if (!seen.has(row.id as string) && titleMatch) {
      seen.add(row.id as string);
      byTitle.push({
        id: row.id as string,
        title: row.title as string,
        date: row.event_date as string,
        endDate: (row.end_date as string | null) ?? null,
        prefecture: normalizePrefecture(row.prefecture as string | null) ?? null,
        sourceUrl: row.source_url as string | null,
        authorId: (row.author_id as string | null) ?? null,
      });
    }
  }

  // ─── 日付一致 + キーワード類似度 ───
  // 期間が重なる既存予定のうち、作品名・汎用語を除いたキーワードが半分以上重なるものを検知
  if (opts?.date) {
    const newStart = opts.date;
    const newEnd = opts.endDate || opts.date;
    const newKeywords = stripForKeywords(title, opts.workName);
    if (newKeywords) {
      const { data: d3 } = await supabase
        .from('events')
        .select('id, title, event_date, end_date, prefecture, source_url, category, author_id')
        .eq('work_id', workId).eq('pool', 0)
        .lte('event_date', newEnd)
        .or(`end_date.gte.${newStart},and(end_date.is.null,event_date.gte.${newStart})`);
      const newPref = normalizePrefecture(opts.prefecture ?? null) ?? null;
      for (const row of d3 ?? []) {
        if (!row.event_date) continue;
        const rowPref = normalizePrefecture(row.prefecture as string | null) ?? null;
        if (newPref && rowPref && newPref !== rowPref) continue;
        const rowKeywords = stripForKeywords(row.title as string, opts.workName);
        if (!rowKeywords) continue;
        // 空白・記号を除いた名前まで同じで、期間も重なる＝同じ予定（ほかの判定で先に見つかっていても）
        const kw = squashTitle(rowKeywords);
        if (squashTitle(row.title as string) === squashed || (kw.length >= 2 && kw === squashTitle(newKeywords))) markStrong(row);
        if (seen.has(row.id as string)) continue;
        const sim = bigramSimilarity(newKeywords, rowKeywords);
        // カテゴリ不一致は通常スキップだが、類似度が非常に高い場合は同一予定の
        // カテゴリ選択ゆれ（例: グッズ/グルメ）とみなして検知する
        const rowCategory = (row.category as string | null) ?? null;
        const catMismatch = categoriesDisjoint(category, rowCategory);
        if (sim < (catMismatch ? 0.75 : 0.5)) continue;
        seen.add(row.id as string);
        byDateKeyword.push({
          id: row.id as string,
          title: row.title as string,
          date: row.event_date as string,
          endDate: (row.end_date as string | null) ?? null,
          prefecture: rowPref,
          sourceUrl: row.source_url as string | null,
          authorId: (row.author_id as string | null) ?? null,
        });
      }
    }
  }

  return { byUrl, byTitle, byDateKeyword, strong };
}

/** 同じ名前で場所（都道府県）が違う既存予定か。巡回するPOP UP・コラボカフェの各会場は重複ではない。 */
export function isOtherPlaceMatch(m: DuplicateMatch, prefecture?: string | null): boolean {
  const pref = normalizePrefecture(prefecture);
  return !!pref && !!m.prefecture && m.prefecture !== pref;
}

/** 同じ名前で場所が違う予定（巡回するPOP UP・コラボカフェ等）を、タイトルの後ろに都道府県を付けて区別する。
 *  既存の同名予定にもまだ付いていなければ付ける（一覧で「どれがどこの会場か」が分からないため）。
 *  他人の予定は /api/update-event-title（地名を足すだけの書き換えしか通さない）経由で直す。
 *  返り値は新しい予定に使うタイトル。同名の予定が無い・場所が同じなら入力のまま返す。 */
export async function distinguishSameNameByPlace(
  workId: string, title: string, prefecture: string | null | undefined, category: string | null, userId: string,
): Promise<string> {
  const base = title.trim();
  const pref = normalizePrefecture(prefecture);
  if (!pref) return base;
  const { byTitle } = await findDuplicateEvents(workId, base, null, category);
  if (!byTitle.some((m) => isOtherPlaceMatch(m, pref))) return base;

  const baseNorm = normalizeTitleForDup(base);
  const apiBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
  const { data: { session } } = await supabase.auth.getSession();
  for (const m of byTitle) {
    // 地名がまだ付いていない（元のタイトルのまま）ものだけ
    if (!m.prefecture || normalizeTitleForDup(m.title) !== baseNorm || m.title.includes(m.prefecture)) continue;
    const next = `${m.title.trim()} ${m.prefecture}`;
    try {
      if (m.authorId === userId) await updateEvent(m.id, { title: next });
      else if (session?.access_token) {
        await fetch(`${apiBase}/api/update-event-title`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ event_id: m.id, title: next }),
        });
      }
    } catch { /* 既存側を直せなくても投稿は続ける */ }
  }
  return base.includes(pref) ? base : `${base} ${pref}`;
}

// 作品未確定時のフォールバック: 全作品横断でタイトルがほぼ一致する予定を探す（保守的＝正規化完全一致）。
export async function findDuplicatesByTitleGlobal(title: string): Promise<DuplicateMatch[]> {
  const norm = normalizeTitleForDup(title);
  if (!norm) return [];
  const { data } = await supabase
    .from('events')
    .select('id, title, event_date, end_date, prefecture, source_url, author_id')
    .eq('pool', 0)
    .ilike('title', `${title}%`)
    .limit(50);
  const out: DuplicateMatch[] = [];
  const seen = new Set<string>();
  for (const row of data ?? []) {
    const id = row.id as string;
    if (seen.has(id) || !row.event_date) continue;
    if (normalizeTitleForDup(row.title as string) !== norm) continue;
    seen.add(id);
    out.push({
      id,
      title: row.title as string,
      date: row.event_date as string,
      endDate: (row.end_date as string | null) ?? null,
      prefecture: normalizePrefecture(row.prefecture as string | null) ?? null,
      sourceUrl: row.source_url as string | null,
      authorId: (row.author_id as string | null) ?? null,
    });
  }
  return out;
}

// ─── いいね ────────────────────────────────────────────────────────

// 1タップ = +1（10回連打対応）
// like行の確保と like_count 加算は SECURITY DEFINER 関数で行う（events直接UPDATEを廃止）
export async function addLikeTap(eventId: string, _userId: string): Promise<number> {
  const { data, error } = await supabase.rpc('add_like_tap', { p_event_id: eventId });
  if (error) throw error;
  return (data as number) ?? 0;
}

/** ♡ を押した予定を引くための控え（探すの一覧と、開いた詳細）。ヒントのきっかけ（lib/moments.ts）に使うだけ */
const likeIndex = new Map<string, CalendarEvent>();
function indexEvents(list: CalendarEvent[]): void {
  for (const e of list) likeIndex.set(e.id, e);
}
/** この起動で読んだ予定を id で引く（lib/peekEvent.ts） */
export const peekIndexed = (id: string): CalendarEvent | null => likeIndex.get(id) ?? null;

/** want を渡すとその状態にする（画面の表示が古くても、押した人の意図と逆にならない）。無ければ反転する。
 *  保存できなければ投げる（読んでから書くと、圏外で読みのやり直しに7秒かかり、失敗に気づけるのが遅れるので、want があれば先に読まない） */
export async function toggleLike(eventId: string, userId: string, want?: boolean): Promise<{ liked: boolean; count: number }> {
  await ensureCanSave();
  let liked = want;
  if (liked === undefined) {
    const { data: existing, error } = await supabase
      .from('likes')
      .select('id')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    liked = !existing;
  }

  // 今回の書き込みで付いたか（もう付いていた＝23505 は成功として扱う。likes は event_id と user_id で一意）
  let added = false;
  if (liked) {
    const { error } = await supabase.from('likes').insert({ event_id: eventId, user_id: userId });
    if (error && error.code !== '23505') throw error;
    added = !error;
  } else {
    const { error } = await supabase.from('likes').delete().eq('event_id', eventId).eq('user_id', userId);
    if (error) throw error;
  }
  noteLikes(userId, [eventId], liked);

  // 画面に返す件数は likes を直接数える（ここは誰でも読めるので必ず正しい）。
  // ここから先は保存できた後なので、失敗しても投げない（数えられなければ、いま見えている数のまま）
  const { count } = await supabase
    .from('likes')
    .select('*', { count: 'exact', head: true })
    .eq('event_id', eventId);

  // 保存してある events.like_count も揃える。**直接UPDATEしないこと**:
  // events の UPDATE は本人のみに絞られているので、他人の投稿だと黙って弾かれ、
  // 件数が上がらないまま残る（→ sql/2026-09-01-like-count-fix.sql）。
  // RPC が未適用の環境でも表示は上の count で成立するので、失敗は無視してよい。
  await supabase.rpc('sync_like_count', { p_event_id: eventId });

  // 端末カレンダーに書く設定なら、起動・復帰を待たずに反映する（外したら消える）
  requestDeviceCalendarSync(userId);
  // Googleで連携していれば、FanHive カレンダーにも反映する
  requestGoogleSync();

  // カレンダーを開いたときに、この予定の日の点を落とす（lib/calArrivals.ts。どの画面の ♡ でも）
  if (added) noteArrival(eventId); else if (!liked) dropArrival(eventId);

  // オンボーディングの案内は「いいねしたらカレンダーへ」なので、どの画面で押しても拾えるように知らせる
  if (added) {
    window.dispatchEvent(new CustomEvent(LIKED_EVENT, { detail: { id: eventId } }));
    // ヒントを出す瞬間を数える（components/Hints.tsx）
    // 全員の ♡ が通る所なので、ここで何かあっても ♡ は成功のままにする
    try { noteLiked(likeIndex.get(eventId) ?? null); } catch { /* 数えないだけ */ }
  }

  return { liked, count: count ?? getLike(eventId)?.count ?? likeIndex.get(eventId)?.likes ?? (liked ? 1 : 0) };
}

// ─── ユーザー設定 ──────────────────────────────────────────────────

export type SupabaseUserSettings = {
  theme?: string;
  font?: string;
  accentColor?: string;
};

export async function getUserSettings(userId: string): Promise<SupabaseUserSettings | null> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('theme, font, accent_color')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return { theme: data.theme, font: data.font, accentColor: data.accent_color };
}

export async function updateUserSettings(userId: string, s: SupabaseUserSettings): Promise<void> {
  const { error } = await supabase
    .from('user_settings')
    .upsert(
      { user_id: userId, theme: s.theme, font: s.font, accent_color: s.accentColor, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
  if (error) throw error;
}

// 行が無い人の行を、テーマと色を空にして先に作る。空にしないと列の既定値（ライト・黒 #2C2C2A）が入り、
// 名前や推しカードを保存した次の起動で、アプリの色が黒に変わる（2026-12-29）。もう行がある人には何も書かない
const settingsRowReady = new Set<string>();
async function ensureSettingsRow(userId: string): Promise<void> {
  if (settingsRowReady.has(userId)) return;
  const { error } = await supabase.from('user_settings')
    .upsert({ user_id: userId, theme: null, font: null, accent_color: null }, { onConflict: 'user_id', ignoreDuplicates: true });
  // 行を作れないまま続けて書くと、列の既定値（黒）の行ができるので、ここで止める
  if (error) throw error;
  settingsRowReady.add(userId);
}

export async function getDisplayName(userId: string): Promise<string | null> {
  const { data } = await supabase
    .from('user_settings')
    .select('display_name')
    .eq('user_id', userId)
    .maybeSingle();
  return (data?.display_name as string | null) ?? null;
}

export async function saveDisplayName(userId: string, name: string): Promise<void> {
  // 「FanHive」「公式」「運営」は公式アカウントと見分けがつかなくなるので使えない（constants.ts）
  if (!isOfficialUser(userId) && isReservedDisplayName(name)) throw new Error('reserved_name');
  await ensureCanSave();
  await ensureSettingsRow(userId);
  const { error } = await supabase
    .from('user_settings')
    .upsert(
      { user_id: userId, display_name: name.trim() || null, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
  if (error) throw error;
  noteMine(userId, { name: name.trim() });
}

// 居住地は本人にしか見せない。user_settings は公開プロフィール用に他人もselectできるため、
// 本人限定select の user_private に置く（sql/2026-07-23-home-prefecture-private.sql で移送）。
export async function getHomePrefecture(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('user_private')
    .select('home_prefecture')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data?.home_prefecture as string | null | undefined) ?? null;
}

export async function saveHomePrefecture(userId: string, prefecture: string | null): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase
    .from('user_private')
    .upsert(
      { user_id: userId, home_prefecture: prefecture, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
  if (error) throw error;
}

export async function getAvatarEmoji(userId: string): Promise<string | null> {
  const { data } = await supabase
    .from('user_settings')
    .select('avatar_emoji')
    .eq('user_id', userId)
    .maybeSingle();
  return (data?.avatar_emoji as string | null) ?? null;
}

export async function saveAvatarEmoji(userId: string, emoji: string | null): Promise<void> {
  await ensureCanSave();
  await ensureSettingsRow(userId);
  const { error } = await supabase
    .from('user_settings')
    .upsert(
      { user_id: userId, avatar_emoji: emoji, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
  if (error) throw error;
  noteMine(userId, { avatar: emoji });
}

export async function getXUrl(userId: string): Promise<string | null> {
  const { data } = await supabase
    .from('user_settings')
    .select('x_url')
    .eq('user_id', userId)
    .maybeSingle();
  return (data?.x_url as string | null) ?? null;
}

export async function saveXUrl(userId: string, xUrl: string | null): Promise<void> {
  await ensureCanSave();
  await ensureSettingsRow(userId);
  const { error } = await supabase
    .from('user_settings')
    .upsert(
      { user_id: userId, x_url: xUrl || null, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
  if (error) throw error;
}

// プロフィール追加項目（一言コメント・推し・好きな作品）。
// 要SQL: ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS bio TEXT, ADD COLUMN IF NOT EXISTS oshi TEXT, ADD COLUMN IF NOT EXISTS fav_works TEXT;
// カラム未追加でもアプリが壊れないよう、取得は分離してベストエフォートにする。
// points（推しポイント）と since（いつから・YYYY-MM）は推しカードの1枚目から入る（2026-12-28・sql/2026-12-28-oshi-card-profile.sql）
export type ProfileExtras = { bio: string | null; oshi: string | null; favWorks: string | null; points: string[]; since: string | null };
// 列を足す SQL が流れる前の DB では読めない。一度分かったら、この起動の間は前からある列だけを読む
let noCardColumns = false;

/** 読めなければ投げる（空で返すと、書いてある推し・作品を「無い」と見せ、空で上書きする元になる） */
export async function getProfileExtras(userId: string): Promise<ProfileExtras> {
  const read = (columns: string) => supabase.from('user_settings').select(columns).eq('user_id', userId).maybeSingle();
  const all = !noCardColumns; // 同時に2つ呼ばれた時に、先に失敗した方の印で、もう片方の読み直しを飛ばさない
  let res = await read(all ? 'bio, oshi, fav_works, oshi_points, oshi_since' : 'bio, oshi, fav_works');
  if (res.error && all) { noCardColumns = noCardColumns || res.error.code === '42703'; res = await read('bio, oshi, fav_works'); }
  if (res.error) throw res.error;
  const data = res.data as unknown as Record<string, unknown> | null;
  return {
    bio: (data?.bio as string | null) ?? null,
    oshi: (data?.oshi as string | null) ?? null,
    favWorks: (data?.fav_works as string | null) ?? null,
    points: Array.isArray(data?.oshi_points) ? (data.oshi_points as string[]).slice(0, 3) : [],
    since: (data?.oshi_since as string | null) ?? null,
  };
}

/** late … 失敗しても知らせない保存（推しカードの写し）。止めると二度と届かないので、つながるまで待たせておく */
export async function saveProfileExtras(userId: string, extras: Partial<ProfileExtras>, { late = false } = {}): Promise<void> {
  if (!late) await ensureCanSave();
  await ensureSettingsRow(userId);
  const row: Record<string, unknown> = { user_id: userId, updated_at: new Date().toISOString() };
  if ('bio' in extras) row.bio = extras.bio?.trim() || null;
  if ('oshi' in extras) row.oshi = extras.oshi?.trim() || null;
  if ('favWorks' in extras) row.fav_works = extras.favWorks?.trim() || null;
  const { error } = await supabase.from('user_settings').upsert(row, { onConflict: 'user_id' });
  if (error) throw error;
  noteMine(userId, {
    ...('bio' in extras ? { bio: extras.bio?.trim() ?? '' } : {}),
    ...('oshi' in extras ? { oshi: extras.oshi?.trim() ?? '' } : {}),
    ...('favWorks' in extras ? { favWorks: extras.favWorks?.trim() ?? '' } : {}),
  });
  // 後から足した列は分けて書く。列がまだ無くて失敗しても、上の3つは入っている
  if (!('points' in extras) && !('since' in extras)) return;
  const more: Record<string, unknown> = { user_id: userId };
  if ('points' in extras) more.oshi_points = extras.points?.length ? extras.points : null;
  if ('since' in extras) more.oshi_since = extras.since || null;
  const { error: moreError } = await supabase.from('user_settings').upsert(more, { onConflict: 'user_id' });
  if (moreError && moreError.code !== '42703' && moreError.code !== 'PGRST204') throw moreError;
}

/** 名前が読めなければ投げる。数は読めなかった物だけ null（読めた名前まで捨てない） */
export async function getUserPublicProfile(userId: string): Promise<{
  displayName: string | null;
  xUrl: string | null;
  avatarEmoji: string | null;
  postedCount: number | null;
  receivedLikes: number | null;
  likesGiven: number | null;
  works: number;
  birthdayPosts: number | null;
}> {
  const orNull = (count: Promise<number>) => count.catch(() => null);
  const [settingsRes, posted, likes, likesGv, worksArr, birthday] = await Promise.all([
    supabase.from('user_settings').select('display_name, x_url, avatar_emoji').eq('user_id', userId).maybeSingle(),
    orNull(countUserPostedEvents(userId)),
    orNull(getTotalReceivedLikes(userId)),
    orNull(countUserLikesGiven(userId)),
    listRecentWorks(userId),
    orNull(countUserEventsByCategory(userId, '誕生日')),
  ]);
  if (settingsRes.error) throw settingsRes.error;
  return {
    displayName: (settingsRes.data?.display_name as string | null) ?? null,
    xUrl: (settingsRes.data?.x_url as string | null) ?? null,
    avatarEmoji: (settingsRes.data?.avatar_emoji as string | null) ?? null,
    postedCount: posted,
    receivedLikes: likes,
    likesGiven: likesGv,
    works: worksArr.length,
    birthdayPosts: birthday,
  };
}

// ─── 共有テーマ ────────────────────────────────────────────────────

export type SharedThemeData = {
  theme: string;
  font: string;
  accentColor: string;
  communityThemeId: string;
  calWeekday?: string;
  calSaturday?: string;
  calSunday?: string;
  calOtherMonth?: string;
};

export type SharedTheme = {
  id: string;
  name: string;
  authorId: string;
  themeData: SharedThemeData;
  useCount: number;
  createdAt: string;
};

export async function listSharedThemes(): Promise<SharedTheme[]> {
  const { data, error } = await supabase
    .from('shared_themes')
    .select('id, name, author_id, theme_data, use_count, created_at')
    .order('use_count', { ascending: false })
    .limit(30);
  if (error) return [];
  return (data ?? []).map(r => ({
    id: r.id as string,
    name: (r.name as string) ?? '名前なし',
    authorId: r.author_id as string,
    themeData: r.theme_data as SharedThemeData,
    useCount: (r.use_count as number) ?? 0,
    createdAt: r.created_at as string,
  }));
}

export async function shareTheme(authorId: string, name: string, themeData: SharedThemeData): Promise<void> {
  const { error } = await supabase
    .from('shared_themes')
    .insert({ author_id: authorId, name, theme_data: themeData, use_count: 0 });
  if (error) throw error;
}

export async function incrementThemeUseCount(themeId: string): Promise<void> {
  const { data } = await supabase.from('shared_themes').select('use_count').eq('id', themeId).single();
  await supabase.from('shared_themes').update({ use_count: ((data?.use_count as number) ?? 0) + 1 }).eq('id', themeId);
}

export async function deleteSharedTheme(themeId: string): Promise<void> {
  const { data, error } = await supabase
    .from('shared_themes')
    .delete()
    .eq('id', themeId)
    .select();
  if (error) throw error;
  // RLSポリシーが未設定だと0行削除でもエラーにならないため明示的にチェック
  if (!data || data.length === 0) throw new Error('no_rows_deleted');
}

// ─── ウィジェット用 ────────────────────────────────────────────────

// ＋（カレンダーに追加）の件数・自分の追加状態。テーブル未作成でも落ちないよう安全側に倒す。
export async function getCalendarAddData(eventId: string, userId?: string): Promise<{ count: number; added: boolean }> {
  const { data, error } = await supabase.from('calendar_adds').select('user_id').eq('event_id', eventId);
  if (error) return { count: 0, added: false };
  const rows = data ?? [];
  return { count: rows.length, added: !!(userId && rows.some((r) => r.user_id === userId)) };
}

export async function toggleCalendarAdd(eventId: string, userId: string): Promise<{ added: boolean; count: number }> {
  await ensureCanSave();
  const { data: existing, error: readError } = await supabase
    .from('calendar_adds').select('id').eq('event_id', eventId).eq('user_id', userId).maybeSingle();
  if (readError) throw readError;
  const { error } = existing
    ? await supabase.from('calendar_adds').delete().eq('id', existing.id)
    : await supabase.from('calendar_adds').insert({ event_id: eventId, user_id: userId });
  if (error) throw error;
  const { count } = await supabase
    .from('calendar_adds').select('*', { count: 'exact', head: true }).eq('event_id', eventId);
  return { added: !existing, count: count ?? 0 };
}

// ── 個人の「行く日（来店予定）」。本人のみ読み書き。events は書き換えない ──
export async function listEventVisits(eventId: string, userId: string): Promise<EventVisit[]> {
  const { data, error } = await supabase
    .from('event_visits').select('id, start_date, end_date')
    .eq('event_id', eventId).eq('user_id', userId).order('start_date');
  if (error && !noTable(error)) throw error;
  return (data ?? []).map((r) => ({ id: r.id as string, start: r.start_date as string, end: r.end_date as string }));
}

export async function addEventVisit(eventId: string, userId: string, start: string, end: string): Promise<EventVisit | null> {
  // 「行く」登録＝自分のカレンダーに出したいので、いいねも確保（案①）。先に付ける（♡ が無いと、行く日だけ入ってカレンダーに出ない）
  try { await likeEvent(eventId, userId); } catch { return null; }
  const { data, error } = await supabase
    .from('event_visits').insert({ event_id: eventId, user_id: userId, start_date: start, end_date: end })
    .select('id, start_date, end_date').single();
  if (error || !data) return null;
  requestGoogleSync();
  return { id: data.id as string, start: data.start_date as string, end: data.end_date as string };
}

export async function removeEventVisit(visitId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('event_visits').delete().eq('id', visitId);
  if (error) throw error;
  requestGoogleSync();
}

// いいねを冪等に付与（無ければ追加して like_count 更新）。toggleLike と違い解除しない。
export async function likeEvent(eventId: string, userId: string): Promise<void> {
  await ensureCanSave();
  const { data: existing, error: readError } = await supabase
    .from('likes').select('id').eq('event_id', eventId).eq('user_id', userId).maybeSingle();
  if (readError) throw readError;
  if (existing) return;
  const { error } = await supabase.from('likes').insert({ event_id: eventId, user_id: userId });
  if (error && error.code !== '23505') throw error;
  noteLikes(userId, [eventId], true);
  if (error) return;
  // events を直接 UPDATE しない（他人の投稿では黙って弾かれる。自分の投稿でも、数えられなかった時に 0 を書いていた）。toggleLike と同じ
  await supabase.rpc('sync_like_count', { p_event_id: eventId });
  requestGoogleSync();
}

// ── 共同編集: 購入リンクの追記（append-only） ──
export type OfferContrib = { id: string; offer: Offer; createdBy: string | null };

export async function listOfferContribs(eventId: string): Promise<OfferContrib[]> {
  const { data, error } = await supabase
    .from('event_offer_contribs').select('id, offer, created_by').eq('event_id', eventId).order('created_at');
  if (error) return [];
  return (data ?? []).map((r) => ({ id: r.id as string, offer: r.offer as Offer, createdBy: (r.created_by as string | null) ?? null }));
}

export async function addOfferContrib(eventId: string, offer: Offer, userId: string): Promise<OfferContrib | null> {
  if (!(await canSave())) return null;
  const { data, error } = await supabase
    .from('event_offer_contribs').insert({ event_id: eventId, offer, created_by: userId }).select('id, offer, created_by').single();
  if (error) return null;
  return { id: data.id as string, offer: data.offer as Offer, createdBy: (data.created_by as string | null) ?? null };
}

export async function removeOfferContrib(id: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('event_offer_contribs').delete().eq('id', id);
  if (error) throw error;
}

/** 投稿本体の販路リストを差し替える（投稿者のみ。RLS events_update_self で他人は0件更新になる）。
 * 代表販路の要約フィールド（link_url/affiliate_url/retailer）も張り替える。空にしたときは
 * getOffers の旧 link フォールバックで消したリンクが復活しないよう link 系も null にする。
 * price は「商品の値段」であってリンクの属性ではないので触らない（手入力値を壊さない）。 */
export async function updateEventOffers(eventId: string, offers: Offer[]): Promise<void> {
  await ensureCanSave();
  const prim = primaryOffer(offers);
  const { data, error } = await supabase
    .from('events')
    .update({
      offers,
      link_url: prim?.url ?? null,
      affiliate_url: prim?.affiliateUrl ?? null,
      has_affiliate: prim?.hasAffiliate ?? false,
      retailer: prim?.retailer ?? null,
    })
    .eq('id', eventId)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('not_permitted');
}

// ── 共同編集: 日時/状態の編集パッチ ──
export type EventPatch = Partial<Pick<CalendarEvent, 'date' | 'dateLabel' | 'endDate' | 'time' | 'isOrderMade' | 'preorderStart' | 'preorderEnd' | 'price' | 'priceMax' | 'saleStatus'>> & {
  /** 取り消された購入リンクのURL。events.offers は書き換えず、実効値の計算時に除外する。
   * 日付編集と同じく履歴に残り「戻す」で復活できる（誰でも取り消せる＝共同編集）。 */
  removedOfferUrls?: string[];
  /** ソース（どこで知ったか）として足されたURL。買えるページではないので購入リンクには混ぜない。
   * E1 の event_sources ができるまでの置き場所。表示は詳細ページが edits から直接組み立てる。 */
  addedSourceUrls?: string[];
  /** 型に収まらない詳しい情報（購入制限・整理券など）の自由記入。
   * 「自由に書ける公開の場所は作らない」方針なので**画面には出さない**。運営とAIが読んで項目に反映する（E6）。 */
  addedNote?: string;
};
export type EventEdit = { id: string; patch: EventPatch; createdBy: string | null; createdAt: string };

/** 読めなかった時は、一覧で重ねた分を返す（空だと、直す前の日付に戻って見える） */
export async function listEventEdits(eventId: string): Promise<EventEdit[]> {
  const { data, error } = await supabase
    .from('event_edits').select('id, patch, created_by, created_at').eq('event_id', eventId).order('created_at', { ascending: true });
  if (error) return editsByEvent.get(eventId) ?? [];
  return (data ?? []).map((r) => ({ id: r.id as string, patch: (r.patch as EventPatch) ?? {}, createdBy: (r.created_by as string | null) ?? null, createdAt: r.created_at as string }));
}

export async function addEventEdit(eventId: string, patch: EventPatch, userId: string): Promise<EventEdit | null> {
  if (!(await canSave())) return null;
  const { data, error } = await supabase
    .from('event_edits').insert({ event_id: eventId, patch, created_by: userId }).select('id, patch, created_by, created_at').single();
  if (error) return null;
  invalidateEventEdits();
  return { id: data.id as string, patch: (data.patch as EventPatch) ?? {}, createdBy: (data.created_by as string | null) ?? null, createdAt: data.created_at as string };
}

export async function removeEventEdit(id: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('event_edits').delete().eq('id', id);
  if (error) throw error;
  invalidateEventEdits(); // 「戻す」で元に戻した内容を一覧にも反映する
}

/** base イベントに編集パッチを古い順に重ねた「実効値」を返す。 */
export function applyEdits<T extends CalendarEvent>(event: T, edits: EventEdit[]): T {
  let e = { ...event };
  const removed = new Set<string>();
  let priceEdited = false;
  for (const ed of edits) {
    if (typeof ed.patch.price === 'number') priceEdited = true;
    // ソースは予定の項目ではないので実効値には畳み込まない（詳細ページが edits から並べる）
    const { removedOfferUrls, addedSourceUrls: _sources, addedNote: _note, ...rest } = ed.patch;
    for (const u of removedOfferUrls ?? []) removed.add(u);
    e = { ...e, ...rest };
  }
  if (removed.size) {
    // getOffers は offers が空だと旧 link から1件合成するので、それも含めて除外する
    const kept = getOffers(e).filter((o) => !removed.has(o.url));
    const linkGone = !!e.link && (removed.has(e.link) || kept.length === 0);
    // 代表価格も残った販路から取り直す。events.price は取り消したリンクの値段のことがあり、
    // そのまま出すと「リンクを直したのに間違った値段が出続ける」。取れなければ値段なし。
    // ただし人が値段を直していればそれを優先する（下）。
    e = { ...e, offers: kept, ...(priceEdited ? {} : { price: primaryOffer(kept)?.price }), ...(linkGone ? { link: undefined, affiliateUrl: undefined } : {}) };
  }
  // ＋αで値段が直されていれば、販路の値段より優先して出す（詳細ページが見る）
  if (priceEdited) e = { ...e, priceEdited: true };
  return e;
}

// ── 共同編集: 在庫情報の追記ログ ──
export type StockReport = { id: string; note: string; createdBy: string | null; createdAt: string };

export async function listStockReports(eventId: string): Promise<StockReport[]> {
  const { data, error } = await supabase
    .from('stock_reports').select('id, note, created_by, created_at').eq('event_id', eventId).order('created_at', { ascending: false });
  if (error) return [];
  return (data ?? []).map((r) => ({ id: r.id as string, note: r.note as string, createdBy: (r.created_by as string | null) ?? null, createdAt: r.created_at as string }));
}

export async function addStockReport(eventId: string, note: string, userId: string): Promise<StockReport | null> {
  if (!(await canSave())) return null;
  const { data, error } = await supabase
    .from('stock_reports').insert({ event_id: eventId, note, created_by: userId }).select('id, note, created_by, created_at').single();
  if (error) return null;
  return { id: data.id as string, note: data.note as string, createdBy: (data.created_by as string | null) ?? null, createdAt: data.created_at as string };
}

export async function removeStockReport(id: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('stock_reports').delete().eq('id', id);
  if (error) throw error;
}

/** raw: true でパッチを重ねない生の値を返す（詳細ページ用。自分で履歴を重ねるため）。
 *  null は「本当に無い」だけ（行が無い・id の形でない）。読めなければ投げる */
export async function getEventById(eventId: string, userId?: string, opts?: { raw?: boolean }): Promise<CalendarEvent | null> {
  if (!opts?.raw) await ensureEventEdits(); // 共同編集の修正を重ねた実効値で返す
  // 自分の ♡ は、予定を待たずに一緒に聞く
  const [{ data, error }, like] = await Promise.all([
    supabase.from('events').select('*').eq('id', eventId).single(),
    userId ? supabase.from('likes').select('id').eq('event_id', eventId).eq('user_id', userId).maybeSingle() : null,
  ]);
  if (error?.code === 'PGRST116' || error?.code === '22P02') return null;
  if (error) throw error;
  const row = data as Record<string, unknown>;
  const ev = opts?.raw ? buildEvent(row) : rowToEvent(row);
  likeIndex.set(ev.id, ev);
  if (userId && like) ev.likedByMe = like.error ? !!peekLikedIds(userId)?.has(eventId) : !!like.data;
  return ev;
}

export async function listUpcomingEvents(workId: string, from: string, limit = 5): Promise<CalendarEvent[]> {
  await ensureEventEdits(); // 共同編集の修正を重ねた実効値で返す
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .eq('work_id', workId)
    .eq('pool', 0)
    .gte('event_date', from)
    .order('event_date', { ascending: true })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map(e => rowToEvent(e as Record<string, unknown>));
}

// 期間（from〜to）で全参加作品の予定を取得。期間に重なる予定を含む。
export async function listAllParticipatedWorkEventsRange(
  userId: string, from: string, to: string,
): Promise<CalendarEvent[]> {
  await ensureEventEdits(); // 共同編集の修正を重ねた実効値で返す
  // 全参加作品を取得（listRecentWorks の limit(10) を使わない）
  const { data: parts } = await supabase
    .from('participations')
    .select('work_id, works(id, name)')
    .eq('user_id', userId);
  const workIds = (parts ?? []).map(p => p.work_id as string);
  if (workIds.length === 0) return [];
  const workMap: Record<string, string> = {};
  for (const p of parts ?? []) {
    const w = (p as unknown as { works: { id: string; name: string } | null }).works;
    if (w) workMap[w.id] = w.name;
  }
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .in('work_id', workIds)
    .eq('pool', 0)
    .lte('event_date', to)
    .or(`end_date.gte.${from},and(end_date.is.null,event_date.gte.${from})`)
    .order('event_date', { ascending: true });
  if (error) throw error;
  const events = (data ?? []).map(e => ({
    ...rowToEvent(e as Record<string, unknown>),
    workId: e.work_id as string,
    workName: workMap[e.work_id as string] ?? '',
  }));
  // お渡し日が無い受注（通常クエリから漏れる）だけ日付なしとして合流。発売月のある受注はその月に出る。
  // 現在〜未来を見ているときだけ合流（過去月ビューには出さない）。
  const today = new Date().toISOString().slice(0, 10);
  const undated = to >= today
    ? (await listUndatedActivePreorders(workIds)).map(e => ({ ...e, workName: e.workName ?? workMap[e.workId as string] ?? '' }))
    : [];
  return resolveAuthorNames(mergeDedup(events, undated));
}

export async function listAllParticipatedWorkEvents(
  userId: string, year: number, month: number,
): Promise<CalendarEvent[]> {
  const m = String(month + 1).padStart(2, '0');
  const lastDay = new Date(year, month + 1, 0).getDate();
  return listAllParticipatedWorkEventsRange(userId, `${year}-${m}-01`, `${year}-${m}-${String(lastDay).padStart(2, '0')}`);
}

// 自分がいいね済みの event_id 一覧（タイルの♡塗り反映用）。
export async function listLikedEventIds(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from('likes').select('event_id').eq('user_id', userId);
  if (error) throw error;
  const ids = new Set((data ?? []).map((r) => r.event_id as string));
  keepLikedIds(userId, ids);
  return ids;
}

// いいね（保存）タブ: 自分がいいねした予定 ＋ 自分が投稿した予定 を取得（重複排除）。
//
// 問い合わせは**同時に投げる**。以前は「取り消し販路 → いいね → 予定 → 行く日 → 名前」を
// 1つずつ順番に待っていて、スマホの回線だと往復の待ちだけで1秒前後かかっていた。
// いいねした予定は likes から events を埋め込んで1回で取る（events を id で引き直さない）。
// 画面側は savedStore.ts を通して使う（覚えておいた分をすぐ出し、裏で取り直す）。
// カレンダーに出るのは**保存した予定だけ**。
// 以前は「自分が投稿した予定」も無条件に足していたので、投稿すると必ずカレンダーに入り、外せなかった。
// 投稿時に入れるかどうかは投稿フォームのトグル（＝保存＝いいね）で決める。
export async function listSavedEvents(userId: string): Promise<CalendarEvent[]> {
  // どれか1つでも読めなければ投げる（欠けた一覧を控えに書かない・欠けた物で通知を組み直さない）
  const [, likesRes, visitsRes] = await Promise.all([
    ensureEventEdits(), // 共同編集の修正を重ねた実効値で返す（rowToEvent より先に終わっている必要がある）
    supabase.from('likes').select('event_id, events!likes_event_id_fkey(*, works(name))').eq('user_id', userId),
    supabase.from('event_visits').select('id, event_id, start_date, end_date').eq('user_id', userId),
  ]);
  if (likesRes.error) throw likesRes.error;
  if (visitsRes.error && !noTable(visitsRes.error)) throw visitsRes.error;
  const likedIds = new Set((likesRes.data ?? []).map((r) => r.event_id as string));
  keepLikedIds(userId, likedIds);
  const rows: Record<string, unknown>[] = [
    ...(likesRes.data ?? [])
      .map((r) => (r as Record<string, unknown>).events as Record<string, unknown> | null)
      // pool -1・-2 は「確認中」（情報を送った本人の分だけ ♡ が付いている。api/_submissions.ts）。本人のカレンダーにはすぐ出す
      .filter((e): e is Record<string, unknown> => !!e && (e.pool === 0 || e.pool === -1 || e.pool === -2)),
  ];
  const map = new Map<string, CalendarEvent>();
  for (const r of rows) {
    const id = r.id as string;
    if (map.has(id)) continue;
    const works = r.works as { name: string } | null;
    const ev = { ...rowToEvent(r), workName: works?.name ?? '' };
    ev.likedByMe = likedIds.has(id);
    map.set(id, ev);
  }
  // 個人の来店予定を結合（保存カレンダーの表示絞り込み・通知の基準に使う）
  for (const r of visitsRes.data ?? []) {
    const ev = map.get(r.event_id as string);
    if (!ev) continue;
    (ev.visits ??= []).push({ id: r.id as string, start: r.start_date as string, end: r.end_date as string });
  }
  // 日程（複数部・二次受付など。カレンダーと通知の両方で使う）・投稿者の名前・自分用の予定は、互いを待たずに同時に取る
  // （前は順番に待っていて、♡からカレンダーまでが重かった・12/19 軽量化）。
  // 自分用の予定は、テーブルがまだ無い環境（SQL未適用）でだけ空にする
  const [scheds, named, personal] = await Promise.all([
    listEventSchedules([...map.keys()]),
    resolveAuthorNames([...map.values()]),
    listPersonalEvents(userId).catch((e): CalendarEvent[] => { if (noTable(e as { code?: string })) return []; throw e; }),
  ]);
  const byId = new Map(named.map((e) => [e.id, e]));
  for (const s of scheds) {
    const ev = byId.get(s.eventId);
    if (ev) (ev.schedules ??= []).push(s);
  }
  return [...named, ...personal];
}

// ─── 予定の中の日程（event_schedules）──────────────────────────
// 複数部・二次受付など。表が無い環境（SQL未適用）では空のまま動く

/** 日程の入力。AI の読み取りと詳細ページの両方から使う */
export type EventScheduleInput = Omit<EventSchedule, 'id'>;

function toSchedule(r: Record<string, unknown>): EventSchedule & { eventId: string } {
  return {
    id: r.id as string, eventId: r.event_id as string, kind: r.kind as EventSchedule['kind'], label: r.label as string,
    start: r.start_date as string, end: (r.end_date as string | null) ?? undefined,
    time: ((r.start_time as string | null) ?? undefined)?.slice(0, 5), endTime: ((r.end_time as string | null) ?? undefined)?.slice(0, 5),
  };
}

export async function listEventSchedules(eventIds: string[]): Promise<(EventSchedule & { eventId: string })[]> {
  if (eventIds.length === 0) return [];
  // id は URL に並ぶので、♡ が多い人でも長くなりすぎないよう100件ずつに分ける
  const chunks = Array.from({ length: Math.ceil(eventIds.length / 100) }, (_, i) => eventIds.slice(i * 100, i * 100 + 100));
  const got = await Promise.all(chunks.map((ids) =>
    supabase.from('event_schedules').select('*').in('event_id', ids).order('start_date').order('start_time')));
  return got.flatMap(({ data, error }) => {
    if (error && !noTable(error)) throw error;
    return (data ?? []).map((r) => toSchedule(r as Record<string, unknown>));
  });
}

export async function addEventSchedules(eventId: string, items: EventScheduleInput[]): Promise<EventSchedule[]> {
  if (items.length === 0) return [];
  await ensureCanSave();
  const { data, error } = await supabase.from('event_schedules').insert(items.map((s) => ({
    event_id: eventId, kind: s.kind, label: s.label, start_date: s.start, end_date: s.end ?? null,
    start_time: s.time ?? null, end_time: s.endTime ?? null,
  }))).select('*');
  if (error) throw error;
  return (data ?? []).map((r) => toSchedule(r as Record<string, unknown>));
}

export async function removeEventSchedule(id: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('event_schedules').delete().eq('id', id);
  if (error) throw error;
}

// ─── 自分用の予定（personal_events）──────────────────────────────
// 本人のカレンダーにだけ出る予定。必須はフォロー中の作品とタイトルだけで、重複検知もしない（2026-09-29 柴野）。
// 見た目はみんなの予定と同じカードにするため CalendarEvent に寄せる（personal: true・♡済み扱い）。

export type PersonalEventInput = {
  workId: string;
  title: string;
  type?: 'event' | 'goods';
  date?: string | null;
  dateLabel?: string | null;
  endDate?: string | null;
  time?: string | null;
  endTime?: string | null;
  category?: string | null;
  price?: number | null;
  prefecture?: string | null;
  locationDetail?: string | null;
  isOrderMade?: boolean;
  preorderStart?: string | null;
  preorderEnd?: string | null;
  preorderStartTime?: string | null;
  preorderEndTime?: string | null;
  memo?: string | null;
  imageUrl?: string | null;
  link?: string | null;
};

// 2026-09-30 の列（種別・予約・会場など）は sql/2026-09-30-personal-events-fields.sql で足した。
// 列がまだ無い環境でも作れるよう、書くときに列が無いと言われたら基本の列だけで書き直す（writePersonal）
const hm = (v: unknown) => ((v as string | null) ?? undefined)?.slice(0, 5);

function personalToEvent(r: Record<string, unknown>): CalendarEvent {
  const works = r.works as { name: string } | null;
  const ambiguous = !!(r.date_label as string | null);
  return {
    id: r.id as string,
    title: r.title as string,
    type: (r.type as 'event' | 'goods' | null) ?? 'event',
    date: (r.event_date as string | null) ?? null,
    dateLabel: (r.date_label as string | null) ?? undefined,
    endDate: ambiguous ? undefined : ((r.end_date as string | null) ?? undefined),
    time: ambiguous ? undefined : hm(r.event_time),
    endTime: ambiguous ? undefined : hm(r.end_time),
    category: (r.category as string | null) ?? undefined,
    price: (r.price as number | null) ?? undefined,
    prefecture: (r.prefecture as string | null) ?? undefined,
    locationDetail: (r.location_detail as string | null) ?? undefined,
    isOrderMade: !!r.is_order_made,
    preorderStart: (r.preorder_start_date as string | null) ?? undefined,
    preorderEnd: (r.preorder_end_date as string | null) ?? undefined,
    preorderStartTime: hm(r.preorder_start_time),
    preorderEndTime: hm(r.preorder_end_time),
    memo: (r.memo as string | null) ?? undefined,
    imageUrl: unstretchImage(r.image_url as string | null) ?? undefined,
    link: (r.link_url as string | null) ?? undefined,
    workId: r.work_id as string,
    workName: works?.name ?? '',
    authorId: r.user_id as string,
    likes: 0,
    likedByMe: true,
    createdAt: r.created_at as string,
    personal: true,
  };
}

const BASE_PERSONAL_COLS = ['work_id', 'title', 'event_date', 'end_date', 'event_time', 'category', 'memo', 'image_url', 'link_url'];

function personalRow(e: PersonalEventInput): Record<string, unknown> {
  const vague = !!e.dateLabel;
  return {
    work_id: e.workId,
    title: e.title.trim(),
    type: e.type ?? 'event',
    event_date: e.date || null,
    date_label: e.dateLabel || null,
    end_date: !vague && e.date && e.endDate && e.endDate !== e.date ? e.endDate : null,
    event_time: vague ? null : (e.time || null),
    end_time: vague ? null : (e.endTime || null),
    category: e.category || null,
    price: e.price ?? null,
    prefecture: e.prefecture?.trim() || null,
    location_detail: e.locationDetail?.trim() || null,
    is_order_made: !!e.isOrderMade,
    preorder_start_date: e.isOrderMade ? (e.preorderStart || null) : null,
    preorder_end_date: e.isOrderMade ? (e.preorderEnd || null) : null,
    preorder_start_time: e.isOrderMade ? (e.preorderStartTime || null) : null,
    preorder_end_time: e.isOrderMade ? (e.preorderEndTime || null) : null,
    memo: e.memo?.trim() || null,
    image_url: e.imageUrl || null,
    link_url: e.link?.trim() || null,
  };
}

/** 書く。足した列がまだ無い（SQL未適用）と言われたら、基本の列だけで書き直す */
async function writePersonal<T>(row: Record<string, unknown>, run: (r: Record<string, unknown>) => PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>): Promise<T | null> {
  let { data, error } = await run(row);
  if (error && (error.code === 'PGRST204' || /column/i.test(error.message ?? ''))) {
    const base = Object.fromEntries(Object.entries(row).filter(([k]) => BASE_PERSONAL_COLS.includes(k) || k === 'updated_at'));
    ({ data, error } = await run(base));
  }
  if (error) throw error;
  return data;
}

export async function listPersonalEvents(userId: string): Promise<CalendarEvent[]> {
  const { data, error } = await supabase
    .from('personal_events').select('*, works(name)').eq('user_id', userId).order('event_date', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r) => personalToEvent(r as Record<string, unknown>));
}

export async function getPersonalEvent(id: string): Promise<CalendarEvent | null> {
  const { data, error } = await supabase.from('personal_events').select('*, works(name)').eq('id', id).maybeSingle();
  if (error && !noTable(error) && error.code !== '22P02') throw error;
  return data ? personalToEvent(data as Record<string, unknown>) : null;
}

export async function createPersonalEvent(e: PersonalEventInput): Promise<CalendarEvent> {
  await ensureCanSave();
  const data = await writePersonal(personalRow(e), (r) => supabase.from('personal_events').insert(r).select('*, works(name)').single());
  if (!data) throw new Error('personal_events insert returned nothing');
  requestGoogleSync();
  return personalToEvent(data as unknown as Record<string, unknown>);
}

export async function updatePersonalEvent(id: string, e: PersonalEventInput): Promise<void> {
  await ensureCanSave();
  await writePersonal({ ...personalRow(e), updated_at: new Date().toISOString() },
    (r) => supabase.from('personal_events').update(r).eq('id', id).select('id').maybeSingle());
  requestGoogleSync();
}

export async function deletePersonalEvent(id: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('personal_events').delete().eq('id', id);
  if (error) throw error;
  requestGoogleSync();
}

// ─── ＋α の提案（edit_proposals）─────────────────────────────────
// 日付・発売状況・値段・購入リンクの追加は、すぐには反映しない。ボットがリンクを読んで確かめてから反映する。
// 確かめられなかったものは、ほかの人が同じ提案をしたら反映する（Waze 式）。投稿者と運営の修正は今までどおりすぐ反映。

export type EditProposal = {
  id: string; patch: EventPatch & { addedOfferUrl?: string }; evidenceUrls: string[];
  createdBy: string; status: 'pending' | 'applied' | 'rejected'; reason: string | null; createdAt: string;
};

export async function proposeEdit(eventId: string, patch: EditProposal['patch'], evidenceUrls: string[] = []): Promise<EditProposal | null> {
  if (!(await canSave())) return null;
  const { data, error } = await supabase.from('edit_proposals')
    .insert({ event_id: eventId, patch, evidence_urls: evidenceUrls })
    .select('id, patch, evidence_urls, created_by, status, reason, created_at').single();
  if (error) return null;
  return toProposal(data as Record<string, unknown>);
}

export async function listEditProposals(eventId: string): Promise<EditProposal[]> {
  const { data, error } = await supabase.from('edit_proposals')
    .select('id, patch, evidence_urls, created_by, status, reason, created_at')
    .eq('event_id', eventId).order('created_at', { ascending: false }).limit(30);
  if (error) return [];
  return (data ?? []).map((r) => toProposal(r as Record<string, unknown>));
}

function toProposal(r: Record<string, unknown>): EditProposal {
  return {
    id: r.id as string, patch: (r.patch as EditProposal['patch']) ?? {}, evidenceUrls: (r.evidence_urls as string[]) ?? [],
    createdBy: r.created_by as string, status: r.status as EditProposal['status'],
    reason: (r.reason as string | null) ?? null, createdAt: r.created_at as string,
  };
}

// 探す（横断フィード）: 全作品の予定を取得。works名を結合。type はUI側で category から導出して振り分ける。
// ホーム・探すはタブを開くたびにこれを呼ぶ。2分以内に取ったばかりなら、同じ結果（同じ配列）をそのまま返す。
// 投稿・編集・削除のあとは invalidateExploreEvents() で捨て、自分の変更がすぐ出るようにする。
//
// Supabase の転送量（egress）が無料枠を超えたので、取る量と回数を減らした（2026-11-13）。
// 前は「1年前〜1年半後」を全部（約1万件・転送約5MB）、起動のたびに取っていた。
//   - 終わった予定は取らない。「過去」を押したときだけ listPastExploreEvents で取る（同日のミーティングで決定）
//   - 端末に残した一覧が30分以内のものなら、取り直さずにそれを使う
//   - 30分を過ぎたら、前回から変わった予定（events.updated_at）と消えた予定（deleted_events）だけ取って重ねる。
//     日付が変わった時も同じ（期間が進んだ分の足し引きは lib/exploreWindow.ts・2027-01-02。前は毎朝1回、全部取り直していた）。
//     全部取り直すのは7日に1回。列が無い DB（sql/2026-11-13-events-updated-at.sql を流す前）では、今まで通り全部取る
const EXPLORE_FRESH_MS = 2 * 60 * 1000;
const EXPLORE_REUSE_MS = 30 * 60 * 1000;
const EXPLORE_AT_LS = 'fanhive_explore_at';
const exploreLoads = new Map<string, { at: number; load: Promise<CalendarEvent[]> }>();
const pastLoads = new Map<string, Promise<CalendarEvent[]>>();
function invalidateExploreEvents(): void {
  exploreLoads.clear();
  pastLoads.clear();
  try { localStorage.removeItem(EXPLORE_AT_LS); } catch { /* noop */ }
}

export function listExploreEvents(from: string, to: string): Promise<CalendarEvent[]> {
  const key = `${from}_${to}`;
  const hit = exploreLoads.get(key);
  if (hit && Date.now() - hit.at < EXPLORE_FRESH_MS) return hit.load;
  return startExploreLoad(from, to, EXPLORE_REUSE_MS);
}

/** 覚えている一覧・端末に残した一覧で済ませず、いまの一覧を取る（通知から開いた時。控えには、知らせた新着がまだ入っていない）。
 *  いま取ったばかりなら、それを使う */
export async function refreshExploreEvents(from: string, to: string): Promise<CalendarEvent[]> {
  const since = Date.now() - 10 * 1000;
  const loaded = await exploreLoads.get(`${from}_${to}`)?.load.catch(() => null);
  return loaded && (readExploreStamp()?.at ?? 0) >= since ? loaded : startExploreLoad(from, to, 0);
}

/** reuseMs: 端末に残した一覧がこれより新しければ、取り直さずに使う */
function startExploreLoad(from: string, to: string, reuseMs: number): Promise<CalendarEvent[]> {
  const key = `${from}_${to}`;
  const load = (async () => {
    const stamp = readExploreStamp();
    const now = Date.now();
    const advance = !!stamp && canAdvance(stamp, key, now);
    const stored = stamp && (advance || stamp.key === key) ? await loadStoredExplore() : null;
    if (stamp?.key === key && stored && now - stamp.at < reuseMs) return stored;
    if (stamp?.cursor && advance && stored) {
      try {
        const r = await fetchExploreDiff(from, to, stored, stamp, stamp.cursor);
        saveExplore(key, r.events, r.cursor, stamp.fullAt ?? null);
        return r.events;
      } catch { /* 差分が取れなければ全部取り直す */ }
    }
    // 「最後に変わった時刻」も一緒に取る。取っている間に変わった予定は、時刻を2分戻してあるので次の差分で拾う
    const [cursor, events] = await Promise.all([latestEventsCursor(), fetchExploreEvents(from, to)]);
    saveExplore(key, events, cursor, now);
    return events;
  })();
  exploreLoads.set(key, { at: Date.now(), load });
  load.then(indexEvents, () => {});
  // 失敗した回は覚えない（次に開いたときに取り直す）
  load.catch(() => { if (exploreLoads.get(key)?.load === load) exploreLoads.delete(key); });
  return load;
}

function readExploreStamp(): ExploreStamp | null {
  try {
    const s = JSON.parse(localStorage.getItem(EXPLORE_AT_LS) ?? 'null') as Partial<ExploreStamp> | null;
    return s?.key && s.at ? { key: s.key, at: s.at, cursor: s.cursor ?? null, fullAt: s.fullAt ?? null, edits: s.edits ?? null } : null;
  } catch { return null; }
}
const editTimes = (): string[] => [...editsByEvent.values()].flat().map((x) => x.createdAt);
async function loadStoredExplore(): Promise<CalendarEvent[] | null> {
  const v = await loadCachedLarge<CalendarEvent[]>(EXPLORE_EVENTS_KEY);
  return Array.isArray(v) && v.length ? v : null;
}
/** 一覧を端末に残す（画面側も同じものを setCachedLarge するが、同じ配列なら書き直さない） */
function saveExplore(key: string, events: CalendarEvent[], cursor: string | null, fullAt: number | null): void {
  setCachedLarge(EXPLORE_EVENTS_KEY, events);
  try { localStorage.setItem(EXPLORE_AT_LS, JSON.stringify({ key, at: Date.now(), cursor, fullAt, edits: markEdits(editTimes()) } satisfies ExploreStamp)); } catch { /* noop */ }
}

/** いま DB で最後に変わった予定の時刻。列が無い DB では null（差分を使わない）。
 *  updated_at は書き込みの始まりの時刻なので、直前に書き込みがあったときは、長い書き込みがあとから確定しても漏らさないよう2分戻す。
 *  しばらく書き込みが無いときは戻さない（戻すと、まとめて同じ時刻の行を毎回取り直してしまう） */
async function latestEventsCursor(): Promise<string | null> {
  try {
    const { data, error } = await supabase.from('events').select('updated_at').order('updated_at', { ascending: false }).limit(1);
    const at = data?.[0]?.updated_at as string | undefined;
    if (error || !at) return null;
    const t = new Date(at).getTime();
    return Date.now() - t < 5 * 60 * 1000 ? new Date(t - 2 * 60 * 1000).toISOString() : new Date(t).toISOString();
  } catch { return null; }
}

/** 共同編集で日付・発売状況を直した予定（元の行の日付では漏れることがある） */
const hasDatePatch = (id: string) => (editsByEvent.get(id) ?? [])
  .some((x) => 'date' in x.patch || 'endDate' in x.patch || 'saleStatus' in x.patch || 'preorderEnd' in x.patch);

/** fetchExploreEvents が取る行かどうか（差分で来た行を、一覧に入れるか外すか決める）。
 *  条件は fetchExploreEvents と、日付が変わった時に残すかを決める exploreWindow.ts の keepListed と揃えること（3か所） */
function isExploreRow(r: Record<string, unknown>, from: string, to: string, start: string): boolean {
  if (r.pool !== 0) return false;
  if (hasDatePatch(r.id as string)) return true;
  const d = r.event_date as string | null;
  const ed = r.end_date as string | null;
  if (!d) return false;
  if (d <= to && (ed ? ed >= start : d >= start)) return true;
  if (d >= start || start <= from) return false;
  if (d >= from && Array.isArray(r.offers) && r.offers.some((o) => (o as Offer | null)?.inStock === true)) return true;
  if (typeof r.retailer === 'string' && r.retailer.startsWith('ブラックスター')) return true;
  if (typeof r.preorder_end_date === 'string' && r.preorder_end_date >= start) return true;
  if (r.date_label && d >= shiftMonthsStr(start, -4)) return true;
  if (typeof r.restocked_at === 'string' && r.restocked_at >= new Date(Date.now() - EXPLORE_RECENT_MS).toISOString()) return true;
  return (r.created_at as string) >= new Date(Date.now() - EXPLORE_RECENT_MS).toISOString();
}

/** 前回の一覧に、cursor より後に変わった・消えた予定だけを重ねる。修正（event_edits）が足された予定も取り直す。
 *  期間が前に進んでいれば、後ろに伸びた分を足し、終わった予定を外す */
async function fetchExploreDiff(from: string, to: string, stored: CalendarEvent[], stamp: ExploreStamp, cursor: string): Promise<{ events: CalendarEvent[]; cursor: string | null }> {
  const editsReady = ensureEventEdits();
  editsReady.catch(() => {});   // 失敗は下の await で受ける（先にほかが失敗した時に、受け手の無い失敗にしない）
  const today = todayStr();
  const start = from > today ? from : today;
  const now = Date.now();
  const moved = stamp.key !== `${from}_${to}`;
  const prevTo = stamp.key.split('_')[1];
  const [next, changed, deleted, edits, tail] = await Promise.all([
    latestEventsCursor(),
    // pool を外した予定も「外す」ために拾う（pool では絞らない）
    fetchAllPages((q) => q.gt('updated_at', cursor), undefined, false),
    supabase.from('deleted_events').select('id').gt('deleted_at', cursor),
    supabase.from('event_edits').select('id, event_id').gt('created_at', cursor),
    to > prevTo ? fetchAllPages((q) => q.gt('event_date', prevTo).lte('event_date', to)) : [],
  ]);
  if (!next || deleted.error || edits.error) throw new Error('差分を取れませんでした');
  // 1000件ちょうどは、切れている見込み
  if ((deleted.data?.length ?? 0) >= 1000 || (edits.data?.length ?? 0) >= 1000) throw new Error('差分が多すぎます');
  await editsReady;
  // この起動で読んだ後に足された直しがあれば、重ねる前に読み直す（起点は進むので、ここで重ねないと次に全部取るまで古いまま）
  const known = new Set([...editsByEvent.values()].flat().map((x) => x.id));
  if ((edits.data ?? []).some((r) => !known.has(r.id as string))) { editsLoad = null; await ensureEventEdits(); }
  if (editsRemoved(stamp.edits, editTimes())) throw new Error('取り消された直しがあります');
  const have = new Set(changed.map((r) => r.id as string));
  const again = [...(edits.data ?? []).map((r) => r.event_id as string), ...stored.filter((e) => restockEnded(e, now)).map((e) => e.id)];
  const againIds = [...new Set(again)].filter((id) => !have.has(id));
  for (let i = 0; i < againIds.length; i += 200) changed.push(...rowsOf(await eventsQuery().in('id', againIds.slice(i, i + 200))));
  const gone = new Set((deleted.data ?? []).map((r) => r.id as string));
  for (const r of [...changed, ...tail]) gone.add(r.id as string);
  const w = { from, to, today, now, labelFrom: shiftMonthsStr(start, -4) };
  const kept = stored.filter((e) => !gone.has(e.id) && (!moved || keepListed(e, w, hasDatePatch(e.id))));
  const names = new Map(stored.flatMap((e) => (e.authorId && e.authorName ? [[e.authorId, e.authorName] as const] : [])));
  const fresh = await rowsToExploreEvents([[...changed, ...tail].filter((r) => isExploreRow(r, from, to, start))], names);
  if (!fresh.length && kept.length === stored.length) return { events: stored, cursor: next };
  return { events: sortByDate([...kept, ...fresh]), cursor: next };
}

// 前回のページ数。1回目で総数を数えてから残りを取ると往復が2回になるので、前回と同じ数だけ最初から並べて取る
const EXPLORE_PAGES_LS = 'fanhive_explore_pages';

type EventsQuery = ReturnType<typeof eventsQuery>;
const eventsQuery = (count = false, poolOnly = true) => {
  const q = supabase.from('events').select('*, works(name)', count ? { count: 'exact' } : undefined);
  return poolOnly ? q.eq('pool', 0) : q;
};

// ⚠️ Supabase は1回に1000件までしか返さず、超えた分は黙って切る。
// 古い順に取っていると、切れたとき「これからの予定」がまるごと消える（2026-09 に実際に起きた）。
// 1回目で総数を数え、残りは1000件ずつ並列で取る。id でも並べて、区切りの前後で重複・欠落させない。
async function fetchAllPages(filter: (q: EventsQuery) => EventsQuery, pagesLs?: string, poolOnly = true): Promise<Record<string, unknown>[]> {
  const PAGE = 1000;
  const page = (i: number, count = false) => filter(eventsQuery(count, poolOnly))
    .order('event_date', { ascending: true })
    .order('id', { ascending: true })
    .range(i * PAGE, i * PAGE + PAGE - 1);
  let guess = 1;
  if (pagesLs) try { guess = Math.min(10, Math.max(1, Number(localStorage.getItem(pagesLs)) || 1)); } catch { /* noop */ }
  const firstBatch = await Promise.all(Array.from({ length: guess }, (_, i) => page(i, i === 0)));
  const first = firstBatch[0];
  if (first.error) throw first.error;
  const pages = Math.max(1, Math.ceil((first.count ?? 0) / PAGE));
  const more = await Promise.all(Array.from({ length: Math.max(0, pages - guess) }, (_, k) => page(guess + k)));
  // 総数より先のページ（予定が減ったとき）は空かエラーで返るので、数えた範囲だけを見る
  const rest = [...firstBatch.slice(1), ...more].slice(0, pages - 1);
  for (const r of rest) if (r.error) throw r.error;
  if (pagesLs) try { localStorage.setItem(pagesLs, String(pages)); } catch { /* noop */ }
  return [first.data ?? [], ...rest.map((r) => r.data ?? [])].flat() as Record<string, unknown>[];
}

function shiftMonthsStr(base: string, n: number): string {
  const d = new Date(base + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return todayStr(d);
}

/** 直した後の日付の順（同じ日は id 順）。全部取った時も差分を重ねた時も同じ並びにする */
const sortByDate = (events: CalendarEvent[]): CalendarEvent[] =>
  events.sort((a, b) => cmp(a.date ?? '9999', b.date ?? '9999') || cmp(a.id, b.id));

/** 取った行を id で1つにし、修正・投稿者名を重ねた予定にして、日付順に並べる */
async function rowsToExploreEvents(groups: Record<string, unknown>[][], names?: Map<string, string>): Promise<CalendarEvent[]> {
  // 取っている間にボットが予定を足すと区切りがずれて同じ行が2回来るので、id で1つにする
  const seen = new Set<string>();
  const rows = groups.flat().filter((e) => !seen.has(e.id as string) && !!seen.add(e.id as string));
  const events = sortByDate(rows.map((e) => {
    const works = e.works as { name: string } | null;
    return { ...rowToEvent(e), workName: works?.name ?? '' };
  }));
  return resolveAuthorNames(events, names);
}

/** 一部だけ読めた一覧は「全部そろった」ことにしない（端末に残り、差分では二度と戻らない） */
const rowsOf = (r: { data: unknown; error: unknown }): Record<string, unknown>[] => { if (r.error) throw r.error; return (r.data ?? []) as Record<string, unknown>[]; };

async function fetchExploreEvents(from: string, to: string): Promise<CalendarEvent[]> {
  // 共同編集の修正を重ねた実効値で返す。重ねるのは受け取ったあとなので、予定の取得と同時に走らせる
  const editsReady = ensureEventEdits();
  editsReady.catch(() => {});   // 失敗は下の await で受ける（先にほかが失敗した時に、受け手の無い失敗にしない）
  const today = todayStr();
  const start = from > today ? from : today;
  // これからの予定（終わりが今日以降）
  const upcoming = fetchAllPages((q) => q
    .lte('event_date', to)
    .or(`end_date.gte.${start},and(end_date.is.null,event_date.gte.${start})`), EXPLORE_PAGES_LS);
  // 日付は過ぎたが終わっていないもの。探すは状態（deriveStatus）で「過去」を分けるので、ここで漏らすと消えてしまう
  const none = Promise.resolve([] as Record<string, unknown>[]);
  const pastAlive = start > from ? [
    // 在庫ありの店があるもの（発売中）。在庫表記が古いものは画面側で発売済みに回る
    fetchAllPages((q) => q.gte('event_date', from).lt('event_date', start).filter('offers', 'cs', JSON.stringify([{ inStock: true }]))),
    // 公式ストアの在庫品は発売日が古くても今買える（期間より前のものも）
    eventsQuery().like('retailer', 'ブラックスター%').lt('event_date', start).limit(1000).then(rowsOf),
    // 予約・受注の受付がまだ続いているもの
    fetchAllPages((q) => q.lt('event_date', start).gte('preorder_end_date', start)),
    // 「上旬」「春頃」など幅のある日付。行の日付（時期の始まり）が過ぎても、時期の終わりまでは発売中・開催中
    fetchAllPages((q) => q.gte('event_date', shiftMonthsStr(start, -4)).lt('event_date', start).not('date_label', 'is', null)),
    // 最近足された予定。発売日が過ぎていても「新着」には出る
    eventsQuery().lt('event_date', start).gte('created_at', new Date(Date.now() - EXPLORE_RECENT_MS).toISOString())
      .limit(1000).then(rowsOf),
    // 最近再入荷した予定。発売日が何か月前でも「新着」に戻る（列が無い DB では空にする）
    eventsQuery().lt('event_date', start).gte('restocked_at', new Date(Date.now() - EXPLORE_RECENT_MS).toISOString())
      .limit(1000).then((r) => (r.error?.code === '42703' ? [] : rowsOf(r))),
  ] : [none];
  const groups = await Promise.all([upcoming, ...pastAlive]);
  // 共同編集で日付・発売状況を直した予定は、元の行の日付では漏れることがあるので id で取り足す
  await editsReady;
  const have = new Set(groups.flat().map((r) => r.id as string));
  const edited = [...editsByEvent.keys()].filter((id) => !have.has(id) && hasDatePatch(id));
  for (let i = 0; i < edited.length; i += 200) {
    groups.push(rowsOf(await eventsQuery().in('id', edited.slice(i, i + 200))));
  }
  return rowsToExploreEvents(groups);
}

/** 探すで「過去」を押したときだけ取る、終わった予定（from 〜 昨日）。同じ起動の間は覚えておく */
export function listPastExploreEvents(from: string): Promise<CalendarEvent[]> {
  const today = todayStr();
  const key = `${from}_${today}`;
  const hit = pastLoads.get(key);
  if (hit) return hit;
  const load = (async () => {
    const editsReady = ensureEventEdits();
    editsReady.catch(() => {});   // 失敗は下の await で受ける（先にほかが失敗した時に、受け手の無い失敗にしない）
    const rows = await fetchAllPages((q) => q
      .gte('event_date', from)
      .lt('event_date', today)
      .or(`end_date.is.null,end_date.lt.${today}`));
    await editsReady;
    return rowsToExploreEvents([rows]);
  })();
  pastLoads.set(key, load);
  load.catch(() => { if (pastLoads.get(key) === load) pastLoads.delete(key); });
  return load;
}

// ─── イベント編集 ─────────────────────────────────────────────────

export async function updateEvent(
  eventId: string,
  data: Partial<Pick<CalendarEvent, 'title' | 'date' | 'dateLabel' | 'time' | 'endDate' | 'endTime' | 'category' | 'link' | 'memo' | 'prefecture' | 'locationDetail' | 'locationMapLink' | 'isOrderMade' | 'preorderStart' | 'preorderEnd' | 'preorderStartTime' | 'preorderEndTime' | 'imageUrl'>>,
): Promise<void> {
  await ensureCanSave();
  const row: Record<string, unknown> = {};
  if (data.title !== undefined) row.title = data.title;
  if (data.date !== undefined) row.event_date = data.date || null;
  if ('dateLabel' in data) row.date_label = data.dateLabel ?? null;
  if ('time' in data) row.event_time = data.time || null;
  if ('endDate' in data) row.end_date = data.endDate || null;
  if ('endTime' in data) row.end_time = data.endTime || null;
  // 不変条件: 曖昧日付（dateLabel あり）に期間・時刻は持たせない
  if (data.dateLabel) { row.event_time = null; row.end_date = null; row.end_time = null; }
  if ('category' in data) row.category = data.category || null;
  if ('link' in data) row.link_url = data.link || null;
  if ('memo' in data) row.memo = data.memo || null;
  if ('imageUrl' in data) row.image_url = data.imageUrl || null;
  if ('prefecture' in data) row.prefecture = normalizePrefecture(data.prefecture) ?? null;
  if ('locationDetail' in data) row.location_detail = data.locationDetail || null;
  if ('locationMapLink' in data) row.location_map_link = data.locationMapLink || null;
  if ('isOrderMade' in data) row.is_order_made = data.isOrderMade ?? false;
  if ('preorderStart' in data) row.preorder_start_date = data.preorderStart || null;
  if ('preorderEnd' in data) row.preorder_end_date = data.preorderEnd || null;
  if ('preorderStartTime' in data) row.preorder_start_time = data.preorderStartTime || null;
  if ('preorderEndTime' in data) row.preorder_end_time = data.preorderEndTime || null;
  const { error } = await supabase.from('events').update(row).eq('id', eventId);
  if (error) throw error;
  invalidateExploreEvents();
}

export async function updatePreorderInfo(
  eventId: string,
  data: { isOrderMade: boolean; preorderStart: string; preorderEnd: string; preorderStartTime: string; preorderEndTime: string; time: string; endTime: string; endDate: string; link: string; date: string | null; dateLabel: string | null },
): Promise<void> {
  // 参加作品なら他人の予定も更新するため SECURITY DEFINER 関数（参加者チェック付き）経由
  const { error } = await supabase.rpc('update_preorder_info', {
    p_event_id: eventId,
    p_is_order_made: data.isOrderMade,
    p_preorder_start: data.preorderStart || null,
    p_preorder_end: data.preorderEnd || null,
    p_preorder_start_time: data.preorderStartTime || null,
    p_preorder_end_time: data.preorderEndTime || null,
    p_event_time: data.time || null,
    p_end_time: data.endTime || null,
    p_end_date: data.endDate || null,
    p_link: data.link || '',
    p_date: data.date,
    p_date_label: data.dateLabel,
  });
  if (error) throw error;
  invalidateExploreEvents();
}

// ─── イベント削除 ─────────────────────────────────────────────────

/** 運営の印（staff）。'admin'＝誰の予定でも直せる／消せる、'bot'＝巡回ボットの投稿アカウント。無ければ null */
export async function getMyStaffRole(userId: string): Promise<'admin' | 'bot' | null> {
  const { data } = await supabase.from('staff').select('role').eq('user_id', userId).maybeSingle();
  return (data?.role as 'admin' | 'bot' | undefined) ?? null;
}

export async function deleteEvent(eventId: string): Promise<void> {
  await ensureCanSave();
  // 本人のみ削除可（投稿者チェックは関数側）。likes も関数内で削除
  const { error } = await supabase.rpc('delete_event', { p_event_id: eventId });
  if (error) throw error;
  invalidateExploreEvents();
}

// ─── 通報 ──────────────────────────────────────────────────────────

export async function reportEvent(eventId: string, reporterId: string, reason: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('reports').insert({
    event_id: eventId,
    reporter_id: reporterId,
    reason,
  });
  if (error) throw error;
}

// 自分が通報したイベントID一覧（通報者の画面から非表示にするため）
export async function getReportedEventIds(reporterId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('reports')
    .select('event_id')
    .eq('reporter_id', reporterId);
  if (error) throw error;
  return (data ?? []).map(r => r.event_id as string);
}

// ─── ブロック ──────────────────────────────────────────────────────
// 自分の画面から相手の投稿を消すだけの片方向の設定。相手には何も伝わらない。

export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase
    .from('blocks')
    .upsert({ blocker_id: blockerId, blocked_id: blockedId }, { onConflict: 'blocker_id,blocked_id' });
  if (error) throw error;
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase
    .from('blocks')
    .delete()
    .eq('blocker_id', blockerId)
    .eq('blocked_id', blockedId);
  if (error) throw error;
}

export async function getBlockedUserIds(blockerId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', blockerId);
  if (error) throw error;
  return (data ?? []).map(r => r.blocked_id as string);
}

// ブロック中の一覧（マイページの解除用）。表示名は user_settings から引く
export async function listBlockedUsers(blockerId: string): Promise<{ userId: string; displayName: string | null }[]> {
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id, created_at')
    .eq('blocker_id', blockerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const ids = (data ?? []).map(r => r.blocked_id as string);
  if (ids.length === 0) return [];
  const { data: settings } = await supabase
    .from('user_settings')
    .select('user_id, display_name')
    .in('user_id', ids);
  const nameById = new Map((settings ?? []).map(s => [s.user_id as string, s.display_name as string | null]));
  return ids.map(id => ({ userId: id, displayName: nameById.get(id) ?? null }));
}

// ─── リアクション ─────────────────────────────────────────────────

export async function setReaction(eventId: string, userId: string, type: string | null): Promise<void> {
  const { error } = type === null
    ? await supabase.from('reactions').delete().eq('event_id', eventId).eq('user_id', userId)
    : await supabase.from('reactions').upsert(
      { event_id: eventId, user_id: userId, reaction_type: type },
      { onConflict: 'event_id,user_id' },
    );
  if (error) throw error;
}

export async function getReactionData(
  eventId: string,
  userId?: string,
): Promise<{ counts: Record<string, number>; myReaction: string | null }> {
  const { data } = await supabase.from('reactions').select('reaction_type, user_id').eq('event_id', eventId);
  const counts: Record<string, number> = {};
  let myReaction: string | null = null;
  for (const row of data ?? []) {
    const t = row.reaction_type as string;
    counts[t] = (counts[t] ?? 0) + 1;
    if (userId && row.user_id === userId) myReaction = t;
  }
  return { counts, myReaction };
}

export async function getMyReactionsBatch(eventIds: string[], userId: string): Promise<Record<string, string>> {
  if (eventIds.length === 0) return {};
  const { data } = await supabase
    .from('reactions')
    .select('event_id, reaction_type')
    .in('event_id', eventIds)
    .eq('user_id', userId);
  return Object.fromEntries((data ?? []).map(r => [r.event_id as string, r.reaction_type as string]));
}

// ─── 参加履歴 ──────────────────────────────────────────────────────

// works.participant_count は participations へのトリガー（recompute_participant_count）が
// サーバー側で自動維持する。クライアントから count して書き戻すと participations の RLS で
// 自分の行しか見えず常に 1 に上書きされてしまうため、ここでは集計しない。
export async function upsertParticipation(workId: string, userId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase
    .from('participations')
    .upsert(
      { work_id: workId, user_id: userId, last_visited_at: new Date().toISOString() },
      { onConflict: 'work_id,user_id' },
    );
  if (error) throw error;
  noteFollow(userId, workId, true);
}

export async function leaveCalendar(workId: string, userId: string): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase
    .from('participations')
    .delete()
    .eq('work_id', workId)
    .eq('user_id', userId);
  if (error) throw error;
  noteFollow(userId, workId, false);
}

// ─── 発見タブ: 参加中の全作品の今日以降のイベント ────────────────
export async function listUpcomingParticipatedEvents(
  userId: string,
  // 全参加作品の合算に掛かるため小さくしない（60だった頃、日付昇順の枠を
  // 作品間で奪い合い、後ろの日付の予定が表示されないバグがあった）
  limit = 500,
): Promise<CalendarEvent[]> {
  const { data: parts } = await supabase
    .from('participations')
    .select('work_id')
    .eq('user_id', userId);
  const workIds = (parts ?? []).map(p => p.work_id as string);
  if (workIds.length === 0) return [];

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0, 7) + '-01';

  // 通常イベント + 予約イベントを並列取得
  // 予約イベントは .eq('is_order_made', true) を単独メソッドで使うことで確実に取得する
  // （.or() 内の is_order_made.eq.true は Supabase クライアントの複合条件で動作しないケースがある）
  const [mainResult, preorderResult] = await Promise.all([
    supabase
      .from('events')
      .select('*, works(name)')
      .in('work_id', workIds)
      .eq('pool', 0)
      .or(`end_date.gte.${today},and(end_date.is.null,event_date.gte.${monthStart})`)
      .order('event_date', { ascending: true, nullsFirst: false })
      .limit(limit),
    supabase
      .from('events')
      .select('*, works(name)')
      .in('work_id', workIds)
      .eq('pool', 0)
      .eq('is_order_made', true),
  ]);
  if (mainResult.error) throw mainResult.error;

  // 予約イベントを listPreorderEvents と同じクライアント側フィルターで絞り込む
  const preorderRows = (preorderResult.data ?? []).filter(e => {
    const pe = e.preorder_end_date as string | null;
    const ed = e.event_date as string | null;
    if (pe && pe < today) return false;
    if (!pe && ed && ed < today) return false;
    return true;
  });

  // 重複排除してマージ（通常クエリに既に含まれる予約イベントを除く）
  const mainIds = new Set((mainResult.data ?? []).map(e => e.id as string));
  const combined = [...(mainResult.data ?? []), ...preorderRows.filter(e => !mainIds.has(e.id as string))];

  const events = combined.map(e => {
    const ev = rowToEvent(e as Record<string, unknown>);
    const works = (e as Record<string, unknown>).works as { name: string } | null;
    return { ...ev, workId: (e as Record<string, unknown>).work_id as string, workName: works?.name ?? undefined };
  });

  // dateLabel='中'（月のみ）は当月が終わるまで upcoming 扱い
  const isMonthOnlyActive = (e: CalendarEvent) =>
    e.dateLabel === '中' && !!e.date && e.date.slice(0, 7) >= today.slice(0, 7);

  const ongoing = events
    .filter(e => e.date && e.date < today && !isMonthOnlyActive(e))
    .sort((a, b) => (a.endDate ?? '').localeCompare(b.endDate ?? ''));
  const upcoming = events
    .filter(e => !e.date || e.date >= today || isMonthOnlyActive(e))
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));

  return resolveAuthorNames([...ongoing, ...upcoming]);
}

export async function listRecentWorks(userId: string): Promise<Work[]> {
  const { data, error } = await supabase
    .from('participations')
    .select('work_id, last_visited_at, works(id, name, participant_count)')
    .eq('user_id', userId)
    .order('last_visited_at', { ascending: false })
    .limit(10);

  if (error) return [];

  // 自分で並べ替えていればその順。していなければ最後に見た順のまま
  return sortByWorkOrder((data ?? [])
    .filter(p => p.works)
    .map(p => {
      const w = p.works as unknown as { id: string; name: string; participant_count: number };
      return { id: w.id, name: w.name, participantCount: w.participant_count };
    }));
}

export async function listAllParticipatedWorks(userId: string): Promise<Work[]> {
  const { data, error } = await supabase
    .from('participations')
    .select('work_id, last_visited_at, works(id, name, participant_count)')
    .eq('user_id', userId)
    .order('last_visited_at', { ascending: false });

  if (error) throw error;

  // 自分で並べ替えていればその順。していなければ最後に見た順のまま
  const works = sortByWorkOrder((data ?? [])
    .filter(p => p.works)
    .map(p => {
      const w = p.works as unknown as { id: string; name: string; participant_count: number };
      return { id: w.id, name: w.name, participantCount: w.participant_count };
    }));
  keepFollows(userId, works);
  return works;
}

/** 作品をフォローした日（ホームの「◯日フォロー中」）。participations.created_at を使う。
 *  取れなければ空で返す（表示が出ないだけ。フォローの一覧 listAllParticipatedWorks とは分けてあるので巻き込まない） */
export async function listFollowDates(userId: string): Promise<Map<string, string>> {
  const { data, error } = await supabase.from('participations').select('work_id, created_at').eq('user_id', userId);
  if (error) return new Map();
  return new Map((data ?? []).filter((r) => r.created_at).map((r) => [r.work_id as string, r.created_at as string]));
}

export async function countUserPostedEvents(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('events')
    .select('id', { count: 'exact', head: true })
    .eq('author_id', userId);
  if (error) throw error;
  return count ?? 0;
}

/** もらったいいねの数。**自分でつけたものは数えない**
 *  （投稿時に「カレンダーに登録」で自分のいいねが付くため。ランキングの集計も自演は数えていない）。 */
export async function getTotalReceivedLikes(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('likes')
    .select('event_id, events!inner(author_id)', { count: 'exact', head: true })
    .eq('events.author_id', userId)
    .neq('user_id', userId);
  if (error) throw error;
  return count ?? 0;
}

export async function countUserLikesGiven(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('likes')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (error) throw error;
  return count ?? 0;
}

export async function countUserReactionsGiven(userId: string): Promise<number> {
  // 1人が複数押せるようになったので event_stamps で数える（古いアプリの分もトリガーで写っている）
  const { count } = await supabase
    .from('event_stamps')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId);
  return count ?? 0;
}

export async function countUserEventsByCategory(userId: string, category: string): Promise<number> {
  // category は単一文字列 or JSON配列文字列で保存されるため、取得してJS側で判定する
  const { data, error } = await supabase
    .from('events')
    .select('category')
    .eq('author_id', userId);
  if (error) throw error;
  return (data ?? []).filter(r => parseCategories(r.category as string | null).includes(category)).length;
}

// ─── 値下げ・再入荷（プレミアム）───────────────────────────────
// 検知しているのは毎日Cron（api/refresh-offers）で、price_changes に書けるのは service_role だけ。
// 「誰に出すか」はテーブルに持たず、自分のいいねと突き合わせてここで決める。
// プッシュ(FCM)はまだ無いので、アプリを開いたときに気づける形（案A）。

export type PriceChangeKind = 'price_drop' | 'restock';
export type PriceChange = {
  id: string;
  kind: PriceChangeKind;
  oldPrice: number | null;
  newPrice: number | null;
  createdAt: string;
  event: CalendarEvent;
};

/** 自分がいいねしたグッズの値下げ・再入荷。新しい順。
 *  同じグッズの同じ種類は**最新の1件だけ**返す（毎日値が動く商品で埋め尽くされないように）。 */
export async function listMyPriceChanges(userId: string, days = 30): Promise<PriceChange[]> {
  // ミュートは端末（＝user_app_state 経由でアカウント）に持つ。オプトアウト方式なので、
  // いいね済みは自動で対象。止めたいものだけがここで落ちる。
  const mutedEvents = loadMutedEventIds();
  const mutedWorks = loadMutedWorkIds();
  const likedIds = [...(await listLikedEventIds(userId))].filter((id) => !mutedEvents.has(id));
  if (!likedIds.length) return [];
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await supabase
    .from('price_changes')
    .select('id, event_id, kind, old_price, new_price, created_at')
    .in('event_id', likedIds)
    .gte('created_at', since)
    .order('created_at', { ascending: false });
  if (error) throw error;
  if (!data?.length) return [];

  const latest = new Map<string, Record<string, unknown>>();
  for (const r of data) {
    const key = `${r.event_id as string}:${r.kind as string}`;
    if (!latest.has(key)) latest.set(key, r as Record<string, unknown>); // 並びが新しい順なので先勝ち
  }
  const rows = [...latest.values()];
  const { data: evs, error: evError } = await supabase
    .from('events').select('*, works(name)').in('id', [...new Set(rows.map((r) => r.event_id as string))]);
  if (evError) throw evError;
  const events = new Map<string, CalendarEvent>();
  for (const e of evs ?? []) {
    const r = e as Record<string, unknown>;
    const works = r.works as { name: string } | null;
    events.set(r.id as string, { ...rowToEvent(r), workName: works?.name ?? '' });
  }
  return rows
    .map((r) => {
      const event = events.get(r.event_id as string);
      if (!event) return null; // 消された投稿
      if (event.workId && mutedWorks.has(event.workId)) return null; // 作品ごとミュート
      return {
        id: r.id as string,
        kind: r.kind as PriceChangeKind,
        oldPrice: (r.old_price as number | null) ?? null,
        newPrice: (r.new_price as number | null) ?? null,
        createdAt: r.created_at as string,
        event,
      } satisfies PriceChange;
    })
    .filter((x): x is PriceChange => x !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ─── カレンダー自動同期（プレミアム）の購読URL ───────────────────
// Google/Appleに「URLで購読」してもらう方式。配信は api/ics（service_role）。
// トークンはここで作って自分の行に入れる（RLS ics_tokens_insert_own が user_id を強制する）。

function newIcsToken(): string {
  const hex = () => crypto.randomUUID().replace(/-/g, '');
  return `${hex()}${hex().slice(0, 8)}`; // 40文字
}

export async function getOrCreateIcsToken(userId: string): Promise<string | null> {
  const { data } = await supabase.from('ics_tokens').select('token').eq('user_id', userId).maybeSingle();
  if (data?.token) return data.token as string;
  const token = newIcsToken();
  const { error } = await supabase.from('ics_tokens').insert({ user_id: userId, token });
  if (error) {
    // 競合（別端末が同時に作った）なら、その値を読み直す
    const { data: again } = await supabase.from('ics_tokens').select('token').eq('user_id', userId).maybeSingle();
    return (again?.token as string | null) ?? null;
  }
  return token;
}

/** URLが漏れたときに作り直す。前のURLはその瞬間に無効になる。 */
export async function regenerateIcsToken(userId: string): Promise<string | null> {
  if (!(await canSave())) return null;
  const token = newIcsToken();
  const { error } = await supabase.from('ics_tokens').update({ token }).eq('user_id', userId);
  if (error) return null;
  return token;
}

/** 購読カレンダーが最後に取りに来た日時（相手ごと）。{ google: ISO, apple: ISO, ... }
 *  api/ics が書く。列が無い環境（SQL を流す前）では null を返す（表示を出さない）。 */
export async function getIcsFetched(userId: string): Promise<Record<string, string> | null> {
  const { data, error } = await supabase.from('ics_tokens').select('fetched').eq('user_id', userId).maybeSingle();
  if (error) return null;
  return (data?.fetched as Record<string, string> | null) ?? {};
}

export function icsSubscribeUrl(token: string): string {
  return `https://fanhive.jp/api/ics?t=${token}`;
}

/** iPhone・Macは webcal: を開くと購読ダイアログが出る（URLのコピペが要らない）。
 *  Androidには webcal を受けるアプリが無いので、あちらはURLコピー＋ブラウザのGoogleカレンダーで登録する。 */
export function icsWebcalUrl(token: string): string {
  return `webcal://fanhive.jp/api/ics?t=${token}`;
}

// ─── お知らせ履歴 ─────────────────────────────────────────────
// 送った側（Cron）が notifications に書く。クライアントは読むだけ（RLSで自分宛てのみ）。
// 端末の通知欄は消えるので、見返す場所をアプリの中に持つ。

// support … 運営から個別に送るお知らせ（問い合わせへの返事など）。path が https:// なら外のページを開く
// auto_add … おまかせ登録で入れた予定（api/_autoadd.ts・2026-12-16）
export type NoticeKind = 'price_drop' | 'restock' | 'preorder_start' | 'preorder_end' | 'new_events' | 'support' | 'auto_add';
export type Notice = {
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  path: string;
  createdAt: string;
};

/** 自分宛てのお知らせ。新しい順。既定は過去60日（それより前は通知としての意味がもう無い）。 */
export async function listNotices(userId: string, days = 60): Promise<Notice[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await supabase
    .from('notifications')
    .select('id, kind, title, body, path, created_at')
    .eq('user_id', userId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id as string,
    kind: r.kind as NoticeKind,
    title: r.title as string,
    body: (r.body as string) ?? '',
    path: (r.path as string) || '/',
    createdAt: r.created_at as string,
  }));
}

/** 運営からのお知らせ（support）だけ。起動時にカードで出すために使う（全件を読むより軽い）。 */
export async function listSupportNotices(userId: string): Promise<Notice[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('id, kind, title, body, path, created_at')
    .eq('user_id', userId)
    .eq('kind', 'support')
    .order('created_at', { ascending: false })
    .limit(5);
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id as string,
    kind: r.kind as NoticeKind,
    title: r.title as string,
    body: (r.body as string) ?? '',
    path: (r.path as string) || '/',
    createdAt: r.created_at as string,
  }));
}

// ─── バグ・改善の報告（feedbacks）──────────────────────────────
// マイページから。読めるのは運営だけ（RLS）。調べるための情報（端末・ビルド）を一緒に送る

export type FeedbackKind = 'bug' | 'improve' | 'feature' | 'other';

export async function sendFeedback(kinds: FeedbackKind[], body: string, meta: { platform: string; build: string; page?: string }): Promise<void> {
  await ensureCanSave();
  const { error } = await supabase.from('feedbacks').insert({
    kinds, body: body.trim().slice(0, 2000),
    platform: meta.platform, build: meta.build, page: meta.page ?? null,
    user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 300) : null,
  });
  if (error) throw error;
}
