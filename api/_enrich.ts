// 投稿済みのグッズの手直し（下見 → 人が確かめて → 書き込み）。本人要望・2026-09-26。
//  1. 今あるリンクから、URLの商品の値段・在庫を取り直す（取れたリンクは pinned にする）
//  2. 同じ店のリンクが並ぶときは種類の名前（キャラ名など）を付ける
//  3. 値段の取れる店のリンクが無ければ、販売先を探して付ける（種類違いは名前付きで全部）。
//     アニメイトに取りこぼしがありそうなら、アニメイトの検索結果のリンクも付ける
//  4. アニメイトの商品ページから、発売日（あいまい・空のときだけ）と予約期間（空のときだけ）を足す
//  5. 代表価格を取り直す
// 本番のデータをまとめて書き換えるので、いきなり書かない。下見（planEnrich）で変更案を作り、
// 管理画面（/api/metrics?enrich=1）で人が選んだものだけ applyEnrich で書く。
// 下見から書き込みまでの間に予定が変わっていたら（hash が違えば）書かずに飛ばす。
import type { SupabaseClient } from '@supabase/supabase-js';
import { lookupByUrl, unwrapProductUrl, searchCandidatesWithMeta, searchByJan, highConfidence, searchKeyword, matchBaseTitle, searchableTitle, isSetTitle, labelVariants, type Candidate, type UrlLookup } from './_product-search.js';
import { isSearchPage, isAff, representativePrice, type OfferRow } from './_offers.js';
import { isPlaceholderImage, firstImage } from './_image.js';
import { snapshot, recordChanges } from './_pricewatch.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 書き込んでよい列（管理画面から送られてくる変更は、これ以外を受け付けない） */
const WRITABLE = ['offers', 'price', 'event_date', 'date_label', 'end_date', 'is_order_made', 'preorder_start_date', 'preorder_end_date', 'image_url'] as const;
type Writable = typeof WRITABLE[number];
export type EnrichSet = Partial<Record<Writable, unknown>>;

export interface EnrichProposal {
  id: string; title: string; work: string;
  hash: string;          // 下見を作った時点の予定の中身。書き込み時に変わっていないか確かめる
  set: EnrichSet;        // 書き込む列と値
  notes: string[];       // 何をどう変えるか（人が読む用）
  dateChange: boolean;   // 日付に触るか（間違えると通知の日がずれるので、画面で分けて見せる）
}

const FIELDS = 'id, title, price, offers, event_date, date_label, end_date, is_order_made, preorder_start_date, preorder_end_date, image_url, works(name)';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowHash(row: any): string {
  const s = JSON.stringify(WRITABLE.map((k) => row[k] ?? null));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

// 表示が認められている画像（楽天・Yahoo! の API の画像と、ユーザーが上げた画像）。4.6 で差し替えない
const LICENSED_IMAGE = /^https:\/\/([^/]+\.)?(yimg\.jp|rakuten\.co\.jp|supabase\.co)\//;
const animateSearchUrl = (kw: string) => `https://www.animate-onlineshop.jp/products/list.php?smt=${encodeURIComponent(kw)}`;
const offerName = (o: OfferRow) => o.label || o.shop || o.retailer || 'リンク';
const yen = (n: number | null | undefined) => (n == null ? 'なし' : `¥${n.toLocaleString()}`);
const DAY = 86400_000;

/** 取り消されたリンク・日付が手で直された予定（共同編集）。日付を直された予定の日付には触らない */
async function loadEdits(db: Db): Promise<{ removed: Map<string, Set<string>>; dateEdited: Set<string> }> {
  const removed = new Map<string, Set<string>>();
  const dateEdited = new Set<string>();
  // 使う項目（取り消したリンク・日付の直し）を持つパッチだけ読む。全部読むと Supabase の転送量が増える（2026-11-22）
  const { data } = await db.from('event_edits').select('event_id, patch')
    .or(['removedOfferUrls', 'date', 'dateLabel', 'endDate', 'isOrderMade', 'preorderStart', 'preorderEnd'].map((k) => `patch->${k}.not.is.null`).join(','));
  for (const e of data ?? []) {
    const id = e.event_id as string;
    const p = (e.patch ?? {}) as Record<string, unknown>;
    for (const u of (p.removedOfferUrls as string[] | undefined) ?? []) {
      const set = removed.get(id) ?? new Set<string>();
      set.add(u); removed.set(id, set);
    }
    if (['date', 'dateLabel', 'endDate', 'isOrderMade', 'preorderStart', 'preorderEnd'].some((k) => k in p)) dateEdited.add(id);
  }
  return { removed, dateEdited };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function planOne(row: any, removed: Set<string>, dateEdited: boolean): Promise<EnrichProposal | null> {
  const title = String(row.title ?? '').trim();
  const workName = (row.works as { name?: string } | null)?.name ?? '';
  const offers: OfferRow[] = (Array.isArray(row.offers) ? row.offers as OfferRow[] : []).map((o) => ({ ...o }));
  const live = () => offers.filter((o) => !removed.has(o.url));
  const notes: string[] = [];
  const now = new Date().toISOString();
  const hits = new Map<OfferRow, UrlLookup>();

  let janAdded = 0;
  // 1. URLから値段・在庫
  for (const o of live()) {
    if (isSearchPage(o.url)) continue;
    // アニメイトは約20分に1回しか読めない（_pace.ts）ので、一度にたくさん見る手直しでは読まない。
    // 値段・在庫は節目の取り直し（プレミアムの人のグッズを優先）と毎日の更新で見る
    if (/animate-onlineshop\.jp/.test(unwrapProductUrl(o.url))) continue;
    const hit = await lookupByUrl(o.url);
    // 楽天は1秒1回。ほかは相手に負担をかけない程度に空ける
    await delay(/rakuten/.test(unwrapProductUrl(o.url)) ? 1100 : 300);
    if (!hit) continue;
    hits.set(o, hit);
    if (o.price !== hit.price) notes.push(`値段 ${yen(o.price)} → ${yen(hit.price)}（${offerName(o)}）`);
    if (hit.inStock !== undefined && o.inStock !== hit.inStock) notes.push(`在庫 ${o.inStock === undefined ? '不明' : o.inStock ? 'あり' : 'なし'} → ${hit.inStock ? 'あり' : 'なし'}（${offerName(o)}）`);
    o.price = hit.price;
    if (hit.shop) o.shop = hit.shop;
    o.official = hit.official;
    if (hit.title) o.isSet = isSetTitle(hit.title);
    // 在庫が読めなかった（undefined）ときは前の在庫を残す（分かっていた「在庫なし」を消すと再入荷が分からなくなる）
    if (hit.inStock !== undefined) { o.inStock = hit.inStock; o.stockLabel = hit.stockLabel; }
    o.fetchedAt = now;
    o.pinned = true; // 以後は毎日の更新でもこのURLの値段を取る（商品名検索で別の商品に付け替えない）
    // JANコード。巡回ボットが店をまたいで同じ商品を見分けるのに使う（二重登録を防ぐ）
    if (hit.jan && o.jan !== hit.jan) { o.jan = hit.jan; janAdded++; }
  }

  if (janAdded) notes.push(`JANコードを追加（${janAdded}件）`);

  // 2. 同じ店のリンクに種類の名前を付ける（商品名が取れたものだけ）
  const named = [...hits].filter(([o, h]) => !o.label && h.title);
  const asCand = new Map<Candidate, OfferRow>(named.map(([o, h]) => [{
    title: h.title!, price: h.price, url: o.url, image: '', shop: o.shop ?? '', retailer: o.retailer ?? '', hasAffiliate: false,
  }, o]));
  const labels = labelVariants([...asCand.keys()]);
  if (labels.size >= 2) {
    for (const [c, label] of labels) asCand.get(c)!.label = label;
    notes.push(`リンクに名前: ${[...labels.values()].join(' / ')}`);
  }

  // 3. 販売先を探す。値段の取れる店のリンクが無いときに加えて、公式店のリンクしか無いとき（楽天・Yahoo!などの
  //    広告の付くリンクが無いとき）も、ほかのECのリンクを足して値段を比べられるようにする（本人要望・2026-09-27）。
  //    すでにリンクのある店は足さない（同じ店の別の出品で埋まらないように）
  const noPriced = !hits.size;
  if (title && (noPriced || !live().some(isAff))) {
    // 照合・検索はアニメイトの正式名（版の《ドキ★バグver.》入り）を基準にする（matchBaseTitle）
    const base = matchBaseTitle(title, live());
    const kw = searchKeyword(workName, searchableTitle(base));
    const { items, animateTotal } = await searchCandidatesWithMeta(kw).catch(() => ({ items: [] as Candidate[], animateTotal: null }));
    const picks = highConfidence(base, items, workName);
    const existing = new Set(offers.map((o) => o.url)); // 取り消し済みも含める（取り消したリンクを復活させない）
    const shops = new Set(live().map((o) => o.retailer ?? ''));
    const added: string[] = [];
    for (const c of picks) {
      if (existing.has(c.url)) continue;
      if (!noPriced && shops.has(c.retailer)) continue;
      offers.push({
        retailer: c.retailer || '楽天', shop: c.shop || undefined, url: c.url, affiliateUrl: c.url, hasAffiliate: c.hasAffiliate,
        price: c.price, fetchedAt: now, official: c.official, isSet: isSetTitle(c.title), inStock: c.inStock, stockLabel: c.stockLabel,
        ...(c.label ? { label: c.label } : {}), pinned: true,
      });
      existing.add(c.url);
      added.push(`${c.label ? `${c.label}・` : ''}${c.retailer}${c.shop ? `（${c.shop}）` : ''} ${yen(c.price)}`);
    }
    if (added.length) notes.push(`販売先を追加: ${added.join(' / ')}`);
    // アニメイトに、付けた数より多く商品がある（種類違いの取りこぼし）か、アニメイトのリンクが無いのに
    // 検索では見つかるなら、検索結果のリンクを付ける。30件を超える検索は商品が絞れていないので付けない
    const fromAnimate = picks.filter((c) => c.retailer === 'アニメイト').length;
    const hasAnimate = offers.some((o) => /animate-onlineshop\.jp/.test(o.url));
    const url = animateSearchUrl(kw);
    if (noPriced && animateTotal && animateTotal <= 30 && animateTotal > fromAnimate && !existing.has(url) && (!hasAnimate || picks.some((c) => c.label))) {
      offers.push({ retailer: 'アニメイト', url, affiliateUrl: url, hasAffiliate: false, label: '検索結果' });
      notes.push(`アニメイトの検索結果を追加（${animateTotal}件）`);
    }
    await delay(900);
  }

  // 4. 日付（アニメイトの商品ページから）。あいまい・空のときだけ足す。人が日付を直した予定には触らない
  const set: EnrichSet = {};
  let dateChange = false;
  if (!dateEdited) {
    const rel = [...hits.values()].find((h) => h.release)?.release;
    const cur = row.event_date as string | null;
    // 今の日付と2か月以上離れていたら、再販や別の商品のページの可能性があるので使わない
    const near = (d: string) => !cur || Math.abs(new Date(d).getTime() - new Date(cur).getTime()) <= 62 * DAY;
    if (rel && near(rel.date)) {
      const moreSpecific = !cur || (row.date_label && (rel.dateLabel === null || (row.date_label === '中' && rel.dateLabel !== '中')));
      if (moreSpecific && (rel.date !== cur || rel.dateLabel !== (row.date_label ?? null))) {
        set.event_date = rel.date;
        set.date_label = rel.dateLabel;
        set.end_date = rel.dateLabel ? null : rel.date;
        notes.push(`発売日 ${cur ? `${cur}${row.date_label ? `（${row.date_label}）` : ''}` : 'なし'} → ${rel.date}${rel.dateLabel ? `（${rel.dateLabel}）` : ''}`);
        dateChange = true;
      }
    }
    const pre = [...hits.values()].find((h) => h.preorderEnd);
    const today = new Date().toISOString().slice(0, 10);
    if (pre?.preorderEnd) {
      if (row.is_order_made) {
        if (!row.preorder_end_date) { set.preorder_end_date = pre.preorderEnd; notes.push(`予約締切を追加: ${pre.preorderEnd}`); dateChange = true; }
        if (!row.preorder_start_date && pre.preorderStart) { set.preorder_start_date = pre.preorderStart; notes.push(`予約開始を追加: ${pre.preorderStart}`); dateChange = true; }
      } else if (pre.preorderEnd >= today) {
        // 予約受付中なのに「予約あり」になっていない。締切の通知が届くように予約ありにする
        set.is_order_made = true;
        set.preorder_end_date = pre.preorderEnd;
        set.preorder_start_date = pre.preorderStart ?? null;
        notes.push(`予約ありにする（${pre.preorderStart ?? ''}〜${pre.preorderEnd}）`);
        dateChange = true;
      }
    }
    // 店が「在庫あり」（もう発売して売っている）・「予約受付終了」「販売終了」と書いているのに、
    // 締切がまだ先のままなら、締切を昨日に書き直す（締切の通知が今さら届かないように。本人指摘・2026-09-28）。
    // 楽天・Yahoo!など表記の無い店は予約品も「在庫あり」になるので、表記のあるものだけ見る
    const endLabel = [...hits.values()].map((h) => h.stockLabel ?? '')
      .find((l) => /在庫あり|残りわずか|取り寄せ|日以内|予約受付終了|受付終了|販売終了/.test(l));
    const curEnd = (set.preorder_end_date as string | undefined) ?? (row.preorder_end_date as string | null);
    if (endLabel && row.is_order_made && curEnd && curEnd >= today) {
      const yesterday = new Date(Date.now() + 9 * 3600_000 - DAY).toISOString().slice(0, 10);
      set.preorder_end_date = yesterday;
      if (row.preorder_start_date && row.preorder_start_date > yesterday) set.preorder_start_date = yesterday;
      notes.push(`予約はもう終わっている（店の表記「${endLabel}」）: 締切 ${curEnd} → ${yesterday}`);
      dateChange = true;
    }
  }

  // 4.5 画像。予定に画像が無い、または仮の画像（アニメイトの NO IMAGE）なら、リンク先の商品ページの画像を入れる。
  // 発売が近づくと店が本物の画像に差し替えるので、そのとき差し替わる（2026-10-05 柴野）
  const placeholder = isPlaceholderImage(firstImage(row.image_url as string | null));
  if (!row.image_url || placeholder) {
    const img = [...hits.values()].find((h) => h.image && !isPlaceholderImage(h.image))?.image;
    if (img) { set.image_url = img; notes.push(placeholder ? '仮の画像（NO IMAGE）を本物の画像に差し替え' : '画像を追加'); }
  }

  // 4.6 画像を、表示が認められている楽天・Yahoo! の商品画像に差し替える（2026-12-06 柴野）。
  // App Store で「権利が怪しい」というレビューが付いたため。店のサイトから取ってきた画像（ムービック・Shopify の店など）は
  // 許可が無いが、楽天・Yahoo! の API の画像は規約で表示が認められている。同じ商品だと確かめられるよう JANコードで引く。
  // Yahoo! は JANコードが一致したものだけ・大きい画像（600px）が取れるので先に使う。楽天は JAN を返さないので、名前も照らし合わせる
  const curImg = firstImage((set.image_url as string | undefined) ?? (row.image_url as string | null));
  const jan = offers.find((o) => o.jan)?.jan;
  // JANコードが無くても、楽天・Yahoo! の購入リンクがもう付いていれば、その商品ページの画像にする（2026-12-15 柴野）。
  // そのリンクは同じ商品として付けたもの（購入リンクとして出している）なので、名前で探し直すより間違いが少ない。
  // ムービックなど JAN の取れない店の予定（画像を出せないもの）の4割ほどに、楽天・Yahoo! のリンクが付いている
  const linkedImg = [...hits].filter(([o, h]) => (o.retailer === 'Yahoo!' || o.retailer === '楽天') && !removed.has(o.url) && h.image && LICENSED_IMAGE.test(h.image))
    .sort(([a], [b]) => Number(b.retailer === 'Yahoo!') - Number(a.retailer === 'Yahoo!'))[0];
  if (curImg && !LICENSED_IMAGE.test(curImg) && linkedImg) {
    set.image_url = linkedImg[1].image;
    notes.push(`画像を、付いている${linkedImg[0].retailer === '楽天' ? '楽天' : 'Yahoo!ショッピング'}の購入リンクの商品画像に差し替え`);
  } else if (curImg && jan && !LICENSED_IMAGE.test(curImg)) {
    const cands = (await searchByJan(jan).catch(() => [] as Candidate[])).filter((c) => c.image && c.inStock !== false);
    await delay(1100);
    const pick = cands.find((c) => c.retailer === 'Yahoo!') ?? highConfidence(title, cands.filter((c) => c.retailer === '楽天'), workName)[0];
    if (pick) {
      set.image_url = pick.retailer === '楽天' ? pick.image.replace(/\?.*$/, '') + '?_ex=600x600' : pick.image;
      notes.push(`画像を${pick.retailer === '楽天' ? '楽天' : 'Yahoo!ショッピング'}の商品画像に差し替え（JANコード ${jan}）`);
      // 画像の出典から商品ページへ飛べるように、その店のリンクが無ければ足す
      if (!offers.some((o) => o.url === pick.url) && !live().some((o) => o.retailer === pick.retailer)) {
        offers.push({
          retailer: pick.retailer, shop: pick.shop || undefined, url: pick.url, affiliateUrl: pick.url, hasAffiliate: pick.hasAffiliate,
          price: pick.price, fetchedAt: now, official: pick.official, isSet: isSetTitle(pick.title), inStock: pick.inStock, jan, pinned: true,
        });
        notes.push(`販売先を追加: ${pick.retailer}${pick.shop ? `（${pick.shop}）` : ''} ${yen(pick.price)}`);
      }
    }
  }

  // 5. 代表価格
  // 取得日時と pinned の印だけが変わるもの（画面に見える違いが無い）は変更案にしない。
  // 値段・在庫はどのみち毎日の更新が取り直すので、下見の一覧を読む手間を増やさない
  const visible = (list: OfferRow[]) => JSON.stringify(list.map(({ fetchedAt: _f, pinned: _p, ...rest }) => rest));
  const offersChanged = visible(offers) !== visible((row.offers ?? []) as OfferRow[]);
  if (offersChanged) set.offers = offers;
  const price = representativePrice(live(), (row.price as number | null) ?? null, removed.size > 0);
  if (price !== (row.price ?? null)) { set.price = price; notes.push(`代表の値段 ${yen(row.price)} → ${yen(price)}`); }

  if (!Object.keys(set).length || !notes.length) return null;
  return { id: row.id as string, title, work: workName, hash: rowHash(row), set, notes, dateChange };
}

/** 下見。グッズを作成順に offset から limit 件見て、変更案を返す（書き込まない） */
export async function planEnrich(db: Db, offset: number, limit: number): Promise<{ proposals: EnrichProposal[]; total: number; next: number | null }> {
  const { removed, dateEdited } = await loadEdits(db);
  const { data, count } = await db.from('events').select(FIELDS, { count: 'exact' })
    .eq('type', 'goods').eq('pool', 0).order('created_at', { ascending: true }).range(offset, offset + limit - 1);
  const proposals: EnrichProposal[] = [];
  for (const row of data ?? []) {
    try {
      const p = await planOne(row, removed.get(row.id as string) ?? new Set(), dateEdited.has(row.id as string));
      if (p) proposals.push(p);
    } catch { /* 1件の失敗で全体を止めない */ }
  }
  const total = count ?? 0;
  const next = offset + limit < total ? offset + limit : null;
  return { proposals, total, next };
}

/** 書き込み。下見から予定が変わっていないものだけ書き、書く前の値を返す（戻すとき用） */
export async function applyEnrich(db: Db, changes: { id: string; hash: string; set: EnrichSet }[]): Promise<{
  applied: number; skipped: { id: string; reason: string }[]; backup: { id: string; before: EnrichSet }[];
}> {
  const skipped: { id: string; reason: string }[] = [];
  const backup: { id: string; before: EnrichSet }[] = [];
  let applied = 0;
  for (const c of changes) {
    const keys = Object.keys(c.set ?? {}).filter((k): k is Writable => (WRITABLE as readonly string[]).includes(k));
    if (!c.id || !keys.length) { skipped.push({ id: c.id, reason: '変更が空' }); continue; }
    const { data: row } = await db.from('events').select(FIELDS).eq('id', c.id).maybeSingle();
    if (!row) { skipped.push({ id: c.id, reason: '予定が見つからない' }); continue; }
    if (rowHash(row) !== c.hash) { skipped.push({ id: c.id, reason: '下見のあとに予定が変わった（下見を作り直してください）' }); continue; }
    const update = Object.fromEntries(keys.map((k) => [k, c.set[k]]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const before = Object.fromEntries(keys.map((k) => [k, (row as any)[k] ?? null])) as EnrichSet;
    const { error } = await db.from('events').update(update).eq('id', c.id);
    if (error) { skipped.push({ id: c.id, reason: error.message }); continue; }
    backup.push({ id: c.id, before });
    applied++;
  }
  return { applied, skipped, backup };
}

/** 手直しで書いた値段・在庫の変化を、値下げ・再入荷として記録する（_pricewatch.ts）。
 *  前は書き換えるだけで記録しなかったので、毎日の更新が見たときには前の値がもう無く、変化が黙って消えていた。
 *  比べる前は下見のときに読んだ予定（applyEnrich が、書く直前にそれと変わっていないことを確かめている） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function recordEnrich(db: Db, row: any, set: EnrichSet, removed: Set<string>): Promise<void> {
  if (!Array.isArray(set.offers)) return;
  const live = (list: OfferRow[]) => list.filter((o) => !removed.has(o.url));
  const before = live(Array.isArray(row.offers) ? (row.offers as OfferRow[]) : []);
  await recordChanges(db, row.id as string, snapshot(before), live(set.offers as OfferRow[])).catch(() => []);
}

/** 1件だけ、今すぐ手直しする（2026-12-16: 投稿された予定の空いているところ＝購入リンク・値段・画像・発売日を、
 *  一日一周の順番を待たずに埋める。_submissions.ts の checkPending が公開したときに呼ぶ）。グッズだけ。書いたら true */
export async function enrichNow(db: Db, id: string): Promise<boolean> {
  const { data: kind } = await db.from('events').select('type').eq('id', id).maybeSingle();
  if (kind?.type !== 'goods') return false;
  const { data: row } = await db.from('events').select(FIELDS).eq('id', id).maybeSingle();
  if (!row) return false;
  const { removed, dateEdited } = await loadEdits(db);
  const p = await planOne(row, removed.get(id) ?? new Set(), dateEdited.has(id));
  if (!p) return false;
  const r = await applyEnrich(db, [{ id: p.id, hash: p.hash, set: p.set }]);
  if (!r.applied) return false;
  await recordEnrich(db, row, p.set, removed.get(id) ?? new Set());
  await db.from('enrich_log').insert({ event_id: p.id, before: r.backup[0]?.before ?? null, after: p.set, notes: p.notes });
  return true;
}

/** 自動の手直し（本人要望・2026-09-27）。手で下見して選んだ結果が「手直し不要」だったので、定期実行で書き込む。
 *  pg_cron が10分おきに /api/metrics?task=bot を呼ぶ（巡回のあとの残りの時間で）（sql/2026-09-27-auto-enrich.sql）。
 *  1回あたり budgetMs まで、前回の続き（bot_state の cursor＝作成日時）から順に見て、変更案があればそのまま書く。
 *  最後まで行ったら頭に戻る。一周は1日1回まで（グッズ400件なら数時間で一周し、あとは次の日まで休む）。発売から30日以上たったグッズは見ない。
 *  書いた変更は enrich_log に前後の値を残す（戻すとき用。管理画面の手動のときの JSON の代わり）。 */
export async function autoEnrich(db: Db, budgetMs: number): Promise<{ checked: number; applied: number; wrapped: boolean }> {
  const started = Date.now();
  const { data: st } = await db.from('bot_state').select('value').eq('key', 'auto_enrich').maybeSingle();
  const state = (st?.value ?? {}) as { after?: string | null; cycleStartedAt?: string };
  const cursor = state.after ?? null;
  // 1日1周まで（柴野の判断・2026-09-28）。一周の頭で、前の周を始めてから24時間たっていなければ何もしない
  let cycleStartedAt = state.cycleStartedAt ?? null;
  if (!cursor) {
    if (cycleStartedAt && Date.now() - Date.parse(cycleStartedAt) < 24 * 3600_000) return { checked: 0, applied: 0, wrapped: false };
    cycleStartedAt = new Date().toISOString();
  }
  const cutoff = new Date(Date.now() + 9 * 3600_000 - 30 * DAY).toISOString().slice(0, 10);
  let q = db.from('events').select(`${FIELDS}, created_at`)
    .eq('type', 'goods').eq('pool', 0).or(`event_date.is.null,event_date.gte.${cutoff}`)
    .order('created_at', { ascending: true }).limit(40);
  if (cursor) q = q.gt('created_at', cursor);
  const { data: rows } = await q;
  if (!rows?.length) {
    await db.from('bot_state').upsert({ key: 'auto_enrich', value: { after: null, cycleStartedAt }, updated_at: new Date().toISOString() });
    return { checked: 0, applied: 0, wrapped: true };
  }
  const { removed, dateEdited } = await loadEdits(db);
  let checked = 0, applied = 0;
  let after = cursor;
  for (const row of rows) {
    if (Date.now() - started > budgetMs) break;
    try {
      const p = await planOne(row, removed.get(row.id as string) ?? new Set(), dateEdited.has(row.id as string));
      if (p) {
        const r = await applyEnrich(db, [{ id: p.id, hash: p.hash, set: p.set }]);
        if (r.applied) {
          applied++;
          await recordEnrich(db, row, p.set, removed.get(row.id as string) ?? new Set());
          await db.from('enrich_log').insert({ event_id: p.id, before: r.backup[0]?.before ?? null, after: p.set, notes: p.notes });
        }
      }
    } catch { /* 1件の失敗で止めない */ }
    checked++;
    after = row.created_at as string;
  }
  await db.from('bot_state').upsert({ key: 'auto_enrich', value: { after, cycleStartedAt }, updated_at: new Date().toISOString() });
  return { checked, applied, wrapped: false };
}
