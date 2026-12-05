import { ONBOARDING_KEY } from './constants';

// アプリの中のアンケート。回答は feedbacks に page='survey:<SURVEY_ID>' で入り、ダッシュボードで集計して読める。
// 2026-10-31 柴野: 1回目（4問・下からのカードで「あとで」も選べた）。
// 2026-12-05 柴野: 2回目は**答えるまで閉じられない**全画面にした（ユーザーが増えたので、みんなに1回答えてほしい）。
//   ストレスを減らすため、ほとんど押すだけで答えられる形にして、書く欄は空でもよい。
// アカウントを作って1日たった人に、開くたびに出す（柴野 2026-12-05: 3日→1日）。答えたらもう出さない。覚えるのは端末だけ（入れ直すともう一度出るだけ）。
// 次のアンケートは SURVEY_ID を変える。

export const SURVEY_ID = '2026-12';

const KEY = `fan_survey_${SURVEY_ID}`;
/** 送れなかった回答。次に開いたときに送り直す（電波が無くても閉じ込めないため） */
const PENDING_KEY = `fan_survey_pending_${SURVEY_ID}`;
const DAY_MS = 86_400_000;
const FIRST_WAIT_DAYS = 1;

type State = { shown: number; lastAt: number; answered: boolean };

// 同じ起動で評価のカードと重ねないため（lib/review.ts）
let shownThisLaunch = false;
export const surveyShownThisLaunch = (): boolean => shownThisLaunch;

function load(): State {
  try { return { shown: 0, lastAt: 0, answered: false, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<State> }; }
  catch { return { shown: 0, lastAt: 0, answered: false }; }
}

function save(s: State): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 次の起動でもう一度出るだけ */ }
}

/** 今回の起動でアンケートを出すか。createdAt はアカウントを作った日時 */
export function shouldAskSurvey(createdAt: string, now = Date.now()): boolean {
  // 端末に覚えられないときは出さない（答えても毎回出てしまう）
  try { if (!localStorage.getItem(ONBOARDING_KEY)) return false; } catch { return false; }
  if (load().answered) return false;
  return now - Date.parse(createdAt) >= FIRST_WAIT_DAYS * DAY_MS;
}

export function markSurveyShown(now = Date.now()): void {
  shownThisLaunch = true;
  const s = load();
  save({ ...s, shown: s.shown + 1, lastAt: now });
}

export function markSurveyAnswered(): void {
  save({ ...load(), answered: true });
}

export function savePendingSurvey(body: string): void {
  try { localStorage.setItem(PENDING_KEY, body); } catch { /* 送れないまま。答えた扱いにはする */ }
}

export function takePendingSurvey(): string | null {
  try { return localStorage.getItem(PENDING_KEY); } catch { return null; }
}

export function clearPendingSurvey(): void {
  try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
}

// ─── 質問 ────────────────────────────────────────────────

/** free: 選ぶと、下に書く欄が出る（「そのほか」）。書いたものは本文の「ひとこと」に入る */
export type SurveyOption = { code: string; label: string; free?: boolean };

export type SurveyQuestion = {
  key: string;
  /** 本文とダッシュボードの見出し。短く */
  short: string;
  title: string;
  /** 質問の上に出す前置き */
  lead?: string;
  kind: 'single' | 'multi' | 'scale' | 'text';
  options?: SurveyOption[];
  /** 選ぶと、ほかの選択が外れる「特にない」 */
  none?: string;
  /** 出すかどうか（前の答えで決まる） */
  when?: (a: SurveyAnswers) => boolean;
  /** 選べるものを前の答えから作る */
  optionsFrom?: (a: SurveyAnswers) => SurveyOption[];
};

export type SurveyAnswers = Record<string, string | string[] | number>;

const PAIN: SurveyOption[] = [
  { code: 'info', label: 'グッズやイベントの情報が多すぎて追いきれない' },
  { code: 'register', label: 'カレンダーに入れるのが面倒' },
  { code: 'miss', label: '予約や締切を見逃してしまう' },
  { code: 'resale', label: 'すぐ売り切れて、プレミア価格でしか買えない' },
  { code: 'money', label: '使ったお金を把握できない' },
  { code: 'none', label: '特にない' },
];

export const SURVEY_QUESTIONS: SurveyQuestion[] = [
  // いちばんの悩みだけを聞く（柴野 2026-12-05: 1つ選ぶ形に）
  {
    key: 'pain', short: 'いちばん困っていること', title: '好きな作品を追いかけていて、いちばん困っていることは？', kind: 'single',
    options: PAIN,
  },
  {
    key: 'collect', short: '予定の集め方', title: '予定は、どう集めたい？', kind: 'single',
    options: [
      { code: 'self', label: '自分で探して選びたい' },
      { code: 'suggest', label: 'おすすめを出してほしい' },
      { code: 'auto', label: '条件を決めておいて、自動で入れてほしい' },
    ],
  },
  {
    key: 'like', short: '気に入っている機能', title: 'よく使う・気に入っている機能は？', kind: 'multi', none: 'none',
    options: [
      { code: 'home', label: 'ホームのまとめて見る' },
      { code: 'explore', label: '探す' },
      { code: 'calendar', label: 'カレンダー' },
      { code: 'notify', label: '受付開始・締切の通知' },
      { code: 'birthday', label: '誕生日' },
      { code: 'stamp', label: 'スタンプ' },
      { code: 'theme', label: 'テーマ・着せかえ' },
      { code: 'export', label: 'スマホのカレンダーに入れる' },
      { code: 'post', label: '投稿・＋α' },
      { code: 'none', label: 'まだよく分からない' },
    ],
  },
  // 「お金を払ってでも」は踏み込みすぎなので、気になるものを1つ聞く（柴野 2026-12-05）。
  // まだ無い機能（おまかせ登録・自分用に直す）は「開発中」と書いて混ぜる（柴野）
  {
    key: 'pay', short: '気になるプレミアムの機能', lead: '以下は、プレミアムプランに入ると使える機能です。',
    title: 'いちばん気になっているものは？', kind: 'single',
    options: [
      { code: 'instant', label: '予約受付が始まった瞬間に通知' },
      { code: 'price', label: '値下げ・再入荷の通知' },
      { code: 'new', label: 'グッズやイベントの新着をすぐに確認' },
      { code: 'follow', label: 'フォローできる作品が無制限' },
      { code: 'noads', label: '広告なし' },
      { code: 'sync', label: 'いつものカレンダー（Apple・Google など）に自動で入る' },
      { code: 'look', label: '見た目を変える（AIテーマ・背景画像・文字色・予定の色とアイコン）' },
      { code: 'plan', label: '絞り込み・行く日' },
      { code: 'auto', label: '条件に合う予定が、自動でカレンダーに入る（開発中）' },
      { code: 'mine', label: '予定を自分用に直す（写真・メモ・リンク）（開発中）' },
      { code: 'none', label: '特にない' },
    ],
  },
  {
    key: 'post', short: '投稿', title: '予定を投稿してみたい？', kind: 'single',
    options: [
      { code: 'done', label: 'もう投稿している' },
      { code: 'want', label: 'してみたい' },
      { code: 'view', label: '見るだけでいい' },
    ],
  },
  {
    key: 'postWhy', short: '投稿していない理由', title: 'まだ投稿していない理由は？', kind: 'multi', none: 'none',
    when: (a) => a.post === 'want' || a.post === 'view',
    options: [
      { code: 'hassle', label: '面倒' },
      { code: 'howto', label: 'やり方が分からない' },
      { code: 'wrong', label: '間違えたらと思うと不安' },
      { code: 'others', label: 'ほかの人が入れてくれる' },
      { code: 'none', label: '特にない' },
    ],
  },
  {
    key: 'fix', short: '直してほしいところ', title: '直してほしいところは？', kind: 'multi', none: 'none',
    options: [
      { code: 'few', label: '予定が少ない・作品が足りない' },
      { code: 'wrong', label: '情報が間違っている・古い' },
      { code: 'hard', label: '使い方が分かりにくい' },
      { code: 'notify', label: '通知の量やタイミングが合わない' },
      { code: 'slow', label: '動きが重い' },
      { code: 'ads', label: '広告がじゃま' },
      { code: 'other', label: 'そのほか', free: true },
      { code: 'none', label: '特にない' },
    ],
  },
  { key: 'nps', short: 'すすめたい', title: 'FanHive を友だちにすすめたい？', kind: 'scale' },
  { key: 'free', short: 'ひとこと', title: 'コメントや改善案など、何かあればお願いします！', kind: 'text' },
];

export const SURVEY_TEXT_MAX = 400;

/** 今の答えで出す質問 */
export function visibleQuestions(a: SurveyAnswers): SurveyQuestion[] {
  return SURVEY_QUESTIONS.filter((q) => !q.when || q.when(a));
}

/** 「そのほか」に書いたものを入れる場所 */
export const otherKey = (q: SurveyQuestion): string => `${q.key}_other`;

export function optionsOf(q: SurveyQuestion, a: SurveyAnswers): SurveyOption[] {
  return q.optionsFrom ? q.optionsFrom(a) : q.options ?? [];
}

/**
 * feedbacks の本文にする。上は人が読む行、`#data` の行はダッシュボードが集計に使う（見出し→選んだ文言）。
 * 文言をそのまま入れるので、ダッシュボードは質問の一覧を持たなくてよい（次のアンケートでも触らずに済む）。
 * 本文は2000字で切られるので、自由記述は一番下に置く（切れても集計の行は残る）。
 * 「そのほか」に書いたものも「ひとこと」に入れる（ダッシュボードは「ひとこと: 」から下を読む）。
 */
export function buildSurveyBody(a: SurveyAnswers): string {
  const qs = visibleQuestions(a);
  const data: Record<string, string | string[] | number> = {};
  const lines: string[] = [`【アンケート ${SURVEY_ID}】`];
  let free = '';
  const others: string[] = [];
  for (const q of qs) {
    const v = a[q.key];
    if (q.kind === 'text') { free = typeof v === 'string' ? v.trim() : ''; continue; }
    if (q.kind === 'scale') {
      if (typeof v !== 'number') continue;
      data[q.short] = v;
      lines.push(`${q.short}: ${v}/10`);
      continue;
    }
    const opts = optionsOf(q, a);
    const labelOf = (c: string) => opts.find((o) => o.code === c)?.label ?? c;
    if (q.kind === 'single' && typeof v === 'string') {
      data[q.short] = labelOf(v);
      lines.push(`${q.short}: ${labelOf(v)}`);
    } else if (q.kind === 'multi' && Array.isArray(v) && v.length) {
      data[q.short] = v.map(labelOf);
      lines.push(`${q.short}: ${v.map(labelOf).join(' / ')}`);
    }
    const chosen = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
    const other = a[otherKey(q)];
    if (opts.some((o) => o.free && chosen.includes(o.code)) && typeof other === 'string' && other.trim()) {
      others.push(`［${q.short}・そのほか］${other.trim().slice(0, SURVEY_TEXT_MAX)}`);
    }
  }
  lines.push(`#data ${JSON.stringify(data)}`);
  const tail = [...others, free.slice(0, SURVEY_TEXT_MAX)].filter(Boolean);
  if (tail.length) lines.push(`ひとこと: ${tail.join('\n')}`);
  return lines.join('\n');
}
