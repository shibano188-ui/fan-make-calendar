// 体験ページ（guide/app.html）の localStorage・sessionStorage を、メモリだけのものに置き換える。
// **ほかの import より先に読むこと**（main.tsx の1行目）。読み込み時に置き換える。
//
// なぜ要るか: 体験ページは fanhive.jp の中にあるので、localStorage はアプリの Web 版と共有される。
// アプリの部品が書く印（見た・非表示・フォローなど）が、Web 版を使っている人の端末に残らないようにする。
// ページを閉じれば消える。

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number { return this.map.size; }
  clear(): void { this.map.clear(); }
  getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key)! : null; }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string): void { this.map.delete(key); }
  setItem(key: string, value: string): void { this.map.set(key, String(value)); }
}

/** 置き換えられたか（?debug=1 の確認用） */
export const storageShim = { local: false, session: false, error: '' };

try {
  const local = new MemoryStorage();
  const session = new MemoryStorage();
  Object.defineProperty(window, 'localStorage', { value: local, configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: session, configurable: true });
  storageShim.local = window.localStorage === local;
  storageShim.session = window.sessionStorage === session;
} catch (e) {
  storageShim.error = String(e);
}
