// スタンプを押したときの演出（2026-12-03 柴野「めでたいことなのでド派手にしてもいい」）。
// 画像の上で、押したスタンプ（文字の絵）が大きく弾けて、紙吹雪が四方に飛ぶ。1.3秒で消える。動きを減らす設定のときは言葉だけ出す

const COLORS = ['#FBBF00', '#FFD25A', '#d23f86', '#FF8A2B', '#ffffff', '#5BC0EB'];
const N = 36;

// 紙吹雪の飛び方は毎回同じでよい（押すたびに作り直すとちらつくため、先に決めておく）
const PIECES = Array.from({ length: N }, (_, i) => {
  const a = (i / N) * Math.PI * 2 + (i % 3) * 0.35;
  const dist = 140 + ((i * 37) % 110);
  return {
    dx: Math.cos(a) * dist, dy: Math.sin(a) * dist - 40, r: ((i * 73) % 540) - 270,
    w: 10 + (i % 3) * 4, h: i % 2 ? 16 : 10, round: i % 4 === 0, delay: (i % 5) * 18,
  };
});

export default function StampBurst({ label, image, color }: { label: string; image: string; color?: string }) {
  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden flex items-center justify-center" aria-hidden>
      <style>{`
        @keyframes sb-pop { 0% { transform: scale(.2) rotate(-12deg); opacity: 0 } 18% { transform: scale(1.18) rotate(-4deg); opacity: 1 }
          32% { transform: scale(.96) rotate(-4deg) } 75% { transform: scale(1) rotate(-4deg); opacity: 1 } 100% { transform: scale(1.06) rotate(-4deg); opacity: 0 } }
        @keyframes sb-fly { 0% { transform: translate(0,0) rotate(0); opacity: 1 }
          100% { transform: translate(var(--dx), calc(var(--dy) + 140px)) rotate(var(--r)); opacity: 0 } }
        @keyframes sb-ring { 0% { transform: scale(.3); opacity: .9 } 100% { transform: scale(2.4); opacity: 0 } }
        @media (prefers-reduced-motion: reduce) { .sb-piece, .sb-ring { display: none } }
      `}</style>
      <span className="sb-ring absolute w-40 h-40 rounded-full" style={{ border: `6px solid ${color ?? '#FBBF00'}`, animation: 'sb-ring .7s ease-out forwards' }} />
      {PIECES.map((p, i) => (
        <span key={i} className="sb-piece absolute"
          style={{
            width: p.w, height: p.h, borderRadius: p.round ? 999 : 2, backgroundColor: i % 6 === 2 && color ? color : COLORS[i % COLORS.length],
            ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, ['--r' as string]: `${p.r}deg`,
            animation: `sb-fly 1.25s cubic-bezier(.15,.6,.35,1) ${p.delay}ms forwards`, boxShadow: '0 1px 2px rgba(0,0,0,.25)',
          }} />
      ))}
      <img src={image} alt={label} className="relative w-44 h-44"
        style={{ filter: 'drop-shadow(0 0 0 #fff) drop-shadow(3px 0 0 #fff) drop-shadow(-3px 0 0 #fff) drop-shadow(0 3px 0 #fff) drop-shadow(0 -3px 0 #fff) drop-shadow(0 8px 14px rgba(0,0,0,.35))',
          animation: 'sb-pop 1.3s cubic-bezier(.2,.9,.3,1.2) forwards' }} />
    </div>
  );
}
