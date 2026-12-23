// AI が書いている途中の JSON から、読めた分だけ取り出す（投稿画面で、予定のカードができていく様子を見せる。2026-12-16）。
// ほかの部品を読み込まない（試しやすいように）。

/** AI が読んでいる途中の予定（読めた分だけ入っている）。投稿画面で、カードができていく様子を見せるのに使う */
export type PartialEvent = {
  title?: string; work?: string; date?: string; dateLabel?: string; endDate?: string; time?: string;
  price?: number; prefecture?: string; locationDetail?: string; category?: string;
  isOrderMade?: boolean; preorderStart?: string; preorderEnd?: string; memo?: string;
};
/** stage: post = ポストを取りに行っている ／ ai = AI が書いている */
export type ParseProgress = { image: string | null; events: PartialEvent[]; stage: 'post' | 'ai' };

const unq = (v: string): string => { try { return JSON.parse(`"${v.replace(/\\$/, '')}"`) as string; } catch { return v.replace(/\\(.)/g, '$1'); } };

/** 書きかけの JSON（AI が書いている途中）から、読めた分だけ取り出す。
 *  名前・メモ・場所は書きかけでも出す（文字が打たれていくように見せる）。日付や値段は書き終わったものだけ */
export function partialEvents(text: string): PartialEvent[] {
  // いちばん外の { … } ごとに切る（閉じていない最後の1つも含める）
  const objs: string[] = [];
  let depth = 0, inStr = false, esc = false, start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') { if (depth === 0) start = i; depth++; }
    else if (c === '}') { depth--; if (depth === 0 && start >= 0) { objs.push(text.slice(start, i + 1)); start = -1; } }
  }
  if (depth > 0 && start >= 0) objs.push(text.slice(start));
  return objs.map((raw) => {
    // 中の回（schedules）にも time などがあるので、その手前まで
    const o = raw.split(/"schedules"\s*:/)[0];
    const str = (k: string, partial = false): string | undefined => {
      const m = o.match(new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)("?)`));
      if (!m || (!m[2] && !partial) || !m[1]) return undefined;
      return unq(m[1]);
    };
    const price = o.match(/"price"\s*:\s*(\d+)\s*[,}]/)?.[1];
    const cats = o.match(/"categories"\s*:\s*\[([^\]]*)\]/)?.[1]?.match(/"([^"]+)"/)?.[1];
    return {
      title: str('title', true), work: str('work'), date: str('date'), dateLabel: str('dateLabel'), endDate: str('endDate'), time: str('time'),
      ...(price ? { price: Number(price) } : {}), prefecture: str('prefecture'), locationDetail: str('locationDetail', true),
      category: cats ?? str('category'), ...(/"isOrderMade"\s*:\s*true/.test(o) ? { isOrderMade: true } : {}),
      preorderStart: str('preorderStart'), preorderEnd: str('preorderEnd'), memo: str('memo', true),
    };
  });
}
