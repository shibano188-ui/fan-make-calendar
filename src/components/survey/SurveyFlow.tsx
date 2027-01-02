import { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Check, ChevronLeft, MessageCircle, X } from 'lucide-react';
import FanHiveMark from '../FanHiveMark';
import { haptic } from '../../lib/haptics';
import { sendFeedback } from '../../lib/api';
import { useBackToClose } from '../../lib/backStack';
import {
  SURVEY_ID, SURVEY_TEXT_MAX, buildSurveyBody, clearPendingSurvey, markSurveyAnswered, optionsOf, otherKey,
  savePendingSurvey, visibleQuestions, type SurveyAnswers, type SurveyQuestion,
} from '../../lib/survey';

// アンケートの本体（2026-12-05 柴野）。1画面に1問。ほとんど押すだけで答えられる形にして、
// 1つ選ぶ質問は押したら次へ進む（「次へ」を押させない）。複数選べる質問だけ下に「次へ」。
// 「いくつでも」は AI っぽいので「複数選択可」と書く（柴野）。
// forced（開いたときに出る全画面）は閉じるボタンが無く、Android の戻るも前の質問へ戻るだけ。
// マイページなどから /survey で開いたときは閉じられる。
// 途中でアプリを閉じても続きから答えられるよう、答えは端末に置いておく（送ったら消す）。

const DRAFT_KEY = `fan_survey_draft_${SURVEY_ID}`;
const ADVANCE_MS = 220;

type Draft = { answers: SurveyAnswers; key: string | null };

function loadDraft(): Draft {
  try { return { answers: {}, key: null, ...JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Partial<Draft> }; }
  catch { return { answers: {}, key: null }; }
}

function saveDraft(d: Draft | null): void {
  try {
    if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else localStorage.removeItem(DRAFT_KEY);
  } catch { /* 続きからにならないだけ */ }
}

const selectedStyle = {
  backgroundColor: 'color-mix(in srgb, var(--accent-color) 14%, var(--bg-primary))',
  boxShadow: 'inset 0 0 0 1.5px var(--accent-color)',
};
const idleStyle = { backgroundColor: 'var(--fill-tertiary)' };

function OptionButton({ label, on, multi, onClick }: { label: string; on: boolean; multi: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={on}
      className="pressable w-full min-h-[52px] px-4 py-3 rounded-[16px] flex items-center gap-3 text-left text-[15px] leading-snug"
      style={on ? selectedStyle : idleStyle}>
      <span className="flex-1">{label}</span>
      {multi && (
        <span className="w-[22px] h-[22px] rounded-full flex items-center justify-center flex-shrink-0"
          style={on
            ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
            : { boxShadow: 'inset 0 0 0 1.5px var(--border-default)' }}>
          {on && <Check size={14} strokeWidth={3} />}
        </span>
      )}
    </button>
  );
}

function Scale({ value, onPick }: { value: number | undefined; onPick: (n: number) => void }) {
  return (
    <div>
      <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(11, minmax(0, 1fr))' }}>
        {Array.from({ length: 11 }, (_, n) => (
          <button key={n} onClick={() => onPick(n)} aria-pressed={value === n} aria-label={`${n}`}
            className="pressable h-12 rounded-[12px] text-[15px] font-bold"
            style={value === n
              ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
              : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>
            {n}
          </button>
        ))}
      </div>
      <div className="flex justify-between mt-2 text-[13px] text-label-secondary">
        <span>すすめない</span><span>ぜひすすめたい</span>
      </div>
    </div>
  );
}

export default function SurveyFlow({ forced, onFinish }: { forced: boolean; onFinish: () => void }) {
  const [draft] = useState(loadDraft);
  const [answers, setAnswers] = useState<SurveyAnswers>(draft.answers);
  // 今の質問（null は最初の案内）。番号ではなく key で持つ（前の答えで出す質問が変わるため）
  const [key, setKey] = useState<string | null>(draft.key);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const advancing = useRef(false);
  const topRef = useRef<HTMLDivElement>(null);

  const qs = useMemo(() => visibleQuestions(answers), [answers]);
  const index = key ? qs.findIndex((q) => q.key === key) : -1;
  const q: SurveyQuestion | undefined = index >= 0 ? qs[index] : undefined;

  useEffect(() => { if (!done) saveDraft({ answers, key }); }, [answers, key, done]);
  // 質問が変わったら上から見せる
  useEffect(() => { topRef.current?.scrollIntoView({ block: 'start' }); }, [key]);

  const go = (k: string | null) => { advancing.current = false; setKey(k); };
  const next = (a: SurveyAnswers = answers) => {
    const list = visibleQuestions(a);
    const i = key ? list.findIndex((x) => x.key === key) : -1;
    go(list[i + 1]?.key ?? null);
  };
  const back = () => {
    if (index <= 0) { go(null); return; }
    go(qs[index - 1].key);
  };

  // Android の戻る: 前の質問へ。最初の案内では、閉じられるときだけ閉じる
  useBackToClose(!done, () => {
    if (key) back();
    else if (!forced) onFinish();
  });

  const pickSingle = (code: string) => {
    if (!q || advancing.current) return;
    haptic.select();
    const a = { ...answers, [q.key]: code };
    setAnswers(a);
    advancing.current = true;
    setTimeout(() => next(a), ADVANCE_MS);
  };

  const toggleMulti = (code: string) => {
    if (!q) return;
    haptic.select();
    const cur = Array.isArray(answers[q.key]) ? answers[q.key] as string[] : [];
    let nextSel: string[];
    if (cur.includes(code)) nextSel = cur.filter((c) => c !== code);
    else if (code === q.none) nextSel = [code];
    else nextSel = [...cur.filter((c) => c !== q.none), code];
    setAnswers({ ...answers, [q.key]: nextSel });
  };

  const pickScale = (n: number) => {
    if (!q || advancing.current) return;
    haptic.select();
    const a = { ...answers, [q.key]: n };
    setAnswers(a);
    advancing.current = true;
    setTimeout(() => next(a), ADVANCE_MS);
  };

  const send = async () => {
    if (busy) return;
    haptic.select();
    setBusy(true);
    const body = buildSurveyBody(answers);
    try {
      await sendFeedback(['other'], body, { platform: Capacitor.getPlatform(), build: __BUILD_TIME__, page: `survey:${SURVEY_ID}` });
      clearPendingSurvey();
    } catch {
      // 電波が無いなどで送れなくても閉じ込めない。次に開いたときに送り直す（SurveySheet）
      savePendingSurvey(body);
    }
    markSurveyAnswered();
    saveDraft(null);
    setBusy(false);
    setDone(true);
  };

  const multiSel = q && Array.isArray(answers[q.key]) ? answers[q.key] as string[] : [];
  const canNext = q?.kind === 'multi' ? multiSel.length > 0 : true;
  const textValue = q?.kind === 'text' && typeof answers[q.key] === 'string' ? answers[q.key] as string : '';
  // 「そのほか」を選んでいたら、下に書く欄を出す
  const freeOpt = q ? optionsOf(q, answers).find((o) => o.free) : undefined;
  const otherOpen = !!(q && freeOpt && (q.kind === 'multi' ? multiSel.includes(freeOpt.code) : answers[q.key] === freeOpt.code));
  const otherValue = q && typeof answers[otherKey(q)] === 'string' ? answers[otherKey(q)] as string : '';
  const textBox = (value: string, onChange: (v: string) => void, rows: number, label: string) => (
    <textarea value={value} rows={rows} maxLength={SURVEY_TEXT_MAX} aria-label={label}
      onChange={(e) => onChange(e.target.value.slice(0, SURVEY_TEXT_MAX))}
      className="w-full rounded-[12px] px-3.5 py-3 text-[15px] outline-none resize-none"
      style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }} />
  );

  const primaryBtn = (label: string, onClick: () => void, enabled = true) => (
    <button onClick={onClick} disabled={!enabled}
      className="pressable w-full py-3.5 rounded-full text-[15px] font-bold"
      style={enabled
        ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
        : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
      {label}
    </button>
  );

  if (done) {
    return (
      <div className="min-h-full px-6 flex flex-col items-center text-center" style={{ paddingTop: 'calc(var(--sat) + 88px)', paddingBottom: 'calc(var(--sab) + 24px)' }}>
        <FanHiveMark size={76} animate />
        <p className="text-[20px] font-bold mt-6">ご協力ありがとうございました！</p>
        <p className="mt-2 text-[15px] text-label-secondary leading-relaxed">
          いただいた声をもとに、改善していきます。<br />今後とも FanHive をよろしくお願いします。
        </p>
        <div className="w-full mt-10">{primaryBtn('閉じる', () => { haptic.select(); onFinish(); })}</div>
      </div>
    );
  }

  return (
    <div className="min-h-full flex flex-col">
      <div ref={topRef} />
      {/* 上: 戻る・進み具合 */}
      <div className="sticky top-0 z-10" style={{ backgroundColor: 'var(--bg-primary)', paddingTop: 'var(--sat)' }}>
        <div className="h-12 px-2 flex items-center">
          {key ? (
            <button onClick={() => { haptic.select(); back(); }} aria-label="前の質問へ" className="pressable tap-44 p-1.5 text-label-secondary">
              <ChevronLeft size={24} />
            </button>
          ) : !forced ? (
            <button onClick={() => { haptic.select(); onFinish(); }} aria-label="閉じる" className="pressable tap-44 p-1.5"><X size={22} /></button>
          ) : <span />}
          {/* 何問目かの数字は出さない（前の答えで問題の数が変わり、分母が増えて見えるため）。進み具合の線だけ */}
        </div>
        <div className="h-[3px] mx-4 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
          <div className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${q ? ((index + 1) / qs.length) * 100 : 0}%`, backgroundColor: 'var(--accent-color)' }} />
        </div>
      </div>

      {!q ? (
        // 最初の案内
        <div className="px-6 pt-14 flex flex-col">
          <div className="flex items-center gap-1.5 text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>
            <MessageCircle size={14} />
            運営から
          </div>
          {/* 「ご協力くださ/い！」と語の途中で折れていたので、句の切れ目で折る */}
          <h1 className="mt-2 text-[24px] font-bold leading-snug"><span className="inline-block">アプリの改善に</span><span className="inline-block">ご協力ください！</span></h1>
          <p className="mt-3 text-[15px] text-label-secondary leading-relaxed">
            1分ほどで終わる簡単アンケートです。
          </p>
          <div className="mt-10">{primaryBtn('はじめる', () => { haptic.select(); go(qs[0].key); })}</div>
        </div>
      ) : (
        <>
          <div className="px-5 pt-6 pb-6 flex-1">
            {q.lead && <p className="mb-1.5 text-[15px] text-label-secondary leading-snug">{q.lead}</p>}
            <h2 className="text-[20px] font-bold leading-snug">{q.title}</h2>
            {q.kind === 'multi' && <p className="mt-1.5 text-[13px] text-label-secondary">複数選択可</p>}

            <div className="mt-5">
              {(q.kind === 'single' || q.kind === 'multi') && (
                <div className="flex flex-col gap-2">
                  {optionsOf(q, answers).map((o) => (
                    <div key={o.code} className="flex flex-col gap-2">
                      <OptionButton label={o.label} multi={q.kind === 'multi'}
                        on={q.kind === 'multi' ? multiSel.includes(o.code) : answers[q.key] === o.code}
                        onClick={() => (q.kind === 'multi' ? toggleMulti(o.code) : pickSingle(o.code))} />
                      {/* 「そのほか」を選んだら、そのすぐ下に書く欄 */}
                      {o.free && otherOpen && textBox(otherValue, (v) => setAnswers({ ...answers, [otherKey(q)]: v }), 3, `${q.short}（そのほか）`)}
                    </div>
                  ))}
                </div>
              )}
              {q.kind === 'scale' && <Scale value={typeof answers[q.key] === 'number' ? answers[q.key] as number : undefined} onPick={pickScale} />}
              {q.kind === 'text' && (
                <>
                  {/* 箱の中には何も書かない（柴野） */}
                  {textBox(textValue, (v) => setAnswers({ ...answers, [q.key]: v }), 4, q.title)}
                  <div className="mt-5">{primaryBtn(busy ? '送っています…' : '送る', send, !busy)}</div>
                </>
              )}
            </div>
          </div>

          {/* 複数選べる質問だけ「次へ」。下に貼りつける */}
          {q.kind === 'multi' && (
            <div className="sticky bottom-0 px-5 pt-3" style={{ backgroundColor: 'var(--bg-primary)', paddingBottom: 'calc(var(--sab) + 16px)' }}>
              {primaryBtn('次へ', () => { haptic.select(); next(); }, canNext)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
