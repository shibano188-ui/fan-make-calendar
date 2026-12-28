// 画像のない誕生日の予定に出す絵（2026-12-03 柴野「B（チョコプレート）でありだけど FanHive の雰囲気に寄せたい・Happy Birthday に」）。
// 斜め前から見たケーキに、はちみつ色のグレーズと名前入りのチョコのプレート。地は作品の色（ホームの作品の丸と同じ）。
// 試作: Obsidian Projects/fanhive-birthday-mock/placeholder-b.html

const EDGE = (x: number) => 62 + 9 * Math.sqrt(Math.max(0, 1 - ((x - 50) / 30) ** 2));
const DRIPS = ([[24, 6], [31, 11], [38, 5], [45, 13], [53, 7], [60, 12], [67, 5], [74, 9]] as const).map(([x, len]) => {
  const y = EDGE(x) - 1, w = 3.1;
  return `M${x - w} ${y} L${x - w} ${y + len} A${w} ${w} 0 0 0 ${x + w} ${y + len} L${x + w} ${y} Z`;
}).join(' ');

/** 名前の長さで文字を小さくする（英字は半分の幅で数える） */
function nameSize(name: string): number {
  const len = [...name].reduce((s, ch) => s + (/[\x20-\x7e]/.test(ch) ? 0.56 : 1), 0);
  return Math.min(10.5, 44 / Math.max(3, len));
}

export default function BirthdayArt({ name, color = '#d23f86', className, bare }: {
  name: string; color?: string; className?: string;
  /** 地の色を敷かない（ホームとロード画面のパネル。パネルの側に作品の色を薄く敷くので） */
  bare?: boolean;
}) {
  const ns = nameSize(name);
  const h = ns + 17;
  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label={`${name}の誕生日`} preserveAspectRatio="xMidYMid slice">
      {!bare && <rect width="100" height="100" fill={color} />}
      <ellipse cx="50" cy="90" rx="38" ry="6" fill="rgba(0,0,0,.16)" />
      <path d="M20 62 L20 84 A30 8 0 0 0 80 84 L80 62 Z" fill="#F6E3BE" />
      <path d="M20 74 A30 8 0 0 0 80 74 L80 77 A30 8 0 0 1 20 77 Z" fill="#E9C98F" />
      <g fill="#FBBF00"><ellipse cx="50" cy="62" rx="30" ry="9" /><path d={DRIPS} /></g>
      <ellipse cx="50" cy="61" rx="27" ry="7.2" fill="#FFCF2E" />
      <ellipse cx="38" cy="59.5" rx="7" ry="1.6" fill="#fff" opacity=".55" />
      <g transform="translate(0 -8) rotate(-4 50 40)">
        <rect x="20" y="22" width="60" height={h} rx={h / 2} fill="#3B2116" />
        <rect x="21.5" y="23" width="57" height={h - 2.5} rx={(h - 2.5) / 2} fill="#5A3220" />
        <text x="50" y="31.5" textAnchor="middle" fontFamily="Outfit, ui-rounded, sans-serif" fontWeight={800} fontSize="6" fill="#FFD25A" letterSpacing=".25">Happy Birthday</text>
        <text x="50" y={33.5 + ns} textAnchor="middle" fontFamily='"Hiragino Sans", "Noto Sans JP", sans-serif' fontWeight={900} fontSize={ns} fill="#FFF8EC">{name}</text>
      </g>
      <g transform="translate(71 47)">
        <rect x="-1.9" y="0" width="3.8" height="16" rx="1.2" fill="#fff" />
        <path d="M-1.9 3 L1.9 1 L1.9 3 L-1.9 5Z M-1.9 8 L1.9 6 L1.9 8 L-1.9 10Z M-1.9 13 L1.9 11 L1.9 13 L-1.9 15Z" fill={color} />
        <path d="M0 -8 C3 -4 3 -1.5 0 -.5 C-3 -1.5 -3 -4 0 -8 Z" fill="#FF8A2B" />
        <path d="M0 -4.6 C1.3 -3 1.3 -1.6 0 -1.1 C-1.3 -1.6 -1.3 -3 0 -4.6 Z" fill="#FFE27A" />
      </g>
    </svg>
  );
}
