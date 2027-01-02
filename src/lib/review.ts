import { Capacitor } from '@capacitor/core';
import { AppReview } from '@capawesome/capacitor-app-review';
import { supabase } from './supabase';
import { ONBOARDING_KEY } from './constants';
import { surveyShownThisLaunch } from './survey';
import { openInApp } from './openExternal';
import { todayStr } from '../design/tokens';
import { AWAY_MIN_MS, noteShopOpened, noteShopReturned } from './shopReturn';
import type { CalendarEvent } from '../types';

// ストアの評価をお願いする（2026-10-31 柴野）。星のカードは OS のもので、出すかどうかも OS が決める。
// 自前の「評価をお願いします」は出さない。Google は表示の前に質問することを認めておらず、
// ボタンから呼ぶことも勧めていない（回数の上限で何も出ないことがある）。良い場面で黙って呼ぶ。
//
// 良い場面 = うまくいった直後（2026-12-16 見直し。前は「♡が5件たまった」「通知から予定を開いた」で、
// 操作の途中・開いた直後に重なっていた。評価は4件で平均3.0）:
//   ① 月のまとめ画像を保存・共有した（pages/Matome.tsx）
//   ② 通知から開いた予定の買うところを押して、アプリに戻ってきた（締切がまだ過ぎていない予定だけ。締切に間に合った場面）
// 使い始めた次の日からの人だけ、120日に1回まで。

const KEY = 'fan_review_v1';
const DAY_MS = 86_400_000;
// 前は7日。使った日数の真ん中は1日なので、7日待つとほとんどの人に届かない。うまくいった直後だけに絞ったので短くした
const MIN_ACCOUNT_DAYS = 1;
const RETRY_DAYS = 120;
// 操作の直後や画面の切り替えの途中に重ならないよう、少し待つ
const DELAY_MS = 2000;
// 通知から開いた予定を覚えておく長さ
const NOTICE_KEEP_MS = 30 * 60_000;

// likes は前の決まり（♡ 5件）の名残。前に覚えた値を壊さないよう形は残す
type State = { likes: number; askedAt: number };

function load(): State {
  try { return { likes: 0, askedAt: 0, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<State> }; }
  catch { return { likes: 0, askedAt: 0 }; }
}

function save(s: State): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 覚えられなければ次の機会にもう一度呼ぶだけ */ }
}

async function canAsk(now: number): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('AppReview')) return false;
  try { if (!localStorage.getItem(ONBOARDING_KEY)) return false; } catch { return false; }
  if (surveyShownThisLaunch() || now - load().askedAt < RETRY_DAYS * DAY_MS) return false;
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  const { data } = await supabase.auth.getSession();
  const createdAt = data.session?.user.created_at;
  return !!createdAt && now - Date.parse(createdAt) >= MIN_ACCOUNT_DAYS * DAY_MS;
}

// 待っている間に重ねて呼ばれても、頼むのは1回
let waiting = false;

/** 良い場面で呼ぶ。条件に合わなければ何もしない */
export function askReviewLater(): void {
  if (waiting) return;
  waiting = true;
  const run = () => setTimeout(() => {
    // 共有の画面や買うところから戻る途中なら、戻ってきてから
    if (document.visibilityState !== 'visible') {
      document.addEventListener('visibilitychange', function back() {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', back);
        run();
      });
      return;
    }
    const now = Date.now();
    void canAsk(now).then((ok) => {
      if (!ok) return;
      save({ ...load(), askedAt: now });
      return AppReview.requestReview();
    }).catch(() => { /* 出なくても困らない */ }).finally(() => { waiting = false; });
  }, DELAY_MS);
  run();
}

// ② 通知から開いた予定 → 買うところを押した → 戻ってきた
let noticeEvent: { id: string; at: number } | null = null;
/** ask … 評価をお願いしてよい場面 */
let away: { id: string; at: number; ask: boolean; later: boolean } | null = null;
let returnBound = false;

/** 通知を押して予定を開いたときに呼ぶ（path は /item/<id>） */
export function noteOpenedFromNotice(path: string): void {
  const id = /^\/item\/([^/?#]+)/.exec(path)?.[1];
  noticeEvent = id ? { id, at: Date.now() } : null;
}

function onReturn(): void {
  if (!away) return;
  const { id, at, ask, later } = away;
  const gone = Date.now() - at;
  away = null;
  // 日を入れる行が開いた回は、お願いを重ねない
  if (!noteShopReturned(id, gone, later) && ask && gone >= AWAY_MIN_MS) askReviewLater();
}

/** 買うところ（購入先・公式サイト）を開いたときに呼ぶ。later は shopReturn.ts の noteShopReturned と同じ */
export function noteBuyTap(e: CalendarEvent, later = false): void {
  try {
    noteShopOpened(e);
    const ask = Capacitor.isNativePlatform() && noticeEvent?.id === e.id && Date.now() - noticeEvent.at <= NOTICE_KEEP_MS
      && !(e.preorderEnd && e.preorderEnd < todayStr());
    away = { id: e.id, at: Date.now(), ask, later };
    if (returnBound) return;
    returnBound = true;
    // アプリの中のブラウザを閉じたとき（iOS は画面が隠れた扱いにならない）と、別のアプリから戻ったとき
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') onReturn(); });
    if (Capacitor.isPluginAvailable('Browser')) {
      void import('@capacitor/browser').then(({ Browser }) => Browser.addListener('browserFinished', onReturn)).catch(() => { /* 戻りは上で拾う */ });
    }
  } catch { /* 戻りを拾わないだけ。リンクは開く */ }
}

/** マイページの「レビューを書く」の行き先。アプリの中だけ（ブラウザの人には出さない） */
export function storeReviewUrl(): string | null {
  const p = Capacitor.getPlatform();
  if (p === 'ios') return 'https://apps.apple.com/app/id6801161205?action=write-review';
  if (p === 'android') return 'https://play.google.com/store/apps/details?id=jp.llp.fanhive';
  return null;
}

/** ストアのレビューを書く画面を開く（自分から書きたい人向け。OS の星のカードとは別） */
export function openStoreReview(): void {
  const url = storeReviewUrl();
  if (url) void openInApp(url);
}
