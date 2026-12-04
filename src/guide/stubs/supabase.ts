// 体験ページ（guide）のビルドでだけ、src/lib/supabase.ts の代わりに入るダミー（vite.guide.config.ts）。
// 体験ページはログイン・Supabase にはつながない。アプリの部品の奥から呼ばれても通信せず、空の結果を返す。
//   supabase.from('x').select().eq(...)            → await すると { data: null, error }
//   supabase.auth.getSession() / channel().on() …  → どこまでつないでも同じ
// 呼ばれた回数は blockedCalls に数える（?debug=1 の確認用）。

const RESULT = Object.freeze({
  data: null,
  error: { message: 'guide: supabase is disabled', code: 'guide' },
  count: null,
  status: 0,
  statusText: '',
});

export const blocked = { calls: 0, last: '' };

function chain(path: string): unknown {
  const target = function () { /* 呼ばれても何もしない */ };
  return new Proxy(target, {
    get(_t, key) {
      if (key === 'then') {
        return (ok?: (v: unknown) => unknown, ng?: (e: unknown) => unknown) => {
          blocked.calls++;
          blocked.last = path;
          return Promise.resolve(RESULT).then(ok, ng);
        };
      }
      if (typeof key === 'symbol') return undefined;
      return chain(`${path}.${key}`);
    },
    apply() {
      return chain(`${path}()`);
    },
  });
}

export const supabase = chain('supabase');
