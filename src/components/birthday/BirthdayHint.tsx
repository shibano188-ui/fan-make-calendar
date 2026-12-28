import BirthdayArt from './BirthdayArt';
import TurnDots from './TurnDots';
import { useTurns } from './useTurns';
import type { BirthdayPerson } from '../../lib/birthdayMemo';
import { daysBetween } from '../../lib/relativeDay';
import { todayStr } from '../../design/tokens';

// ロード画面に出す、今日の誕生日。今日の人がいない日は次の誕生日を「あと◯日」で（2026-12-27 柴野「ゲームのロード画面のヒントのような位置づけ」）。
// 起動のロゴ（LaunchSplash）と、読み込み中の画面（App.tsx の PageLoader）で同じもの。
// 押すものではなく、待ち時間も延ばさない（読み込みが終われば途中でも消える）。
// 試作: Obsidian Projects/fanhive-idea-mock-2026-12-27/home.html の ④

/** 名前が1行に収まる大きさ（英字は半分の幅で数える） */
function nameSize(name: string): string {
  const len = [...name].reduce((s, ch) => s + (/[\x20-\x7e]/.test(ch) ? 0.56 : 1), 0);
  return `clamp(15px, calc((min(100vw, 390px) - 218px) / ${Math.max(2, len).toFixed(2)}), 40px)`;
}

export default function BirthdayHint({ people, delayMs = 100 }: { people: BirthdayPerson[]; delayMs?: number }) {
  const at = useTurns(people.length, 2000);
  const p = people[at];
  if (!p) return null;
  const days = daysBetween(todayStr(), p.date);
  return (
    <div aria-hidden data-birthday-hint className="flex flex-col items-center gap-4 pointer-events-none"
      style={{ width: 'min(342px, calc(100vw - 48px))', animation: `birthdayIn 0.34s cubic-bezier(0.2, 0.8, 0.2, 1) ${delayMs}ms both` }}>
      <div className="w-full h-[140px] rounded-[24px] overflow-hidden" style={{ backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}>
        <div key={p.id} className="h-full flex items-center gap-[18px] px-4" style={{ animation: at ? 'birthdayIn 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both' : undefined }}>
          {days <= 0 ? (
            <span className="w-[108px] h-[108px] rounded-[24px] overflow-hidden flex-shrink-0" style={{ backgroundColor: `color-mix(in srgb, ${p.color} 20%, var(--bg-primary))` }}>
              <BirthdayArt name={p.name} color={p.color} bare className="w-full h-full" />
            </span>
          ) : (
            <span className="w-[108px] h-[108px] rounded-[24px] flex-shrink-0 flex flex-col items-center justify-center gap-2 font-extrabold text-label-primary" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
              {days === 1 ? <span className="text-[28px] leading-none">明日</span> : (
                <>
                  <span className="text-[15px] leading-none text-label-secondary">あと</span>
                  <span className="text-[15px] leading-none whitespace-nowrap"><span className="num leading-none" style={{ fontSize: days >= 100 ? 40 : 52 }}>{days}</span>日</span>
                </>
              )}
            </span>
          )}
          <span className="min-w-0 flex-1 flex flex-col gap-1.5">
            <span className="text-[13px] font-bold leading-none text-label-secondary">{days <= 0 ? '今日の誕生日' : '次の誕生日'}</span>
            {/* 長い名前は字を小さくしすぎず、2行に折る */}
            <span className={`font-extrabold leading-[1.15] text-label-primary ${[...p.name].length > 9 ? 'line-clamp-2' : 'block truncate'}`}
              style={{ fontSize: [...p.name].length > 9 ? 20 : nameSize(p.name) }}>{p.name}</span>
            <span className="flex items-center gap-1.5 min-w-0 text-[13px] leading-tight text-label-secondary">
              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: p.color }} />
              <span className="truncate">{p.work}</span>
              {days > 0 && <span className="flex-shrink-0 font-bold">{Number(p.date.slice(5, 7))}月{Number(p.date.slice(8))}日</span>}
            </span>
          </span>
        </div>
      </div>
      {people.length > 1 && <TurnDots count={people.length} at={at} />}
    </div>
  );
}
