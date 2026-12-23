// 公式の X のポストの埋め込み（2026-12-17 柴野「公式ポストは出していい」）。画像は提携先と利用者の写真だけ、の例外。
// 条件: 公式と確かめたアカウントのポストだけ・利用者が押したときだけ読み込む・X の部品がそのまま出す（切らない・写さない）。
// まとめアカウントも情報元に混ざっているので、URL の名前がこの一覧にあるものだけを通す（/i/status/… は誰のポストか分からないので通さない）。
// 足すときは、X のプロフィールか作品の公式サイトからのリンクで公式と確かめてから
const OFFICIAL = new Set([
  'jump_j_books',     // JUMP j BOOKS編集部
  'anime_shingeki',   // 「進撃の巨人」公式アカウント
  '819_hinagarasu',   // 【公式】ヒナガラス（ハイキュー!!）
]);

/** 公式のポストなら、その番号。違えば null */
export function officialPostId(url?: string | null): string | null {
  const m = url?.match(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w+)\/status\/(\d+)/i);
  return m && OFFICIAL.has(m[1].toLowerCase()) ? m[2] : null;
}

type Widgets = { createTweet(id: string, el: HTMLElement, o: Record<string, unknown>): Promise<HTMLElement | undefined> };
type Twttr = { widgets?: Widgets; ready?: (f: (t: { widgets: Widgets }) => void) => void };
const SRC = 'https://platform.twitter.com/widgets.js';
let loading: Promise<Widgets> | null = null;

/** X の部品を読む。失敗したら、次に押したときにもう一度読む */
function loadWidgets(): Promise<Widgets> {
  return (loading ??= new Promise<Widgets>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SRC; s.async = true;
    s.onerror = () => { s.remove(); reject(new Error('widgets.js')); };
    s.onload = () => {
      const t = (window as unknown as { twttr?: Twttr }).twttr;
      if (t?.widgets?.createTweet) resolve(t.widgets);
      else if (t?.ready) t.ready((x) => resolve(x.widgets));
      else reject(new Error('widgets.js'));
    };
    document.head.appendChild(s);
  }).catch((e) => { loading = null; throw e; }));
}

/** ポストを el の中に出す。出せなければ投げる（消されたポスト・通信の失敗・12秒で出ない） */
export async function embedPost(id: string, el: HTMLElement, dark: boolean): Promise<void> {
  const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 12_000));
  const made = await Promise.race([
    loadWidgets().then((w) => w.createTweet(id, el, { dnt: true, lang: 'ja', theme: dark ? 'dark' : 'light', align: 'center', conversation: 'none' })), late]);
  if (!made) throw new Error('not found');
}
