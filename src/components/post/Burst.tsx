/** ♡ のまわりにはじける粒 */
export default function Burst() {
  const n = 8;
  return (
    <span aria-hidden className="absolute left-1/2 top-1/2 pointer-events-none">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return (
          <span key={i} className="absolute w-[6px] h-[6px] rounded-full"
            style={{
              backgroundColor: i % 2 ? 'var(--accent-color)' : '#ffd34d',
              ['--ptx' as string]: `${Math.cos(a) * 26}px`, ['--pty' as string]: `${Math.sin(a) * 26}px`,
              animation: 'particleBurst 0.6s ease-out both',
            }} />
        );
      })}
    </span>
  );
}
