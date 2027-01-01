import type { SupabaseClient } from '@supabase/supabase-js';

// 購入リンクのクリック（buy_click_logs）を、ダッシュボードの「購入リンクの内訳」のために数える。
// 1行ずつは返さない（利用者の id を画面に渡さない）。期間は画面側で切り替えるので、日ごとに数えて渡す

export type ClickAsp = 'a8' | 'vc' | 'rakuten' | 'other' | 'none';
export type ClickRow = { day: string; asp: ClickAsp; shop: string; source: string; value: number };
export type TapRow = { day: string; path: string; value: number };

const PAGE_SIZE = 1000;
/** お店はまだ開かないが、買いに行く途中で押した物（screen_views）。クリックの合計には入れない */
const TAP_PATHS = ['/board/shop', '/item/stay'];

export function aspOf(domain: string | null, hasAffiliate: boolean | null): ClickAsp {
  if (domain === 'px.a8.net') return 'a8';
  if (domain === 'ck.jp.ap.valuecommerce.com') return 'vc';
  if (domain === 'hb.afl.rakuten.co.jp') return 'rakuten';
  return hasAffiliate ? 'other' : 'none';
}

const jstDay = (at: string) => new Date(Date.parse(at) + 9 * 3600_000).toISOString().slice(0, 10);

/** 運営（ownerIds）の分は外す。途中で読めなければ null（途中までの数を合計に見せない） */
export async function clickTallies(client: SupabaseClient, ownerIds: Set<string>): Promise<{ clicks: ClickRow[]; taps: TapRow[] } | null> {
  const clicks = new Map<string, ClickRow>();
  for (let from = 0; ; from += PAGE_SIZE) {
    // 同じ時刻の行がページの境で抜けないよう、id まで並べる
    const { data, error } = await client
      .from('buy_click_logs')
      .select('created_at, user_id, domain, retailer, has_affiliate, source')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) return null;
    for (const r of data ?? []) {
      if (ownerIds.has(String(r.user_id))) continue;
      const day = jstDay(r.created_at);
      const asp = aspOf(r.domain, r.has_affiliate);
      const shop = r.retailer || String(r.domain ?? '').replace(/^www\./, '') || '—';
      const source = r.source || '—';
      const k = JSON.stringify([day, asp, shop, source]);
      const row = clicks.get(k) ?? { day, asp, shop, source, value: 0 };
      row.value++;
      clicks.set(k, row);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }

  const taps = new Map<string, TapRow>();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('screen_views')
      .select('created_at, user_id, path')
      .in('path', TAP_PATHS)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) return null;
    for (const r of data ?? []) {
      if (ownerIds.has(String(r.user_id))) continue;
      const day = jstDay(r.created_at);
      const k = `${day}|${r.path}`;
      const row = taps.get(k) ?? { day, path: r.path, value: 0 };
      row.value++;
      taps.set(k, row);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  return { clicks: [...clicks.values()], taps: [...taps.values()] };
}
