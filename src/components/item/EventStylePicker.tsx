import { useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import Sheet from '../ui/Sheet';
import { EVENT_MARKS, WORK_COLORS, buildWorkColorMap, loadEventColor, loadEventMark, saveEventColor, saveEventMark } from '../../lib/workColors';
import { haptic } from '../../lib/haptics';
import { usePremium } from '../../lib/premium';
import { usePremiumGate } from '../../hooks/usePremiumGate';

// 予定ごとの色と、カレンダーの帯の先頭に付けるアイコンを選ぶ（2026-10-31 柴野）。
// カレンダーのカードからも詳細ページからも、同じシートで選ぶ。
// 2026-12-05: プレミアムに。今のカレンダー（ボード）では、作品の点の代わりにこの色とアイコンの丸を出す（SavedBoard の dot）

function Picker({ eventId, workId, onChange }: { eventId: string; workId?: string; onChange?: () => void }) {
  const [color, setColor] = useState(() => loadEventColor(eventId));
  const [mark, setMark] = useState(() => loadEventMark(eventId));
  const workColor = workId ? buildWorkColorMap([{ id: workId }]).get(workId) : undefined;
  const pickColor = (next: string | null) => {
    haptic.select();
    setColor(next);
    saveEventColor(eventId, next);
    onChange?.();
  };
  const pickMark = (next: string | null) => {
    haptic.select();
    setMark(next);
    saveEventMark(eventId, next);
    onChange?.();
  };
  const cell = 'pressable aspect-square rounded-full flex items-center justify-center';
  const ring = 'inset 0 0 0 2px var(--label-primary)';
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[13px] text-label-secondary">色</span>
          <button onClick={() => pickColor(null)} aria-pressed={!color}
            className="pressable flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[13px] font-normal"
            style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)', boxShadow: color ? undefined : ring }}>
            <span className="w-3 h-3 rounded-full" style={{ backgroundColor: workColor ?? 'var(--accent-color)' }} />
            作品の色
          </button>
        </div>
        <div className="grid grid-cols-8 gap-2">
          {WORK_COLORS.map((c) => (
            <button key={c} onClick={() => pickColor(c)} aria-label={`色 ${c}`} aria-pressed={color === c} className={cell}
              style={{ backgroundColor: c, color: '#141414' }}>
              {color === c && <Check size={15} />}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-[13px] text-label-secondary mb-1.5">アイコン</div>
        <div className="grid grid-cols-8 gap-2">
          <button onClick={() => pickMark(null)} aria-pressed={!mark} className={`${cell} text-[11px]`}
            style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)', boxShadow: mark ? undefined : ring }}>
            なし
          </button>
          {EVENT_MARKS.map((m) => (
            <button key={m} onClick={() => pickMark(m)} aria-label={`アイコン ${m}`} aria-pressed={mark === m} className={`${cell} text-[17px]`}
              style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)', boxShadow: mark === m ? ring : undefined }}>
              {m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 色とアイコンを選ぶシート */
export function EventStyleSheet({ eventId, workId, onClose, onChange }: { eventId: string; workId?: string; onClose: () => void; onChange: () => void }) {
  return (
    <Sheet onClose={onClose} title={<span className="font-bold">予定の色とアイコン</span>} ariaLabel="予定の色とアイコン" zIndex={320}>
      <div className="px-4 pt-1 pb-[calc(var(--sab)+20px)]">
        <Picker eventId={eventId} workId={workId} onChange={onChange} />
      </div>
    </Sheet>
  );
}

/** 詳細ページの行。いつも出ていると見にくいので、押すとシートを開く */
export default function EventStylePicker({ eventId, workId }: { eventId: string; workId?: string }) {
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  // 予定の色とアイコンはプレミアム（2026-12-05 柴野・今いる人も）。無料の人には前に選んだものも出さない
  const premium = usePremium();
  const gate = usePremiumGate();
  const color = premium ? loadEventColor(eventId) : null;
  const mark = premium ? loadEventMark(eventId) : null;
  const workColor = workId ? buildWorkColorMap([{ id: workId }]).get(workId) : undefined;
  return (
    <div>
      <button onClick={async () => { haptic.select(); if (await gate('eventStyle')) return; setOpen(true); }}
        className="pressable w-full flex items-center gap-2 min-h-[46px] text-left text-[13px] font-bold">
        <span className="flex-1 min-w-0">予定の色とアイコン</span>
        <span className="w-4 h-4 rounded-full flex items-center justify-center text-[11px] text-[#141414]" style={{ backgroundColor: color ?? workColor ?? 'var(--accent-color)' }}>{mark}</span>
        <ChevronRight size={16} className="text-label-secondary" />
      </button>
      {open && <EventStyleSheet eventId={eventId} workId={workId} onClose={() => setOpen(false)} onChange={() => setTick((t) => t + 1)} />}
    </div>
  );
}
