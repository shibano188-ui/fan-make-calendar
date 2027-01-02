/** 読めなかった時（控えも無い時）に、0件の文の代わりに出す。おまかせと同じ言葉と形 */
export default function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div data-load-failed className="text-center py-16">
      <button onClick={onRetry} className="pressable tap-h44 inline-flex items-center px-4 py-2 rounded-full text-[15px] font-bold" style={{ backgroundColor: 'var(--fill-tertiary)' }}>もう一度読み込む</button>
    </div>
  );
}
