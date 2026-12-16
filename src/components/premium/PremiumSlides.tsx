import { useEffect, useRef, useState } from 'react';
import { BANNER_ADS } from '../../lib/ads';
import { useNavigate } from 'react-router-dom';
import { haptic } from '../../lib/haptics';

// 課金の案内の本体（2026-11-26 柴野「文字だけで説明していて、文字が多すぎる。オンボーディングの最後に急に出ると読む気が失せる」）。
// 1枚に一言だけ。何が起きるかは絵の動きで見せる。自動で送り、指でも払える。
// 動きは index.css の pw*。動きを減らす設定なら止まった絵になる（それでも一枚で分かる絵にしてある）。

const HONEY = '#FBC000';
const INK = '#2B2B2B';
const COLORS = ['#FF6B6B', '#4FC3F7', '#81C784', '#FFB74D', '#BA68C8', '#F06292', '#4DB6AC', '#7986CB', '#9CCC65'];
const AUTO_MS = 2600;

function hex(cx: number, cy: number, r: number): string {
  const h = r * 0.866;
  return [[cx - r, cy], [cx - r / 2, cy - h], [cx + r / 2, cy - h], [cx + r, cy], [cx + r / 2, cy + h], [cx - r / 2, cy + h]]
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

/** 0. おまかせ登録（2026-12-16）: 条件のボタンに合う予定だけがカレンダーへ飛んで入り、合わない予定は薄くなる */
function AutoAddArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      {[['アクスタ', 22], ['受注', 106]].map(([t, x]) => {
        const w = (t as string).length * 15 + 26;
        return (
          <g key={t as string}>
            <rect x={x as number} y="14" width={w} height="30" rx="15" fill={HONEY} stroke={INK} strokeWidth="2" />
            <text x={(x as number) + w / 2} y="34" textAnchor="middle" fontSize="13" fontWeight="800" fill={INK}>{t}</text>
          </g>
        );
      })}
      <rect x="178" y="54" width="124" height="146" rx="14" fill="var(--bg-primary)" stroke="var(--label-primary)" strokeWidth="3" />
      {Array.from({ length: 9 }, (_, i) => (
        <rect key={i} x={192 + (i % 3) * 34} y={72 + Math.floor(i / 3) * 40} width="28" height="30" rx="5" fill="var(--fill-tertiary)" />
      ))}
      {[[1, 0, 0], [0, 2, 0.5]].map(([c, r, d], i) => (
        <rect key={i} x={192 + c * 34} y={72 + r * 40} width="28" height="30" rx="5" fill={HONEY} style={{ animation: `pwNew 2.6s ${d}s ease-in-out infinite` }} />
      ))}
      {[[62, true, 0], [110, false, 0], [158, true, 0.5]].map(([y, hit, d], i) => (
        <g key={i} style={{ animation: hit ? `pwSend 2.6s ${d}s ease-in-out infinite` : 'pwOld 2.6s ease-in-out infinite' }}>
          <rect x="22" y={y as number} width="92" height="36" rx="9" fill={hit ? HONEY : 'var(--bg-secondary)'} stroke={hit ? INK : 'var(--separator)'} strokeWidth={hit ? 2.5 : 1.5} />
          <rect x="32" y={(y as number) + 9} width="54" height="7" rx="3.5" fill={hit ? INK : 'var(--label-primary)'} opacity={hit ? 1 : 0.5} />
          <rect x="32" y={(y as number) + 21} width="36" height="7" rx="3.5" fill={hit ? INK : 'var(--label-primary)'} opacity={hit ? 0.4 : 0.25} />
        </g>
      ))}
    </svg>
  );
}

/** 1. フォロー無制限: 作品の六角形が次々に増えていく */
function FollowArt() {
  const cells: [number, number][] = [];
  for (let c = 0; c < 6; c++) for (let r = 0; r < 3; r++) cells.push([60 + c * 40, 62 + r * 46 + (c % 2) * 23]);
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      {cells.map(([x, y], i) => (
        <polygon key={i} points={hex(x, y, 24)} fill={COLORS[i % COLORS.length]} stroke="var(--bg-primary)" strokeWidth="3"
          style={{ animation: `pwPop 2.6s ${(i * 0.09).toFixed(2)}s both infinite`, transformBox: 'fill-box', transformOrigin: 'center' }} />
      ))}
    </svg>
  );
}

/** 2. 広告なし: スマホの上の広告の帯が外れて飛んでいく（実際の広告は画面の上。2026-12-17 に下から直した） */
function NoAdsArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      <rect x="110" y="14" width="100" height="192" rx="16" fill="var(--bg-primary)" stroke="var(--label-primary)" strokeWidth="3" />
      {[0, 1, 2, 3].map((i) => <rect key={i} x="124" y={62 + i * 34} width="72" height="26" rx="5" fill={COLORS[i + 1]} />)}
      <g style={{ animation: 'pwFlyAway 2.6s ease-in-out infinite' }}>
        <rect x="120" y="28" width="80" height="22" rx="4" fill="var(--fill-tertiary)" stroke="var(--label-primary)" strokeWidth="2" />
        <text x="160" y="44" textAnchor="middle" fontSize="13" fontWeight="800" fill="var(--label-primary)" opacity="0.55">AD</text>
      </g>
    </svg>
  );
}

/** 3. 受付開始の瞬間に知らせる: 画面の上から知らせが降りてきて、ベルが揺れる */
function AlertArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      <rect x="90" y="12" width="140" height="196" rx="20" fill="var(--bg-secondary)" stroke="var(--label-primary)" strokeWidth="3" />
      <text x="160" y="72" textAnchor="middle" fontSize="34" fontWeight="800" fill="var(--label-primary)" fontFamily="Outfit, sans-serif">10:00</text>
      <g style={{ animation: 'pwDrop 2.6s cubic-bezier(.2,.9,.3,1.2) infinite' }}>
        <rect x="100" y="92" width="120" height="44" rx="12" fill="var(--bg-primary)" stroke="var(--separator)" strokeWidth="1.5" />
        <rect x="108" y="100" width="28" height="28" rx="7" fill={HONEY} />
        <rect x="142" y="104" width="66" height="7" rx="3.5" fill="var(--label-primary)" opacity="0.8" />
        <rect x="142" y="117" width="46" height="7" rx="3.5" fill="var(--label-primary)" opacity="0.35" />
      </g>
      <g style={{ animation: 'pwRing 2.6s ease-in-out infinite', transformBox: 'fill-box', transformOrigin: '50% 10%' }}>
        <path d="M262 64 q0 -22 -20 -26 q-20 4 -20 26 v18 l-8 10 h56 l-8 -10 z" fill={HONEY} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" transform="translate(-6 0)" />
        <circle cx="236" cy="98" r="6" fill={INK} />
      </g>
    </svg>
  );
}

/** 4. 値下げ・再入荷: 値札の数字が下がる */
function PriceArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      <g transform="rotate(-8 160 110)">
        <path d="M70 70 h150 l40 40 l-40 40 h-150 z" fill={HONEY} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <circle cx="222" cy="110" r="8" fill="var(--bg-primary)" stroke={INK} strokeWidth="2.5" />
        <g style={{ animation: 'pwOld 2.6s ease-in-out infinite' }}>
          <text x="140" y="100" textAnchor="middle" fontSize="24" fontWeight="800" fill={INK} fontFamily="Outfit, sans-serif">¥3,300</text>
          <line x1="96" y1="92" x2="184" y2="92" stroke="#e5484d" strokeWidth="4" strokeLinecap="round" style={{ animation: 'pwStrike 2.6s ease-in-out infinite', transformBox: 'fill-box', transformOrigin: 'left' }} />
        </g>
        <text x="140" y="136" textAnchor="middle" fontSize="32" fontWeight="800" fill="#e5484d" fontFamily="Outfit, sans-serif"
          style={{ animation: 'pwNew 2.6s ease-in-out infinite' }}>¥2,480</text>
      </g>
    </svg>
  );
}

/** 5. 新着をすぐ: 作品の丸に新着の輪が付き、NEW が出る */
function NewArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      {[0, 1, 2].map((i) => {
        const cx = 90 + i * 70;
        return (
          <g key={i}>
            <circle cx={cx} cy="100" r="30" fill="none" stroke={i === 1 ? '#e5484d' : 'var(--fill-secondary)'} strokeWidth="5"
              style={i === 1 ? { animation: 'pwRingIn 2.6s ease-out infinite', transformBox: 'fill-box', transformOrigin: 'center' } : undefined} />
            <circle cx={cx} cy="100" r="23" fill={COLORS[i * 2 + 1]} />
            <rect x={cx - 20} y="146" width="40" height="7" rx="3.5" fill="var(--label-primary)" opacity="0.3" />
          </g>
        );
      })}
      <g style={{ animation: 'pwNew 2.6s ease-in-out infinite' }}>
        <rect x="170" y="56" width="46" height="22" rx="11" fill="#e5484d" />
        <text x="193" y="72" textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff" fontFamily="Outfit, sans-serif">NEW</text>
      </g>
    </svg>
  );
}

/** 6. いつものカレンダーに自動で: 予定のカードがカレンダーのマスへ飛んでいく */
function SyncArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      <rect x="150" y="40" width="140" height="150" rx="14" fill="var(--bg-primary)" stroke="var(--label-primary)" strokeWidth="3" />
      <rect x="150" y="40" width="140" height="30" rx="14" fill="#e5484d" />
      <rect x="150" y="56" width="140" height="14" fill="#e5484d" />
      {Array.from({ length: 12 }, (_, i) => (
        <rect key={i} x={162 + (i % 4) * 30} y={82 + Math.floor(i / 4) * 34} width="24" height="26" rx="4" fill="var(--fill-tertiary)" />
      ))}
      <rect x="222" y="116" width="24" height="26" rx="4" fill={HONEY} style={{ animation: 'pwNew 2.6s ease-in-out infinite' }} />
      <g style={{ animation: 'pwSend 2.6s ease-in-out infinite' }}>
        <rect x="28" y="96" width="84" height="40" rx="9" fill={HONEY} stroke={INK} strokeWidth="2.5" />
        <rect x="38" y="106" width="50" height="7" rx="3.5" fill={INK} />
        <rect x="38" y="119" width="34" height="7" rx="3.5" fill={INK} opacity="0.4" />
      </g>
    </svg>
  );
}

/** 7. 推しのテーマを好きなだけ保存（保存は無制限・作れるのは1日20回なので「作り放題」「生成し放題」とは書かない）: 言葉の吹き出しから、スマホの見た目が次々に変わる */
function ThemeArt() {
  const sw = ['#FFB74D', '#4FC3F7', '#BA68C8', '#81C784'];
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      {/* 言葉の例を吹き出しで（2026-11-26 柴野「いくつか例を吹き出しに」） */}
      {[['推しの色で', 18, 30], ['レトロゲーム風', 6, 86], ['パステルでかわいく', 18, 142]].map(([t, x, y], i) => {
        const w = (t as string).length * 13 + 22;
        return (
          <g key={t as string} style={{ animation: `pwNew 2.6s ${(i * 0.25).toFixed(2)}s ease-out both`, }}>
            <rect x={x as number} y={y as number} width={w} height="34" rx="12" fill="var(--bg-primary)" stroke="var(--label-primary)" strokeWidth="2" />
            <text x={(x as number) + w / 2} y={(y as number) + 22} textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--label-primary)">{t}</text>
          </g>
        );
      })}
      <text x="176" y="126" fontSize="20" fill={HONEY} style={{ animation: 'pwRing 2.6s ease-in-out infinite', transformBox: 'fill-box', transformOrigin: 'center' }}>✦</text>
      {sw.map((c, i) => (
        // 傾きは外の g、出てくる動きは中の rect に分ける（同じ要素に付けると CSS の動きが傾きを上書きする）
        <g key={i} transform={`rotate(${(i - 1.5) * 9} 236 240)`}>
          <rect x="204" y="52" width="64" height="130" rx="14" fill={c} stroke="var(--bg-primary)" strokeWidth="3"
            style={{ animation: `pwPop 2.6s ${(0.3 + i * 0.12).toFixed(2)}s both infinite`, transformBox: 'fill-box', transformOrigin: 'bottom' }} />
          <rect x="214" y="70" width="44" height="8" rx="4" fill="#fff" opacity="0.7" />
          <rect x="214" y="86" width="30" height="8" rx="4" fill="#fff" opacity="0.5" />
        </g>
      ))}
    </svg>
  );
}

/** 8. カレンダーを自分好みに（並び替え・背景画像・文字色・予定の色とアイコン）: 背景が敷かれ、予定の丸に色とアイコンが付く */
function LookArt() {
  const marks: [number, number, string, string][] = [[1, 0, '#4FC3F7', '★'], [4, 1, '#F06292', '♥'], [2, 2, '#81C784', '♪']];
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      <defs>
        <linearGradient id="pwLookBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#BA68C8" /><stop offset="1" stopColor="#4FC3F7" />
        </linearGradient>
        <clipPath id="pwLookClip"><rect x="80" y="14" width="160" height="192" rx="18" /></clipPath>
      </defs>
      <rect x="80" y="14" width="160" height="192" rx="18" fill="var(--bg-primary)" />
      <g clipPath="url(#pwLookClip)" style={{ animation: 'pwNew 2.6s ease-in-out infinite' }}>
        <rect x="80" y="14" width="160" height="192" fill="url(#pwLookBg)" opacity="0.55" />
        <circle cx="210" cy="60" r="40" fill="#fff" opacity="0.25" />
        <circle cx="110" cy="180" r="50" fill="#fff" opacity="0.18" />
      </g>
      {Array.from({ length: 15 }, (_, i) => (
        <rect key={i} x={96 + (i % 5) * 26} y={52 + Math.floor(i / 5) * 46} width="20" height="20" rx="5" fill="var(--bg-primary)" opacity="0.8" />
      ))}
      {marks.map(([c, r, color, m], i) => (
        <g key={i} style={{ animation: `pwPop 2.6s ${(0.9 + i * 0.15).toFixed(2)}s both infinite`, transformBox: 'fill-box', transformOrigin: 'center' }}>
          <circle cx={106 + c * 26} cy={62 + r * 46} r="13" fill={color} stroke="var(--bg-primary)" strokeWidth="2" />
          <text x={106 + c * 26} y={67 + r * 46} textAnchor="middle" fontSize="13" fontWeight="800" fill="#141414">{m}</text>
        </g>
      ))}
      <rect x="80" y="14" width="160" height="192" rx="18" fill="none" stroke="var(--label-primary)" strokeWidth="3" />
    </svg>
  );
}

/** 9. 行く日: 会期の帯の上で、行く日のマスが光る */
function VisitArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      <rect x="40" y="30" width="240" height="160" rx="16" fill="var(--bg-primary)" stroke="var(--label-primary)" strokeWidth="3" />
      {Array.from({ length: 21 }, (_, i) => (
        <rect key={i} x={56 + (i % 7) * 31} y={50 + Math.floor(i / 7) * 46} width="25" height="34" rx="6" fill="var(--fill-tertiary)" />
      ))}
      {/* 会期 */}
      <rect x="87" y="111" width="180" height="6" rx="3" fill="#9B6BD6" opacity="0.8" />
      {[[2, 1], [5, 1]].map(([c, r], i) => (
        <g key={i} style={{ animation: `pwPop 2.6s ${(0.3 + i * 0.25).toFixed(2)}s both infinite`, transformBox: 'fill-box', transformOrigin: 'center' }}>
          <rect x={56 + c * 31} y={50 + r * 46} width="25" height="34" rx="6" fill={HONEY} stroke={INK} strokeWidth="2" />
          <text x={68.5 + c * 31} y={73 + r * 46} textAnchor="middle" fontSize="14" fontWeight="800" fill={INK}>行</text>
        </g>
      ))}
    </svg>
  );
}

/** 10. 絞り込み: 条件のボタンが付き、合わない予定が薄くなる */
function FilterArt() {
  return (
    <svg viewBox="0 0 320 220" className="w-full h-full" aria-hidden="true">
      {[['受付中', 40], ['東京', 116], ['グッズ', 178]].map(([t, x], i) => {
        const w = (t as string).length * 15 + 26;
        return (
          <g key={t as string}>
            <rect x={x as number} y="20" width={w} height="30" rx="15" fill="var(--fill-tertiary)" />
            <g style={{ animation: `pwNew 2.6s ${(i * 0.12).toFixed(2)}s ease-in-out infinite` }}>
              <rect x={x as number} y="20" width={w} height="30" rx="15" fill={HONEY} stroke={INK} strokeWidth="2" />
            </g>
            <text x={(x as number) + w / 2} y="40" textAnchor="middle" fontSize="13" fontWeight="800" fill={INK}>{t}</text>
          </g>
        );
      })}
      {[0, 1, 2, 3].map((i) => (
        <g key={i} style={i % 2 ? { animation: 'pwOld 2.6s ease-in-out infinite' } : undefined}>
          <rect x="40" y={66 + i * 38} width="240" height="30" rx="8" fill="var(--bg-secondary)" stroke="var(--separator)" strokeWidth="1.5" />
          <rect x="48" y={71 + i * 38} width="20" height="20" rx="5" fill={COLORS[i * 2]} />
          <rect x="76" y={77 + i * 38} width={120 - i * 12} height="8" rx="4" fill="var(--label-primary)" opacity="0.6" />
        </g>
      ))}
    </svg>
  );
}

/** to: 補足の代わりに、その機能を試せるページへのリンクを出す */
type Slide = { key: string; art: JSX.Element; line: string; note?: string; to?: { path: string; label: string } };

const LOOK: Slide = { key: 'look', art: <LookArt />, line: 'カレンダーを自分好みに', note: '背景画像・文字色・並び替え・予定の色とアイコン' };
// 押した機能の絵から見せる（2026-12-05: 押した機能に合わせた案内のほうが効く）。ふだんの並びには入れない（長くしない）
// 2026-12-17: 通知・新着・同期・広告は、機能の名前（PREMIUM_FEATURES のキー）と絵の名前が違っていて、
// 押した機能と関係ない絵から始まっていた。機能の名前はここで全部受ける（足したらここにも足す）
const FIRST: Record<string, Slide | string> = {
  autoAdd: 'autoAdd',
  follow: 'follow',
  unlimitedFollow: 'follow',
  noAds: 'noads',
  instantAlerts: 'alert',
  priceAlerts: 'price',
  newEventDigest: 'new',
  calendarAutoSync: 'sync',
  themes: 'theme',
  customLook: LOOK,
  eventStyle: LOOK,
  visits: { key: 'visits', art: <VisitArt />, line: '行く日だけカレンダーに', note: '会期のあるイベントで、行く日を選べます' },
  filters: { key: 'filters', art: <FilterArt />, line: '受付中・地域などで絞り込み' },
};

/** from: どこから来たか（/premium?from=…）。その機能の一枚を先頭にする */
export function PremiumSlides({ from }: { from?: string | null }) {
  const navigate = useNavigate();
  const base: Slide[] = [
    // 目玉なので先頭（2026-12-16 柴野。アンケートで「条件を決めて自動で入れてほしい」が35%）。無料の人も条件を作って、当たる予定まで見られる。
    // その画面の保存から来た人（from=autoAdd）には、戻るリンクは出さない
    { key: 'autoAdd', art: <AutoAddArt />, line: '条件に合う予定が自動で入る', to: from === 'autoAdd' ? undefined : { path: '/auto-add', label: '条件を作ってみる' } },
    { key: 'follow', art: <FollowArt />, line: '推しを、いくつでも' },
    ...(BANNER_ADS ? [{ key: 'noads', art: <NoAdsArt />, line: '広告なし' }] : []),
    { key: 'alert', art: <AlertArt />, line: '受付開始の瞬間に通知' },
    { key: 'price', art: <PriceArt />, line: '値下げ・再入荷も通知' },
    // 分かりにくい3つだけ、短い補足を1行（2026-11-26 柴野「そもそもどういうこと？ってなりそう」）
    { key: 'new', art: <NewArt />, line: 'グッズやイベントの新着をすぐに確認' },
    { key: 'sync', art: <SyncArt />, line: 'いつものカレンダーに自動で', note: 'Apple・Google・Outlook と同期' },
    { key: 'theme', art: <ThemeArt />, line: '推しのテーマを好きなだけ保存', note: 'アプリ全体の見た目を、あなたが伝えたイメージに合わせてAIが生成します' },
  ];
  const first = from ? FIRST[from] : undefined;
  const slides: Slide[] = !first ? base
    : typeof first === 'string' ? [...base.filter((x) => x.key === first), ...base.filter((x) => x.key !== first)]
    : [first, ...base];
  const [at, setAt] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  // 自動で送る。指で触ったら止める（読んでいる人の邪魔をしない）
  useEffect(() => {
    const id = setInterval(() => {
      if (touched.current) return;
      const box = boxRef.current;
      if (!box) return;
      const next = (Math.round(box.scrollLeft / box.clientWidth) + 1) % slides.length;
      box.scrollTo({ left: next * box.clientWidth, behavior: next === 0 ? 'auto' : 'smooth' });
    }, AUTO_MS);
    return () => clearInterval(id);
  }, [slides.length]);

  return (
    <div>
      <div ref={boxRef} className="flex overflow-x-auto snap-x snap-mandatory" style={{ scrollbarWidth: 'none' }}
        onPointerDown={() => { touched.current = true; }}
        onScroll={(e) => { const el = e.currentTarget; const i = Math.round(el.scrollLeft / el.clientWidth); if (i !== at) { setAt(i); if (touched.current) haptic.select(); } }}>
        {slides.map((s) => (
          <div key={s.key} className="snap-center flex-shrink-0 w-full flex flex-col items-center px-6">
            <div className="w-full max-w-[320px] aspect-[32/22]">{s.art}</div>
            {/* 長い一言は少し小さくして1行に収める（スライドごとに高さが変わって絵が跳ねないように） */}
            <p className={`${s.line.length > 14 ? 'text-[20px]' : 'text-[24px]'} font-extrabold mt-3 text-center leading-tight whitespace-nowrap`}>{s.line}</p>
            {s.to ? (
              <div className="mt-1.5 min-h-[32px]">
                <button onClick={() => { haptic.select(); navigate(s.to!.path); }} className="pressable text-[12px] underline px-2 py-1" style={{ color: 'var(--accent-text)' }}>{s.to.label}</button>
              </div>
            ) : (
              <p className="text-[12px] text-label-secondary mt-1.5 min-h-[32px] px-2 text-center leading-snug">{s.note ?? ''}</p>
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-center gap-1.5 mt-3" aria-hidden="true">
        {slides.map((s, i) => (
          <span key={s.key} className="h-1.5 rounded-full transition-all"
            style={{ width: i === at ? 18 : 6, backgroundColor: i === at ? 'var(--label-primary)' : 'var(--fill-secondary)' }} />
        ))}
      </div>
    </div>
  );
}
