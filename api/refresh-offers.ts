import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { searchCandidates, highConfidence, scoreTitle, isSetTitle, searchKeyword, variantMismatch, verMismatch, matchBaseTitle, searchableTitle, lookupByUrl, type Candidate } from './_product-search.js';
import { selectAll } from './_alerts.js';
import { isSearchPage, isAff, representativePrice, type OfferRow } from './_offers.js';
import { runBotPaced } from './_pace.js';
import { snapshot, recordChanges, offersUnchanged, flushPriceAlerts, upcomingCutoff, isNear, applyLookup } from './_pricewatch.js';

// 毎日Cron: グッズの販路を最新化する。
// (0) ユーザーが追加した購入リンク(event_offer_contribs)を events.offers に昇格
// (1) 既存のアフィ販路の価格を再取得して更新（鮮度維持）。人が貼ったリンク(pinned)はそのURLの価格だけ取り直す
// (2) アフィ販路が1つも無いグッズに高信頼候補を自動バックフィル（過去投稿の取りこぼし回収）
// 見るのはこれからのグッズ（発売から30日以内まで・日付なしも含む）。全部は回らないので、♡されているもの・締切や発売が
// 近いものを先に、その中では前に値段を見た時刻の古い順に回す（2026-12-17。前は作成順の古い1,000件しか見ていなかった）。
// 値下げ・再入荷の判定と送り方は _pricewatch.ts（見つけたら積むだけ。送るのは flushPriceAlerts）
// Vercel Cron は CRON_SECRET 設定時に `Authorization: Bearer <secret>` を付けて呼ぶ。

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>;

/** ユーザーが追記した購入リンク(event_offer_contribs)を events.offers に移す。
 *
 *  `events.offers` は RLS `events_update_self` で投稿者しか書けないため、他人が足したリンクは
 *  別テーブルに溜まる。その結果「追加・差し替えしたリンクは価格が更新されず、代表価格にも
 *  ならず、カード・一覧にも出ない」という二級市民になっていた。service_role の Cron は RLS を
 *  受けないので、ここで本体へ移して普通の販路にする（以後は価格・在庫が毎日入り、誰でも
 *  取り消せる共同編集の対象になる）。移し終えた行は消す＝詳細ページでの二重表示を防ぐ。
 *  反映は最大1日遅れ。 */
async function promoteContribs(db: Db, removedByEvent: Map<string, Set<string>>): Promise<{ moved: number; eventIds: Set<string> }> {
  // 1,000件で切れないように全部読む（並びが一意になるよう id も足す）
  const contribs = await selectAll<{ id: string; event_id: string; offer: unknown }>(() => db
    .from('event_offer_contribs')
    .select('id, event_id, offer')
    .order('created_at', { ascending: true })
    .order('id', { ascending: true }));
  if (!contribs.length) return { moved: 0, eventIds: new Set() };

  const byEvent = new Map<string, { id: string; offer: OfferRow }[]>();
  for (const c of contribs) {
    const eid = c.event_id as string;
    const list = byEvent.get(eid) ?? [];
    list.push({ id: c.id as string, offer: c.offer as OfferRow });
    byEvent.set(eid, list);
  }

  const ids = [...byEvent.keys()];
  const events = new Map<string, OfferRow[]>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('events').select('id, offers').in('id', ids.slice(i, i + 100));
    for (const e of data ?? []) events.set(e.id as string, Array.isArray(e.offers) ? (e.offers as OfferRow[]) : []);
  }

  let moved = 0;
  const eventIds = new Set<string>();
  for (const [eventId, list] of byEvent) {
    const offers = events.get(eventId);
    if (!offers) continue; // 親イベントが消えている（cascade待ち）
    const removed = removedByEvent.get(eventId) ?? new Set<string>();
    const urls = new Set(offers.map((o) => o.url));
    const done: string[] = [];
    let added = 0;
    for (const c of list) {
      const url = c.offer?.url;
      if (!url) { done.push(c.id); continue; }
      // 既に本体にあるURLは移すものが無い＝行を消すだけ。ただし取り消し済みのURLだったら
      // 「取り消された後に貼り直した」ケースなので触らない（消すとリンクごと消えてしまう）。
      if (urls.has(url)) { if (!removed.has(url)) done.push(c.id); continue; }
      offers.push(c.offer);
      urls.add(url);
      done.push(c.id);
      added++;
    }
    if (added > 0) {
      const { error } = await db.from('events').update({ offers }).eq('id', eventId);
      if (error) continue; // 失敗したら行を残す（次回リトライ）
      moved += added;
      eventIds.add(eventId);
    }
    if (done.length) await db.from('event_offer_contribs').delete().in('id', done);
  }
  return { moved, eventIds };
}

/** 本体。DB は呼び出し側（handler）が作って渡す（偽のDBで流れを確かめられるように export している） */
export async function run(req: VercelRequest, res: VercelResponse, db: Db | null) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization ?? '';
  if (!secret || auth !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  if (!db) return res.status(500).json({ error: 'Server config error' });

  // 共同編集で取り消された購入リンク（src/lib/api.ts の applyEdits と同じ実効値の考え方）。
  // events.offers は書き換えない設計なので、Cronもこれを読まないと取り消したリンクの価格を
  // 更新し続け、代表価格(events.price)にも選んでしまう。
  const removedByEvent = new Map<string, Set<string>>();
  {
    // 取り消しを含むパッチだけ引く。1,000件で切れないように全部読む（並びが一意になるよう id で並べる）。
    // 読めないまま進むと、取り消したリンクの値段を取り直して代表価格に選んでしまうので止める
    let edits: { event_id: string; patch: unknown }[];
    try {
      edits = await selectAll(() => db.from('event_edits').select('event_id, patch')
        .not('patch->removedOfferUrls', 'is', null).order('id', { ascending: true }));
    } catch (e) {
      return res.status(500).json({ error: `event_edits: ${String(e)}` });
    }
    for (const e of edits) {
      const urls = (e.patch as { removedOfferUrls?: string[] } | null)?.removedOfferUrls;
      if (!urls?.length) continue;
      const set = removedByEvent.get(e.event_id as string) ?? new Set<string>();
      for (const u of urls) set.add(u);
      removedByEvent.set(e.event_id as string, set);
    }
  }
  const EMPTY: ReadonlySet<string> = new Set();

  // (0) ユーザーが追加した購入リンクを「一級市民」にする。下の価格更新より先にやるので、
  //     昇格したリンクは同じ実行の中で価格・在庫が入り、代表価格にも選ばれる。
  const promoted = await promoteContribs(db, removedByEvent).catch(() => ({ moved: 0, eventIds: new Set<string>() }));

  // これまでの最安値（値下げ判定の基準）は、変化を記録するときに予定ごとに読む（_pricewatch.ts の recordChanges）。
  // 前はここで1回で全部読んでいて、1,000件で切れると「過去最安」の判定が誤っていた。

  // これからのグッズを全部読む（Supabase の1回1,000件で切れないように selectAll。並びが一意になるよう id も足す）
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let rows: Record<string, any>[];
  const cutoff = upcomingCutoff();
  try {
    rows = await selectAll(() => db
      .from('events')
      .select('id, title, price, offers, work_id, event_date, preorder_end_date, works(name)')
      .eq('type', 'goods')
      .or(`event_date.is.null,event_date.gte.${cutoff}`)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }));
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }

  // リンクの取り消し・追加があった予定は、下の検索の成否や曜日に関係なく代表価格を毎回合わせる。
  // 下のループは「検索で何か変わったとき」しか events.price を書かないので、検索に出ない店の
  // グッズだと、取り消したリンクの値段が代表価格に残り続けていた。DBの読み書きだけなので軽い。
  // 発売から30日より前の古い予定も対象（上の rows に入っていない分は、ここで別に読む）
  const inRows = new Set(rows.map((r) => r.id as string));
  const extraIds = [...new Set([...removedByEvent.keys(), ...promoted.eventIds])].filter((id) => !inRows.has(id));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const extra: Record<string, any>[] = [];
  for (let i = 0; i < extraIds.length; i += 100) {
    const { data } = await db.from('events').select('id, price, offers').eq('type', 'goods').in('id', extraIds.slice(i, i + 100));
    extra.push(...(data ?? []));
  }
  let repriced = 0;
  for (const row of [...rows, ...extra]) {
    const id = row.id as string;
    const removed = removedByEvent.get(id) ?? EMPTY;
    if (!removed.size && !promoted.eventIds.has(id)) continue;
    const offers: OfferRow[] = Array.isArray(row.offers) ? (row.offers as OfferRow[]) : [];
    const live = removed.size ? offers.filter((o) => !removed.has(o.url)) : offers;
    const current = (row.price as number | null) ?? null;
    const next = representativePrice(live, current, removed.size > 0);
    if (next === current) continue;
    const { error: upErr } = await db.from('events').update({ price: next }).eq('id', id);
    if (!upErr) { row.price = next; repriced++; }
  }

  // 回す順: ♡されているもの・締切や発売が近い（14日以内）ものを先に、その中では前に値段を見た時刻の古い順。
  // 前に見た時刻は、取り消していない・検索ページでない販路の fetchedAt の一番新しいもの（無ければ一番先）
  const liked = new Set<string>();
  {
    const ids = [...inRows];
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      try {
        for (const l of await selectAll<{ event_id: string }>(() => db.from('likes').select('event_id').in('event_id', chunk).order('id'))) liked.add(l.event_id);
      } catch { /* ♡が読めなくても回す（順番が変わるだけ） */ }
    }
  }
  const nowMs = Date.now();
  const lastSeen = (row: Record<string, unknown>) => {
    const removed = removedByEvent.get(row.id as string) ?? EMPTY;
    const ts = (Array.isArray(row.offers) ? (row.offers as OfferRow[]) : [])
      .filter((o) => !removed.has(o.url) && !isSearchPage(o.url) && o.fetchedAt)
      .map((o) => Date.parse(o.fetchedAt as string)).filter((t) => !Number.isNaN(t));
    return ts.length ? Math.max(...ts) : 0;
  };
  const rank = (row: Record<string, unknown>) =>
    (liked.has(row.id as string) ? 2 : 0) + (isNear([row.event_date as string | null, row.preorder_end_date as string | null], nowMs, 14) ? 1 : 0);
  const order = rows.map((row) => ({ row, rank: rank(row), seen: lastSeen(row) }))
    .sort((a, b) => b.rank - a.rank || a.seen - b.seen)
    .map((x) => x.row);

  const started = Date.now();
  const BUDGET_MS = 240_000; // 300s制限に対する安全余裕
  // アフィ販路が無いグッズ(=アニメイト限定/イベント/プライズ品で楽天・Yahoo!に無いことが多い)を
  // 毎日叩くのは無駄。既存アフィ販路の価格更新は毎日、未取得グッズのバックフィル再挑戦は週1(月曜UTC)だけ。
  // 手動で全件バックフィルしたいときは ?backfill=1 を付ける。
  const doBackfill = req.query.backfill === '1' || new Date().getUTCDay() === 1;
  let scanned = 0, backfilled = 0, updated = 0, detected = 0, raced = 0;

  for (const row of order) {
    if (Date.now() - started > BUDGET_MS) break;
    const title = ((row.title as string) || '').trim();
    if (!title) continue;
    // 読んだときの販路（書く直前に、ほかの経路が書き換えていないか比べる。下で中身を直接書き換えるので先に写す）
    const original = JSON.stringify(row.offers ?? null);
    const offers: OfferRow[] = Array.isArray(row.offers) ? [...(row.offers as OfferRow[])] : [];
    // 取り消された販路は配列に残したまま（編集履歴から「戻す」ため）、更新・代表選び・アフィ有無の
    // 判定からは外す。ここで除外しないと o.url が最新候補に張り替わり、URL基準の取り消しが外れる。
    const removed = removedByEvent.get(row.id as string) ?? EMPTY;
    const active = removed.size ? offers.filter((o) => !removed.has(o.url)) : offers;
    const hasAff = active.some(isAff);
    // 価格を再取得できる販路（楽天/Yahoo!/アニメイト本店）を1つでも持つなら毎日更新する。
    // 1つも無い＝限定/イベント/プライズ品で検索に出ないので、再挑戦はバックフィル日だけ（無駄打ち回避）。
    // 検索・一覧ページしか無いグッズ（Xのまとめが貼ったアニメイト検索リンク等）も「毎日」からは外す。
    // 商品が特定できないので毎日叩いても空振りする。バックフィル日には下の (1) で商品ページへの
    // 張り替えを試すので、アニメイトに商品が載れば週1で自己修復する。
    // 人が貼った・種類違いのリンク(pinned)は、Shopifyの公式通販などもURLで価格が取れるので毎日見る
    const refreshable = active.some((o) => !isSearchPage(o.url) && (o.pinned || isAff(o) || /アニメイト|楽天|Yahoo/.test(o.retailer ?? '')));
    if (!refreshable && !doBackfill) continue;
    scanned++;
    // works は多対一なので単一オブジェクト
    const workName = ((row.works as { name?: string } | null)?.name) || '';
    // 照合・検索はアニメイトの正式名（版の《ドキ★バグver.》入り）を基準にする（matchBaseTitle）
    const base = matchBaseTitle(title, active);
    const kw = searchKeyword(workName, searchableTitle(base));

    // 検索が空振りでも、人が貼ったリンク(pinned)はURLで価格を引けるので先へ進む
    const hasPinned = active.some((o) => o.pinned);
    // 商品名検索が要るのは、pinned でない販路の更新か、アフィ販路のバックフィル（週1）のときだけ。
    // 全部 pinned（Shopifyのシリーズなど）なら検索しない（楽天は1件5リクエスト＋待ち時間がかかる）
    const needSearch = active.some((o) => !o.pinned && !isSearchPage(o.url)) || (!hasAff && doBackfill);
    let cands: Candidate[] = [];
    if (needSearch) {
      try { cands = await searchCandidates(kw); } catch { if (!hasPinned) { await delay(300); continue; } }
    }
    if (!cands.length && !hasPinned) { await delay(300); continue; }

    const now = new Date().toISOString();
    let changed = false;
    // 値下げ・再入荷の検知用に「更新前」を控える。active の要素は下のループで直接書き換わるので、
    // ここで写しておかないと、更新後との比較ができない。前後の対応は URL で取り、張り替えた分は renamed で辿る
    const before = snapshot(active);
    const renamed = new Map<string, string>();

    // (1) 既存アフィ販路(楽天/Yahoo!)を最新化。同じ販路(できれば同じ店)で最もタイトル一致する候補に
    //     URL・店・価格・フラグを合わせる。候補は中古除外済みなので、過去に付いた中古URLの付け替え・
    //     失効URLの解消・価格とURLのズレ防止も兼ねる。
    for (const o of active) {
      // 人が貼った・差し替えたリンクは、商品名検索で別の商品に付け替えない（間違いを直したのに
      // 翌日また似た別商品へ戻されるのを防ぐ）。そのURLの商品の価格・在庫だけ取り直す。
      // 取れなかった日は前の値段を残す（「M/D時点」で古さは分かる）。
      // 在庫が読めなかったとき（undefined）は前の在庫を残す（分かっていた「在庫なし」を消すと再入荷が分からなくなる）
      if (o.pinned) {
        const hit = await lookupByUrl(o.url);
        if (hit) {
          applyLookup(o, hit, now);
          changed = true;
        }
        continue;
      }
      const rk = o.retailer || '';
      if (!rk) continue;
      // その販路の検索が生きているか（0件＝レート制限や一時エラーの可能性。後述の判定で使う）
      const sameRetailer = cands.filter((c) => rk.includes(c.retailer) || c.retailer.includes(rk));
      // 同じ販路でタイトルが近い候補（種類マーカーは見ない）。「その店にまだ在るか」の判定に使う。
      const loose = sameRetailer
        .map((c) => ({ c, s: scoreTitle(base, c.title) + (o.shop && c.shop === o.shop ? 0.5 : 0) }))
        .filter((x) => x.s >= 0.5)
        .sort((a, b) => b.s - a.s);
      // 種類違い(vol.2↔vol.3・①↔②)へURLを張り替えてしまわないよう投稿時と同じ照合をかける
      const match = loose.find((x) => !variantMismatch(base, x.c.title) && !verMismatch(base, x.c.title))?.c;
      if (match) {
        if (match.url !== o.url) renamed.set(match.url, o.url);
        o.url = match.url;
        o.affiliateUrl = match.url;
        if (match.shop) o.shop = match.shop;
        o.price = match.price;
        o.official = match.official;
        o.isSet = isSetTitle(match.title);
        o.inStock = match.inStock;
        o.stockLabel = match.stockLabel;
        o.fetchedAt = now;
        changed = true;
      } else if (!isSearchPage(o.url) && await lookupFallback(o, now)) {
        // 検索に出なかった商品は、URLで引き直す（楽天の検索は売り切れを返さないので、売り切れはここで「在庫なし」と分かる。
        // 検索の上位から外れただけの商品も、ここで値段が取れる）
        changed = true;
      } else if (sameRetailer.length > 0 && loose.length === 0 && o.inStock === true) {
        // その販路の検索結果から消えた＝売切れ・掲載終了の可能性。古い「在庫あり」を
        // 出し続けると嘘になるので不明(undefined)に戻す。翌日また見つかれば復活する。
        // 消してよい条件を厳しく2つ課している:
        //  ① sameRetailer > 0 … その販路の検索自体は生きている。0件だと楽天のレート制限(429→[])と
        //     区別が付かず、APIが詰まっただけで在庫表示が毎回削れていく（実際に45→38まで減った）
        //  ② loose = 0 … 商品自体が見当たらない。loose があるのに match が無い場合は
        //     種類マーカーの表記揺れ（②と2）で確定できないだけなので触らない
        // 消すのは「在庫あり」だけ。「在庫なし」は残す（URLで引けなかっただけで在庫なしの印を消すと、再入荷が分からなくなる）
        delete o.inStock;
        delete o.stockLabel;
        changed = true;
      }
    }

    // (2) アフィ販路が皆無なら高信頼候補をバックフィル（週1のバックフィル日のみ到達）
    if (!hasAff) {
      // 取り消し済みのURLも existing に含める（取り消したリンクをバックフィルで復活させない）
      const existing = new Set(offers.map((o) => o.url));
      for (const c of highConfidence(base, cands, workName)) {
        if (existing.has(c.url)) continue;
        offers.push({ retailer: c.retailer || '楽天', shop: c.shop || undefined, url: c.url, affiliateUrl: c.url, hasAffiliate: c.hasAffiliate, price: c.price, fetchedAt: now, official: c.official, isSet: isSetTitle(c.title), inStock: c.inStock, stockLabel: c.stockLabel, ...(c.label ? { label: c.label, pinned: true } : {}) });
        changed = true; backfilled++;
      }
    }

    if (changed) {
      // 読んでから今までに、ほかの経路（10分おきのボット・節目の取り直し）が書き換えていたら書かない。
      // その経路がもう変化を記録しているので、ここで書くと同じ変化を2回記録してしまう（次の回にまた見る）
      if (!(await offersUnchanged(db, row.id as string, original))) { raced++; await delay(needSearch ? 900 : 200); continue; }
      // バックフィルで push した分も含めるため、取り消し分を除いた実効値をここで取り直す。
      const live = removed.size ? offers.filter((o) => !removed.has(o.url)) : offers;
      const newPrice = representativePrice(live, (row.price as number | null) ?? null, removed.size > 0);
      const { error: upErr } = await db.from('events').update({ offers, price: newPrice }).eq('id', row.id);
      if (!upErr) {
        updated++;
        detected += (await recordChanges(db, row.id as string, before, live, { renamed }).catch(() => [])).length;
      }
    }
    // 楽天は1件あたり5リクエスト（全体＋公式店4）投げるので、間隔を詰めると429で0件が返る。
    // 0件は「掲載終了」と見分けが付かないため、レート制限は精度に直結する。
    await delay(needSearch ? 900 : 200);
  }

  // ためた値下げ・再入荷を送る（朝8時の回。再入荷は送り、値下げは12時・19時の枠まで待つ。_pricewatch.ts）。
  // 送り先の取得に失敗したら応答に出す（Vercelのログで気づけるように）
  const push = await flushPriceAlerts(db).catch((e: unknown) => ({ error: String(e) }));

  return res.status(200).json({ doBackfill, promoted: promoted.moved, repriced, scanned, backfilled, updated, detected, raced, push, total: rows.length, tookMs: Date.now() - started });
}

/** 検索に出なかった販路を URL で引き直す。取れたら値段・在庫を入れて true。取れなかったら（429・タイムアウトなど）何もしない */
async function lookupFallback(o: OfferRow, now: string): Promise<boolean> {
  const hit = await lookupByUrl(o.url).catch(() => null);
  // 楽天は約1秒に1回（直前の検索と続けて叩かない）
  await delay(/rakuten/.test(o.url) ? 1100 : 300);
  if (!hit) return false;
  applyLookup(o, hit, now);
  return true;
}

// 店への機械的なアクセスの間隔を守る（アニメイトは約20分に1回。_pace.ts）。
// 鍵の確認と設定の不足は run の中で返す（ここでは DB に繋げるときだけ包む）
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return run(req, res, null);
  const db = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  return runBotPaced(db, () => run(req, res, db));
}
