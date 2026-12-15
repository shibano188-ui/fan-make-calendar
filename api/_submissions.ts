import type { SupabaseClient } from '@supabase/supabase-js';
import { readEvidence, judgeClaim, isReadableStore } from './_factcheck.js';
import { markCheckedPublished } from './_checked.js';
import { isXPostUrl, fetchTweetContent, extractWithRetry, forceOrderMade, EXTRACT_PROMPT_TWEET } from './parse-event.js';
import { fetchProductList, excludeRegistered } from './_listsource.js';
import { listEvents } from './_listgroup.js';
import { registerEvents, workKey } from './_crawl.js';
import { botCanFetch } from './_pace.js';
import { enrichNow } from './_enrich.js';

// ボットが最優先でやる2つ（2026-09-29 投稿の方法の作り直し）。10分おきの巡回の最初に呼ぶ（api/metrics.ts）。
//
// ① ＋αの提案（edit_proposals）を確かめて反映する。Google マップの「情報の修正を提案」と Waze の確認にならう:
//   - 別の人が同じ提案をしている（2人以上）→ 反映
//   - リンク（提案と一緒に貼られたURL・予定の購入リンク・ソース）を読み、AI が照らし合わせる
//       裏付けあり → 反映 ／ 食い違い → 却下 ／ 分からない → そのまま待つ（ほかの人の「合っている」を待つ）
//   - 14日たっても決まらなければ取り下げ
//   反映は event_edits（日付・状況・値段）と event_offer_contribs（購入リンク）に、提案した人の名前で書く
//
// ② 情報を送る（info_submissions）を読んで予定にする:
//   - Xのポスト … AI で読み、日付とタイトルが読めたら、同じ予定が無ければ送った人を投稿者にして公開。あればソースに足す
//   - 決まった店の一覧 … 巡回と同じ登録（JANコード等で二重登録を防ぐ）
//   - それ以外のURL・作品が見つからない … 運営の確認待ち（needs_review）
// 送った人には結果を出さない（「しばらくすると反映されます」とだけ伝える。柴野）。
//
// 2026-12-15 柴野: 送った人を待たせない。送った瞬間に読み取り（processSubmissionNow・parse-event から呼ぶ）、
//   読めた予定は「確認中」（pool = -1）で作って、送った人の ♡（保存）に入れる＝その人のカレンダーにすぐ出る。
//   裏でボットがポストと照らし合わせ（checkPending）、合っていればみんなに公開（pool = 0）。同じ予定がもうあればそちらへまとめる。
//   照らし合わせではっきり食い違ったものは、送った人にだけ出したまま運営の確認待ちにする（pool = -2）。
//   予定は1つの行なので、運営が直せば送った人の分もみんなの分も一緒に直る。
//   pool = -1 は一覧（.eq('pool', 0)）にも巡回にも出ない。送った人の保存の一覧だけが読む（src/lib/api.ts の listSavedEvents）

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;
type Patch = Record<string, unknown> & { addedOfferUrl?: string };

const EXPIRE_MS = 14 * 24 * 60 * 60 * 1000;
const same = (a: Patch, b: Patch) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

const STATUS_WORD: Record<string, string> = {
  preorder_soon: '予約開始前', preorder: '予約受付中', preorder_ended: '予約終了',
  sale_soon: '発売前', onsale: '発売中（在庫あり・販売中）', ended: '売り切れ・販売終了（イベントなら終了）',
};

/** 提案を「確かめたいこと」の文にする */
function claimsOf(p: Patch): string[] {
  const out: string[] = [];
  if ('date' in p) out.push(`発売日・開催日が ${p.date ?? 'なし'}`);
  if ('endDate' in p) out.push(`終了日が ${p.endDate ?? 'なし'}`);
  if ('time' in p) out.push(`時刻が ${p.time ?? 'なし'}`);
  if ('preorderStart' in p) out.push(`予約・受付の開始が ${p.preorderStart ?? 'なし'}`);
  if ('preorderEnd' in p) out.push(`予約・受付の締切が ${p.preorderEnd ?? 'なし'}`);
  if ('isOrderMade' in p) out.push(p.isOrderMade ? '予約・受注販売がある' : '予約・受注販売ではない');
  if (typeof p.saleStatus === 'string') out.push(`今の状態が「${STATUS_WORD[p.saleStatus] ?? p.saleStatus}」`);
  // 幅（priceMax）は、種類で値段が分かれる予定（2026-11-07）。古いアプリからは来ない
  if (typeof p.price === 'number') out.push(typeof p.priceMax === 'number' ? `値段が ${p.price}〜${p.priceMax}円（税込・種類によって違う）` : `値段が ${p.price}円（税込）`);
  if (p.addedOfferUrl) out.push(`${p.addedOfferUrl} はこの予定の商品の販売ページ`);
  return out;
}

function retailerOf(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
}

/** 提案を反映する（提案した人の名前で書く） */
async function applyProposal(db: Db, eventId: string, patch: Patch, by: string): Promise<boolean> {
  const { addedOfferUrl, ...rest } = patch;
  if (addedOfferUrl) {
    const { error } = await db.from('event_offer_contribs').insert({
      event_id: eventId, created_by: by,
      offer: { url: addedOfferUrl, retailer: retailerOf(addedOfferUrl), pinned: true },
    });
    if (error) return false;
  }
  if (Object.keys(rest).length) {
    const { error } = await db.from('event_edits').insert({ event_id: eventId, patch: rest, created_by: by });
    if (error) return false;
  }
  return true;
}

export async function processProposals(db: Db, budgetMs: number): Promise<Record<string, number>> {
  const started = Date.now();
  const out = { applied: 0, rejected: 0, waiting: 0, expired: 0 };
  const { data: pending } = await db.from('edit_proposals')
    .select('id, event_id, patch, evidence_urls, created_by, created_at, checked_at')
    .eq('status', 'pending').order('created_at', { ascending: true }).limit(200);
  if (!pending?.length) return out;

  const done = new Set<string>();
  const mark = async (ids: string[], status: 'applied' | 'rejected', reason: string | null) => {
    await db.from('edit_proposals').update({ status, reason, checked_at: new Date().toISOString() }).in('id', ids);
    ids.forEach((id) => done.add(id));
  };

  // 1. 別の人が同じ提案をしていれば反映（Waze 式）。期限切れは取り下げ
  for (const p of pending) {
    if (done.has(p.id)) continue;
    const group = pending.filter((q) => q.event_id === p.event_id && !done.has(q.id) && same(q.patch as Patch, p.patch as Patch));
    const people = new Set(group.map((q) => q.created_by));
    if (people.size >= 2) {
      if (await applyProposal(db, p.event_id, p.patch as Patch, p.created_by)) { await mark(group.map((q) => q.id), 'applied', `${people.size}人が同じ内容`); out.applied++; }
    } else if (Date.now() - Date.parse(p.created_at) > EXPIRE_MS) {
      await mark([p.id], 'rejected', '確かめられませんでした'); out.expired++;
    }
  }

  // 2. まだ確かめていないものを、リンクで確かめる（1件ずつ・時間の許す限り）
  for (const p of pending) {
    if (done.has(p.id) || p.checked_at) continue;
    if (Date.now() - started > budgetMs) break;
    const { data: ev } = await db.from('events').select('id, title, link_url, source_url, offers').eq('id', p.event_id).maybeSingle();
    if (!ev) { await mark([p.id], 'rejected', '予定が見つかりません'); continue; }
    const patch = p.patch as Patch;
    const offerUrls = (Array.isArray(ev.offers) ? ev.offers : []).map((o: { url?: string }) => o.url).filter(Boolean) as string[];
    const urls = [...new Set([...(p.evidence_urls ?? []), patch.addedOfferUrl, ev.source_url, ev.link_url, ...offerUrls].filter(Boolean) as string[])].slice(0, 4);
    const evidence = (await Promise.all(urls.map((u) => readEvidence(u)))).filter((t): t is string => !!t);
    const r = await judgeClaim({ eventTitle: String(ev.title), claims: claimsOf(patch), evidence });
    if (r.verdict === 'supported') {
      const group = pending.filter((q) => q.event_id === p.event_id && !done.has(q.id) && same(q.patch as Patch, patch));
      if (await applyProposal(db, p.event_id, patch, p.created_by)) { await mark(group.map((q) => q.id), 'applied', r.reason || 'リンクで確認'); out.applied++; }
    } else if (r.verdict === 'contradicted') {
      await mark([p.id], 'rejected', r.reason || 'リンクの内容と合いません'); out.rejected++;
    } else {
      // 分からない。ほかの人の「合っている」を待つ（同じものを毎回読み直さないよう、確かめた印だけ付ける）
      await db.from('edit_proposals').update({ checked_at: new Date().toISOString() }).eq('id', p.id);
      out.waiting++;
    }
  }
  return out;
}

// ── 情報を送る ─────────────────────────────────────────────

const normTitle = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s!?・/\\\-ー~〜、。,.:;'"「」『』【】[\]()（）《》<>＜＞#＆&+*★☆♪]/g, '');
const GOODS_WORDS = ['グッズ', 'グルメ', '書籍', 'くじ', 'ガチャ', 'プライズ', '食玩', 'ぬい', 'アクスタ', '缶バッジ', 'キーホルダー', 'フィギュア', 'ステッカー', 'アパレル', '文房具', 'カード', '円盤', 'コスメ', 'ガジェット', '雑貨'];
const EVENT_WORDS = ['イベント', 'アニメ・映画', '誕生日', 'キャンペーン'];

/** 作品を名前・別名で探す（無ければ作らない＝運営の確認待ちにする） */
async function findWork(db: Db, name: string): Promise<string | null> {
  const { data: exact } = await db.from('works').select('id').eq('name', name.trim()).limit(1).maybeSingle();
  if (exact?.id) return exact.id as string;
  const k = workKey(name);
  const { data: al } = await db.from('work_aliases').select('work_id').eq('alias_norm', k).limit(1).maybeSingle();
  if (al?.work_id) return al.work_id as string;
  const { data: works } = await db.from('works').select('id, name').ilike('name', `%${name.trim().slice(0, 2)}%`).limit(200);
  return ((works ?? []).find((w) => workKey(String(w.name)) === k)?.id as string | undefined) ?? null;
}

type Raw = Record<string, unknown>;

/** 2文字ずつの重なり（0〜1）。名前の近さ */
function dice(a: string, b: string): number {
  const grams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
  const ga = grams(a), gb = grams(b);
  let hit = 0;
  for (const [g, n] of ga) hit += Math.min(n, gb.get(g) ?? 0);
  const total = Math.max(0, a.length - 1) + Math.max(0, b.length - 1);
  return total ? (2 * hit) / total : 0;
}
const str = (v: unknown) => (typeof v === 'string' && v && v !== 'null' ? v : null);

function categoriesOf(r: Raw): string[] {
  const list = Array.isArray(r.categories) ? r.categories : r.category ? [r.category] : [];
  return list.map(String).filter(Boolean);
}

/** Xのポスト1件を予定にする。作った予定・足した予定の id を返す */
async function fromXPost(db: Db, url: string, workId: string, userId: string, comment: string | null, pending = false): Promise<{ created: string[]; merged: string[] }> {
  const { text } = await fetchTweetContent(url);
  if (text.startsWith('URL: ')) return { created: [], merged: [] };
  const context = comment ? `${text}\n\n送った人のひとこと: ${comment}` : text;
  const parsed = (await extractWithRetry(EXTRACT_PROMPT_TWEET, context, 800).catch(() => [])) as Raw[];
  forceOrderMade(parsed, context);
  return saveExtracted(db, parsed, { url, workId, userId, pending });
}

/** AI が読んだ予定を登録する。同じ予定（同じ日・名前が同じか含む）があれば作らずにソースとして足す。
 *  Xのポスト（情報を送る）と記事（PR TIMES・コラボカフェ。_articles.ts）で共通。
 *  image: AI が画像を返さなかったときに使う画像。skipPast: もう終わった予定は入れない */
export async function saveExtracted(db: Db, parsed: Raw[], o: { url: string; workId: string; userId: string; image?: string | null; skipPast?: boolean; pending?: boolean }): Promise<{ created: string[]; merged: string[] }> {
  const { url, workId, userId } = o;
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const { data: rows } = await db.from('events').select('id, title, event_date, end_date, prefecture, location_detail').eq('work_id', workId).eq('pool', 0);
  const created: string[] = [];
  const merged: string[] = [];
  for (const r of parsed) {
    const title = str(r.title);
    const date = str(r.date);
    // 日付とタイトルが読めたものだけ（予約の締切だけ分かるものも入れる）
    if (!title || !(date || str(r.preorderEnd))) continue;
    if (o.skipPast && (str(r.endDate) ?? str(r.preorderEnd) ?? date ?? today) < today) continue;
    const key = normTitle(title);
    const endDate = str(r.endDate);
    const pref = str(r.prefecture)?.replace(/[都府県]$/, '') ?? null;
    const loc = str(r.locationDetail);
    const dup = (rows ?? []).find((x) => {
      if ((x.event_date ?? null) !== date) return false;
      const k = normTitle(String(x.title ?? ''));
      if (k === key || (key.length >= 6 && (k.includes(key) || key.includes(k)))) return true;
      // 出どころが違うと名前の書き方が違う（「POP UP STORE JR京都駅西口店」と「POP UP STORE エキマルア・ラ・モード JR京都駅西口店」）。
      // 会期と都道府県が同じで、会場名（両方にあれば）か名前が近ければ同じ催し（2026-12-02）。
      // 名前だけだと「POP UP STORE 溝口」と「POP UP STORE 佐野」も近い（0.87）ので、会場名があれば会場名で比べる
      if (!endDate || !pref || x.end_date !== endDate || x.prefecture !== pref) return false;
      return loc && x.location_detail ? dice(normTitle(loc), normTitle(String(x.location_detail))) >= 0.4 : dice(k, key) >= 0.4;
    });
    if (dup) {
      // 同じ予定がある。新しく作らず、ソースとして足す
      await db.from('event_edits').insert({ event_id: dup.id, patch: { addedSourceUrls: [url] }, created_by: userId });
      merged.push(dup.id as string);
      continue;
    }
    const cats = categoriesOf(r);
    const type = cats.some((c) => EVENT_WORDS.includes(c)) ? 'event' : cats.some((c) => GOODS_WORDS.includes(c)) ? 'goods' : 'event';
    const dateLabel = str(r.dateLabel);
    const isOrder = r.isOrderMade === true;
    const { data, error } = await db.from('events').insert({
      work_id: workId, title, type,
      event_date: date, date_label: dateLabel,
      end_date: dateLabel ? null : str(r.endDate), event_time: dateLabel ? null : str(r.time), end_time: dateLabel ? null : str(r.endTime),
      category: cats.length > 1 ? JSON.stringify(cats) : cats[0] ?? null,
      link_url: str(r.link), image_url: str(r.imageUrl) ?? o.image ?? null, memo: str(r.memo),
      prefecture: str(r.prefecture)?.replace(/[都府県]$/, '') ?? null, location_detail: str(r.locationDetail),
      is_order_made: isOrder,
      preorder_start_date: isOrder ? str(r.preorderStart) : null, preorder_end_date: isOrder ? str(r.preorderEnd) : null,
      // 受付の時刻（「11時から抽選受付」など）。前は読んでも捨てていた（2026-12-02）
      preorder_start_time: isOrder ? str(r.preorderStartTime) : null, preorder_end_time: isOrder ? str(r.preorderEndTime) : null,
      source_url: url, author_id: userId, pool: o.pending ? PENDING_POOL : 0, offers: [],
    }).select('id, title, event_date').single();
    if (!error && data) {
      created.push(data.id as string); rows?.push({ ...data, end_date: endDate, prefecture: pref, location_detail: loc });
      // 同じ予定の中の複数の回（昼の部・夜の部、一次受付・二次受付など。sql/2026-10-31-event-schedules.sql）。前は読んでも捨てていた
      const schedules = (Array.isArray(r.schedules) ? r.schedules : []) as Raw[];
      if (schedules.length) {
        await db.from('event_schedules').insert(schedules.map((x) => ({
          event_id: data.id, kind: x.kind, label: x.label, start_date: x.start, end_date: x.end ?? null,
          start_time: str(x.time), end_time: str(x.endTime), created_by: userId,
        })));
      }
    }
  }
  return { created, merged };
}

/** 「確認中」の予定の pool。一覧（.eq('pool', 0)）にも巡回にも出ない。
 *  -1 = ボットの照らし合わせ待ち／-2 = 照らし合わせで通らず、運営の確認待ち（送った人にだけ出たまま） */
const PENDING_POOL = -1;
const REVIEW_POOL = -2;

type Sub = { id: string; user_id: string; work_name: string; urls: string[] | null; comment: string | null };
type Outcome = { status: 'published' | 'merged' | 'needs_review' | 'rejected' | 'later'; reason: string | null; ids: string[] };

/** 送られた情報を1件読む。Xのポストから読んだ予定は「確認中」で作る（裏で checkPending が照らし合わせて公開する）。
 *  店の一覧は巡回と同じ登録（店のページそのものなので、すぐ公開してよい） */
async function processOne(db: Db, s: Sub): Promise<Outcome> {
  const urlsOf = s.urls ?? [];
  // アニメイトの一覧は間隔（約20分に1回）が空くまで待つ（次の回に回す）
  if (urlsOf.some((u) => /animate-onlineshop\.jp/.test(u)) && !botCanFetch('www.animate-onlineshop.jp')) return { status: 'later', reason: null, ids: [] };
  const workId = await findWork(db, String(s.work_name));
  if (!workId) return { status: 'needs_review', reason: '作品が見つかりません', ids: [] };
  const created: string[] = [];
  const merged: string[] = [];
  let unreadable = 0;
  for (const url of urlsOf) {
    try {
      if (isXPostUrl(url)) {
        const r = await fromXPost(db, url, workId, s.user_id, s.comment ?? null, true);
        created.push(...r.created); merged.push(...r.merged);
      } else if (isReadableStore(url)) {
        // 決まった店の一覧ページ。巡回と同じ登録（登録済みの商品は外す・JANコード等で二重登録を防ぐ）
        const read = await fetchProductList(url).catch(() => null);
        if (!read) { unreadable++; continue; }
        const { list, excluded } = await excludeRegistered(read).catch(() => ({ list: read, excluded: 0 }));
        if (!list.products.length) { if (excluded) merged.push('store'); continue; }
        const events = await listEvents(list, String(s.work_name));
        const { data: rows } = await db.from('events').select('id, title, event_date, offers, price').eq('work_id', workId).eq('pool', 0);
        const before = new Set((rows ?? []).map((x) => x.id as string));
        const res = await registerEvents(db, workId, events, rows ?? [], s.user_id, null, null, undefined, true);
        for (const x of rows ?? []) if (!before.has(x.id as string)) created.push(x.id as string);
        if (res.merged) merged.push('store');
      } else {
        unreadable++;
      }
    } catch { unreadable++; }
  }
  const ids = [...new Set([...created, ...merged.filter((m) => m !== 'store')])];
  // 読めた予定（同じ予定が既にあったものも）は、送った人の ♡ に入れる＝その人のカレンダーにすぐ出て、通知も届く
  await likeFor(db, s.user_id, ids);
  if (created.length) return { status: 'published', reason: null, ids };
  if (merged.length) return { status: 'merged', reason: 'すでに登録されている予定でした', ids };
  if (unreadable) return { status: 'needs_review', reason: 'ボットでは読めないURL', ids: [] };
  return { status: 'rejected', reason: '日付とタイトルが読めませんでした', ids: [] };
}

async function likeFor(db: Db, userId: string, ids: string[]): Promise<void> {
  for (const id of ids) {
    const { data: had } = await db.from('likes').select('id').eq('event_id', id).eq('user_id', userId).maybeSingle();
    if (!had) await db.from('likes').insert({ event_id: id, user_id: userId });
    await db.rpc('sync_like_count', { p_event_id: id });
  }
}

const finishSub = (db: Db, id: string, o: Outcome) =>
  db.from('info_submissions').update({ status: o.status, reason: o.reason, result_event_ids: o.ids, processed_at: new Date().toISOString() }).eq('id', id);

/** 送った直後に、その1件だけを読む（parse-event から。送った本人だけが呼べる）。読めなければ今までどおりボットに任せる */
export async function processSubmissionNow(db: Db, submissionId: string, userId: string): Promise<{ status: string; events: { id: string; title: string; date: string | null; pending: boolean }[] }> {
  const { data: s } = await db.from('info_submissions').select('id, user_id, work_name, urls, comment, status').eq('id', submissionId).maybeSingle();
  if (!s || s.user_id !== userId) return { status: 'not_found', events: [] };
  if (s.status !== 'pending') return { status: String(s.status), events: [] };
  const o = await processOne(db, s as Sub);
  if (o.status === 'later') return { status: 'pending', events: [] };
  await finishSub(db, s.id as string, o);
  const { data: evs } = o.ids.length ? await db.from('events').select('id, title, event_date, pool').in('id', o.ids) : { data: [] };
  return { status: o.status, events: (evs ?? []).map((e) => ({ id: e.id as string, title: String(e.title), date: (e.event_date as string | null) ?? null, pending: (e.pool as number) < 0 })) };
}

export async function processSubmissions(db: Db, budgetMs: number): Promise<Record<string, number>> {
  const started = Date.now();
  const out = { published: 0, merged: 0, review: 0, rejected: 0 };
  const { data: subs } = await db.from('info_submissions')
    // 送った直後は画面から processSubmissionNow で読んでいる。同時に読んで二重に作らないよう、2分たったものだけ
    .select('id, user_id, work_name, urls, comment').eq('status', 'pending').lt('created_at', new Date(Date.now() - 120_000).toISOString())
    .order('created_at', { ascending: true }).limit(5);
  for (const s of subs ?? []) {
    if (Date.now() - started > budgetMs) break;
    const o = await processOne(db, s as Sub);
    if (o.status === 'later') continue;
    await finishSub(db, s.id as string, o);
    if (o.status === 'published') out.published++;
    else if (o.status === 'merged') out.merged++;
    else if (o.status === 'needs_review') out.review++;
    else out.rejected++;
  }
  return out;
}

/** 「確認中」の予定を、ポストと照らし合わせてから公開する（送ってから1分以上たったもの・1回5件まで）。
 *  ポストと食い違う → 送った人にだけ出したまま、運営の確認待ち（pool = -2）
 *  それ以外（合っている・ポストに書いていないだけ）→ 同じ予定がもう公開されていればそちらへまとめる（♡を移して確認中を消す）。無ければ公開
 *  ポストが読めない → 30分までは次の回に回し、それでも読めなければ公開する
 *  （2026-12-16: 投稿の入口を1つにして、本人がカードを確かめてから投稿するようにした。前はその場で公開していたので、
 *   止めるのは「はっきり食い違う」ときだけにする。確かめられないものまで止めると、誰にも見えない予定がたまる） */
export async function checkPending(db: Db, budgetMs: number): Promise<Record<string, number>> {
  const started = Date.now();
  const out = { published: 0, merged: 0, review: 0, filled: 0 };
  const since = new Date(Date.now() - 60_000).toISOString();
  const { data: evs } = await db.from('events')
    .select('id, work_id, title, event_date, end_date, preorder_start_date, preorder_end_date, source_url, author_id, prefecture, location_detail, memo, created_at')
    .eq('pool', PENDING_POOL).lt('created_at', since).order('created_at', { ascending: true }).limit(5);
  for (const e of evs ?? []) {
    if (Date.now() - started > budgetMs) break;
    const { data: sub } = await db.from('info_submissions').select('id').contains('result_event_ids', [e.id]).limit(1).maybeSingle();
    const url = String(e.source_url ?? '');
    const evidence = url ? await readEvidence(url).catch(() => null) : null;
    const claims = [
      `タイトル（名前）が「${e.title}」に当たる予定である`,
      e.event_date ? `日付（発売日・開催日）が ${e.event_date}${e.end_date && e.end_date !== e.event_date ? `〜${e.end_date}` : ''}` : '',
      e.preorder_start_date ? `予約・受付の開始が ${e.preorder_start_date}` : '',
      e.preorder_end_date ? `予約・受付の締切が ${e.preorder_end_date}` : '',
    ].filter(Boolean);
    const { verdict, reason } = evidence
      ? await judgeClaim({ eventTitle: String(e.title), claims, evidence: [evidence] }).catch(() => ({ verdict: 'unknown' as const, reason: '照らし合わせに失敗' }))
      : { verdict: 'unknown' as const, reason: 'ポストが読めない' };
    if (!evidence && Date.now() - Date.parse(String(e.created_at)) < 30 * 60_000) continue;
    if (verdict === 'contradicted') {
      // 二度見ないように pool を変える（運営が直して公開するときは pool = 0 にする）
      await db.from('events').update({ pool: REVIEW_POOL }).eq('id', e.id).eq('pool', PENDING_POOL);
      if (sub) await db.from('info_submissions').update({ status: 'needs_review', reason: `確認中の予定を公開できない（食い違い: ${reason}）` }).eq('id', sub.id);
      out.review++;
      continue;
    }
    // 公開されている同じ予定（同じ日・名前が同じか含む）
    const key = normTitle(String(e.title));
    const { data: rows } = await db.from('events').select('id, title').eq('work_id', e.work_id).eq('pool', 0).eq('event_date', e.event_date ?? '');
    const dup = e.event_date ? (rows ?? []).find((x) => { const k = normTitle(String(x.title ?? '')); return k === key || (key.length >= 6 && (k.includes(key) || key.includes(k))); }) : undefined;
    if (dup) {
      const { data: likers } = await db.from('likes').select('user_id').eq('event_id', e.id);
      for (const l of likers ?? []) await likeFor(db, l.user_id as string, [dup.id as string]);
      if (url) await db.from('event_edits').insert({ event_id: dup.id, patch: { addedSourceUrls: [url] }, created_by: e.author_id });
      await db.from('events').delete().eq('id', e.id);
      if (sub) await db.from('info_submissions').update({ result_event_ids: [dup.id] }).eq('id', sub.id);
      out.merged++;
    } else {
      // 公開できたら、照らし合わせた印を残す（おまかせ登録は、この印のある予定とボットの投稿だけを入れる。_checked.ts）
      if ((await db.from('events').update({ pool: 0 }).eq('id', e.id).eq('pool', PENDING_POOL).select('id')).data?.length) await markCheckedPublished(db, e.id as string);
      out.published++;
      // 空いているところ（購入リンク・値段・画像・発売日）を、毎日の手直しの順番を待たずに今埋める。
      // 1つの予定に書くので、投稿した本人のカレンダーの分も一緒に埋まる
      if (Date.now() - started < budgetMs && await enrichNow(db, e.id as string).catch(() => false)) out.filled++;
    }
  }
  return out;
}
