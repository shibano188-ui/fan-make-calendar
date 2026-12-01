// 広告（アフィリエイト）の購入リンクがある画面に出す「PR」の印。
// A8 の広告主（あみあみ）に「PR表記が確認できない」として提携を解除された（2026-12-08）。
// 購入リンクの横の「広告を含みます」はタブの中にあって開くまで見えないので、ページを開いてすぐ見える所にも出す。
export default function PrBadge({ className = '' }: { className?: string }) {
  return (
    <span className={`flex-shrink-0 inline-flex items-center h-[18px] px-1.5 rounded text-[10px] font-bold leading-none text-label-secondary ${className}`}
      style={{ boxShadow: 'inset 0 0 0 1px var(--border-default)' }} aria-label="広告を含みます">PR</span>
  );
}
