import { useEffect, useState } from 'react';

/** 何人かいるときに、ms ごとに次の人へ回す。1人なら動かさない */
export function useTurns(count: number, ms: number): number {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (count < 2) return;
    const t = setInterval(() => setI((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [count, ms]);
  return count ? i % count : 0;
}
