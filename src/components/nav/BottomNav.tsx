import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Home, CalendarDays, User, Plus, type LucideIcon } from 'lucide-react';
import TrayIcon from './TrayIcon';
import { haptic } from '../../lib/haptics';
import { prefersReducedMotion } from '../../lib/fluid';
import { useTyping } from '../../hooks/useTyping';
import { useOmaFresh } from '../../hooks/useOmaFresh';
import PostChooser from '../PostChooser';
import PostGuide from '../post/PostGuide';
import { postGuideSeen } from '../../lib/postNudge';
import PostNudge from '../post/PostNudge';
import { canShareToApp } from '../../lib/appShare';

// 2つ目は 2026-12-28 に「探す」から「おまかせ」に替えた（柴野）。探す（/explore）は、おまかせの虫めがね・ホームのリンクから開く。
// 探すを開いている間は、どのタブも選ばれていない
// おまかせの受け皿の ♡ は、前に開いた後に新しい候補がある時だけ（2027-01-02。hooks/useOmaFresh）
const tabs: { label: string; icon: LucideIcon; path: string }[] = [
  { label: 'ホーム', icon: Home,     path: '/' },
  { label: 'おまかせ', icon: TrayIcon as LucideIcon, path: '/auto-add' },
  { label: 'カレンダー', icon: CalendarDays, path: '/saved' },
  { label: 'マイページ', icon: User,  path: '/mypage' },
];

// 押したタブのアイコンが、その絵らしく小さく動く（2026-12-17 柴野「使いたくなる仕掛け」。前は色と太さが変わるだけ）。
// 家は跳ねる・受け皿は ♡ を受けて沈む・カレンダーは上の留め具から揺れる・人はうなずく。0.3 秒・数 px だけ
const TAB_MOVES: Record<string, { frames: Keyframe[]; origin?: string }> = {
  '/': { frames: [{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(1px) scale(1.06, 0.9)', offset: 0.2 }, { transform: 'translateY(-4px) scale(0.97, 1.05)', offset: 0.55 }, { transform: 'translateY(0) scale(1)' }], origin: '50% 100%' },
  '/auto-add': { frames: [{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-2px) scale(0.98, 1.04)', offset: 0.25 }, { transform: 'translateY(2.5px) scale(1.07, 0.9)', offset: 0.55 }, { transform: 'translateY(-0.5px) scale(0.99, 1.02)', offset: 0.8 }, { transform: 'translateY(0) scale(1)' }], origin: '50% 100%' },
  '/saved': { frames: [{ transform: 'rotate(0)' }, { transform: 'rotate(-11deg)', offset: 0.3 }, { transform: 'rotate(7deg)', offset: 0.62 }, { transform: 'rotate(-2deg)', offset: 0.84 }, { transform: 'rotate(0)' }], origin: '50% 8%' },
  '/mypage': { frames: [{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(2.5px) scale(0.94)', offset: 0.35 }, { transform: 'translateY(-1.5px) scale(1.04)', offset: 0.7 }, { transform: 'translateY(0) scale(1)' }], origin: '50% 100%' },
};

function isActive(path: string, pathname: string): boolean {
  return path === '/' ? pathname === '/' : pathname.startsWith(path);
}

/**
 * ホーム / おまかせ / ＋(投稿) / カレンダー / マイページ。
 * 2026-11-07 デザインの一新（時刻表）: 浮いたガラスの丸バーをやめ、画面の下に貼り付いた平らなバーにした。
 * 上に細い線を1本引くだけ。今いるタブは文字色を濃くするだけで、色は＋（アクセント）にしか使わない。
 */
export default function BottomNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const go = (p: string) => { haptic.select(); navigate(p); };
  // ＋は「予定を投稿」「誕生日を投稿」を選ぶシートを開く（2026-09-29。2026-12-16 に投稿の入口を1つにした）
  const [chooser, setChooser] = useState(false);
  // 初めて＋を押したとき・声かけの「やってみる」で、投稿の案内を出す（2026-12-16。今使っている人にも1回）
  // 案内は「X の共有から送る」体験なので、アプリの人にだけ。ブラウザの人は、リンクを貼る入口（シート）をそのまま開く
  const [guide, setGuide] = useState(false);
  const openPost = () => { if (postGuideSeen() || !canShareToApp()) setChooser(true); else setGuide(true); };
  // 入力中は隠す（Android はキーボードの分だけ画面が縮み、バーがキーボードの上に乗ってしまう）
  const typing = useTyping();
  const fresh = useOmaFresh();
  const activeIdx = tabs.findIndex((t) => isActive(t.path, location.pathname));

  return (
    <nav
      data-bottom-nav
      className="fixed inset-x-0 bottom-0 z-[100] flex justify-center"
      style={{
        transform: typing ? 'translateY(100%)' : 'none',
        visibility: typing ? 'hidden' : 'visible',
        transition: typing ? 'transform 0.18s ease-in, visibility 0s 0.18s' : 'transform 0.24s ease-out',
      }}
    >
      <div
        data-skin-part="nav"
        className="w-full max-w-app flex items-stretch"
        style={{ backgroundColor: 'var(--bg-primary)', borderTop: '0.5px solid var(--separator)', paddingBottom: 'var(--sab)' }}
      >
        {tabs.slice(0, 2).map((t, i) => (
          <TabButton key={t.path} {...t} idx={i} heart={t.path === '/auto-add' ? fresh : undefined} active={i === activeIdx} onClick={() => go(t.path)} />
        ))}

        {/* 中央＋（投稿） */}
        <div className="flex-1 flex items-center justify-center">
          <button
            onClick={() => { haptic.select(); openPost(); }}
            aria-label="情報を追加"
            data-tour="post"
            data-skin-part="nav-add"
            className="pressable w-12 h-9 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}
          >
            <Plus size={22} strokeWidth={2.6} aria-hidden />
          </button>
        </div>

        {tabs.slice(2).map((t, i) => (
          <TabButton key={t.path} {...t} idx={i + 2} active={i + 2 === activeIdx} onClick={() => go(t.path)} />
        ))}
      </div>
      {/* しばらく使ったら「予定を投稿してみませんか？」（2026-12-17。＋を知らない人にも届くように） */}
      {!guide && !chooser && <PostNudge onTry={openPost} />}
      <PostChooser open={chooser} onClose={() => setChooser(false)} onGuide={() => setGuide(true)} />
      {guide && <PostGuide onStart={() => { setGuide(false); setChooser(true); }} onClose={() => setGuide(false)} />}
    </nav>
  );
}

function TabButton({ label, icon: Icon, active, onClick, path, idx, heart }: {
  label: string; icon: LucideIcon; active: boolean; onClick: () => void; path: string; idx: number; heart?: boolean;
}) {
  const iconRef = useRef<SVGSVGElement>(null);
  // ♡ は、今いないタブでも濃くする（皿と同じ薄さだと、乗っているかが分からない）
  const tray = heart === undefined ? {} : { heart, heartColor: 'var(--label-primary)' };
  const press = () => {
    // 動きは飾り。失敗してもタブは切り替える
    try {
      const m = TAB_MOVES[path];
      const el = iconRef.current;
      if (m && el && !prefersReducedMotion()) {
        el.style.transformOrigin = m.origin ?? '50% 50%';
        el.animate(m.frames, { duration: 320, easing: 'ease-out' });
      }
    } catch { /* 動かないだけ */ }
    onClick();
  };
  return (
    // data-nav-cal: いいね演出（likeEffect）がカレンダータブへの線の到達点として参照する
    <button
      onClick={press}
      data-skin-part="nav-item"
      data-tab-idx={idx}
      data-nav-cal={path === '/saved' ? '' : undefined}
      className="pressable flex-1 flex flex-col items-center justify-center gap-[3px] h-[52px]"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
    >
      <Icon ref={iconRef} size={22} aria-hidden strokeWidth={active ? 2.4 : 1.7} {...tray}
        style={{ color: active ? 'var(--label-primary)' : 'var(--label-secondary)' }} />
      <span className="text-[11px] leading-none whitespace-nowrap"
        style={{ color: active ? 'var(--label-primary)' : 'var(--label-secondary)', fontWeight: active ? 700 : 500 }}>
        {label}
      </span>
    </button>
  );
}
