/** 何人目かの点（ホームとロード画面の誕生日のパネル） */
export default function TurnDots({ count, at, color = 'var(--label-primary)', size = 6 }: { count: number; at: number; color?: string; size?: number }) {
  return (
    <span aria-hidden className="inline-flex items-center" style={{ gap: size }}>
      {Array.from({ length: count }, (_, k) => (
        <span key={k} className="rounded-full" style={{ width: size, height: size, backgroundColor: color, opacity: k === at ? 1 : 0.28, transition: 'opacity 0.2s' }} />
      ))}
    </span>
  );
}
