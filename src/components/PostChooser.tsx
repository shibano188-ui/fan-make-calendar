import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Cake, CalendarPlus, ChevronRight, Link2, Share, type LucideIcon } from 'lucide-react';
import Sheet from './ui/Sheet';
import { haptic } from '../lib/haptics';
import { canShareToApp } from '../lib/appShare';
import { getMyStaffRole } from '../lib/api';
import { forgetShare, hasDraft } from '../lib/postDraft';
import { useAuth } from '../contexts/AuthContext';

// 下の「＋」から開く、足す物の入口（2026-09-29 投稿の方法の作り直し）。
//   予定を投稿 … リンクを貼ると AI が読んで予定のカードを作る。確かめて投稿するだけ
//     （2026-12-16 柴野: 「Xのポストから追加」と「情報を送る」の2つあったのを1つにした。読めないリンクは自分で入れる）
//   誕生日を投稿      … キャラの誕生日（作品・名前・月日）と画像。確認なしですぐ公開（2026-12-03）
//   自分の予定を追加  … 自分のカレンダーだけに入る（2027-01-02。足したい人が最初に押すのはここだった。カレンダーの「その他」にもある）
// 2026-12-16 柴野「変な文言とか説明文を入れない」→ 説明は一言に
// 2027-01-02: リンクを貼る欄をシートの中に置いた（貼るだけの画面を1枚通らない）。読み取りは X の共有から来た時と同じ道

const CHOICES: { path: string; icon: LucideIcon; title: string; body: string }[] = [
  { path: '/birthday', icon: Cake, title: '誕生日を投稿', body: 'ファンアートやグッズの写真も' },
  { path: '/personal/new', icon: CalendarPlus, title: '自分の予定を追加', body: '自分だけに表示されます' },
];
const CARD = { backgroundColor: 'var(--bg-secondary)' };

export default function PostChooser({ open, onClose, onGuide }: { open: boolean; onClose: () => void; /** X の共有から送る流れを見る（PostGuide） */ onGuide: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [link, setLink] = useState('');
  // 書きかけがある時は、欄の代わりに続きへ
  const [draft, setDraft] = useState(false);
  const [isStaff, setIsStaff] = useState(false);
  useEffect(() => {
    if (!open) return;
    setLink('');
    setDraft(hasDraft());
    if (!user) return;
    let alive = true;
    getMyStaffRole(user.id).then((r) => { if (alive) setIsStaff(r === 'admin'); }).catch(() => {});
    return () => { alive = false; };
  }, [open, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (path: string) => { haptic.select(); onClose(); navigate(path); };
  const read = () => {
    const v = link.trim();
    if (!v) return;
    forgetShare();
    go(`/post?url=${encodeURIComponent(v)}`);
  };
  const head = (Icon: LucideIcon, title: string, body?: string) => (
    <>
      <span className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
        style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 16%, transparent)', color: 'var(--accent-text)' }}>
        <Icon size={19} />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-bold">{title}</span>
        {body && <span className="block text-[13px] text-label-secondary leading-snug mt-0.5">{body}</span>}
      </span>
      <ChevronRight size={16} className="text-label-tertiary flex-shrink-0" />
    </>
  );
  return (
    <Sheet open={open} onClose={onClose} title="投稿" ariaLabel="投稿">
      <div className="px-4 pb-4 flex flex-col gap-2">
        <div className="rounded-[16px]" style={CARD}>
          <button onClick={() => go('/post')} className="pressable w-full flex items-center gap-3 px-3.5 pt-3.5 pb-3 text-left">
            {head(Sparkles, '予定を投稿', draft ? 'Xのリンクを貼るだけ' : undefined)}
          </button>
          {!draft && (
            <div className="flex gap-2 px-3.5 pb-3.5">
              <div className="flex-1 min-w-0 relative">
                <Link2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-label-tertiary pointer-events-none" />
                <input value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && read()}
                  inputMode="url" placeholder={isStaff ? 'Xのポスト・公式通販の一覧のリンク' : 'Xのポストのリンク'}
                  className="w-full rounded-[12px] pl-8 pr-3 py-2.5 text-[13px] outline-none" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }} />
              </div>
              <button onClick={read} disabled={!link.trim()}
                className="pressable tap-h44 px-3 rounded-[12px] text-[13px] font-bold flex items-center flex-shrink-0"
                style={link.trim() ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
                読み取る
              </button>
            </div>
          )}
        </div>
        {CHOICES.map(({ path, icon, title, body }) => (
          <button key={path} onClick={() => go(path)} className="pressable w-full flex items-center gap-3 rounded-[16px] px-3.5 py-3.5 text-left" style={CARD}>
            {head(icon, title, body)}
          </button>
        ))}
        {/* X の共有から送るのがいちばん早いのに、案内は初めて＋を押したときの1回だけで、あとから見る所が無かった（2026-12-17 柴野）。
            ブラウザの人にも、アプリでできることとして見せる */}
        <button onClick={() => { haptic.select(); onClose(); onGuide(); }}
          className="pressable w-full flex items-center gap-2.5 px-3.5 py-3 text-left">
          <Share size={18} aria-hidden className="flex-shrink-0 text-label-secondary" />
          <span className="flex-1 min-w-0 text-[15px] font-bold">Xの共有からも送れます{!canShareToApp() && <span className="ml-1.5 text-[13px] font-normal text-label-secondary">アプリ版</span>}</span>
          <span className="flex-shrink-0 text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>やり方</span>
        </button>
      </div>
    </Sheet>
  );
}
