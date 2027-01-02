import { ensureCanSave, supabase } from './supabase';

// 端末ローカルにしか無かったユーザーデータを、アカウント（uid）に紐づけてサーバーに置く。
//
// 背景: 重要マーク・通知ベル・非表示作品・作品ごとの色は localStorage だけに存在していたため、
//   ・別端末でログインしても引き継がれない（連携の「デバイス間引き継ぎ」が片手落ち）
//   ・ログアウトすると復元できない（消えたように見える）
// という2つの問題があった。ここでサーバーを正にすることで「ログインすれば必ず戻る」が成立する。
//
// 方針: localStorage は今まで通り即時の読み書き先（＝速い）。サーバーへは fire-and-forget で追随させ、
//   起動時に一度だけ引き戻す。失敗しても既存動作を壊さない（握りつぶす）。
//
// 注意: キー名はここが正。constants.ts から import すると循環参照になるため、あえて文字列で持つ。

const TABLE = 'user_app_state';
/** AuthContext の SYNCED_ONCE_KEY と同じ（この端末で一度でも同期したか） */
const SYNCED_ONCE_KEY = 'fan_app_state_synced_v1';
/** 手元を正にして上げ直すのを済ませたか（1回だけ行う） */
const LOCAL_WINS_KEY = 'fan_app_state_local_wins_v1';

const KEYS = {
  important_event_ids: 'fan_important_event_ids',
  bell_event_ids:      'fan_bell_event_ids',
  notify_event_ids:    'fan_notify_event_ids',
  hidden_work_ids:     'fan_hidden_work_ids',
  work_colors:         'fan_work_colors',
  muted_event_ids:     'fan_muted_event_ids',
  muted_work_ids:      'fan_muted_work_ids',
  work_images:         'fan_work_images',
  work_settings:       'fan_work_settings',
  work_order:          'fan_work_order',
  seen_event_ids:      'fan_seen_event_ids',
  streak:              'fan_streak',
  story_since:         'fan_story_since',
  dismissed_event_ids: 'fan_dismissed_event_ids',
  tentative_dates:     'fan_tentative_dates',
} as const;

export type AppStateColumn = keyof typeof KEYS;

/** まだ本番にSQLを流していない列。ここに入れておくと、列が無い環境でも同期が止まらない。
 *  流したら空にする（work_settings / work_order は 2026-09-21 に流し済み）。 */
// sql/2026-10-04-home-story.sql は 2026-10-04 に柴野が本番に流した。
// dismissed_event_ids・tentative_dates（sql/2026-11-07-dismissed-events.sql）は 2026-11-07 に柴野が本番に流した
const PENDING_COLS: AppStateColumn[] = [];

// 配列で持つもの（それ以外＝work_colors / work_images はオブジェクト）
const IS_ARRAY: Record<AppStateColumn, boolean> = {
  important_event_ids: true,
  bell_event_ids:      true,
  notify_event_ids:    true,
  hidden_work_ids:     true,
  work_colors:         false,
  muted_event_ids:     true,
  muted_work_ids:      true,
  work_images:         false,
  work_settings:       false,
  work_order:          true,
  seen_event_ids:      true,
  streak:              false,
  story_since:         false,
  dismissed_event_ids: true,
  tentative_dates:     false,
};

function readLocal(col: AppStateColumn): unknown {
  try {
    const raw = localStorage.getItem(KEYS[col]);
    if (raw == null) return IS_ARRAY[col] ? [] : {};
    return JSON.parse(raw);
  } catch {
    return IS_ARRAY[col] ? [] : {};
  }
}

function writeLocal(col: AppStateColumn, value: unknown): void {
  try { localStorage.setItem(KEYS[col], JSON.stringify(value)); } catch { /* noop */ }
}

function isEmpty(v: unknown): boolean {
  if (Array.isArray(v)) return v.length === 0;
  if (v && typeof v === 'object') return Object.keys(v).length === 0;
  return v == null;
}

let currentUserId: string | null = null;
let synced = false;
let syncEnabled = false;

export function setAppStateUser(userId: string | null): void {
  currentUserId = userId;
}

/**
 * 端末設定のサーバー同期を使うか。ログイン中は全員 true（2026-08-14 に有料から外した）。
 * 無効のあいだは localStorage だけで完結し、サーバーには一切書かない・読まない。
 */
export function setAppStateSync(enabled: boolean): void {
  syncEnabled = enabled;
  if (!enabled) synced = false; // 同期していない＝ログアウト時にローカルを消してはいけない
}

/**
 * アカウント切替時に端末から捨てる。**同期が成功している場合のみ**捨てる。
 * 未同期（SQL未適用・オフライン等）で消すと、サーバーに写しが無いまま失われるため。
 */
export function clearSyncedAppState(): void {
  keepUnsent(null);
  if (!synced) return;
  for (const key of Object.values(KEYS)) {
    try { localStorage.removeItem(key); } catch { /* noop */ }
  }
}

// 送れなかった項目。圏外でベルを押してそのまま閉じると、次の起動でサーバーの値に上書きされ、通知が黙って消えていた（2027-01-03）。
// 人が押した時だけ変わる物に限る（色や連続記録は開いただけでも送るので、入れると、ほかの端末で選んだ物を上書きする）
const KEEP_UNSENT: AppStateColumn[] = ['notify_event_ids', 'bell_event_ids', 'muted_event_ids', 'dismissed_event_ids'];
const UNSENT_KEY = 'fan_app_state_unsent';
type Unsent = { user: string; cols: AppStateColumn[] };
function readUnsent(userId: string): AppStateColumn[] {
  try {
    const v = JSON.parse(localStorage.getItem(UNSENT_KEY) ?? 'null') as Unsent | null;
    // 手元の値が無い項目は数えない（空で上書きしてしまう）
    return v?.user === userId ? v.cols.filter((c) => c in KEYS && localStorage.getItem(KEYS[c]) !== null) : [];
  } catch { return []; }
}
function keepUnsent(v: Unsent | null): void {
  try { if (v?.cols.length) localStorage.setItem(UNSENT_KEY, JSON.stringify(v)); else localStorage.removeItem(UNSENT_KEY); } catch { /* noop */ }
}
/** 項目ごとの、変えた回数。送っている間にまた変えた分を「送れた」にしないため */
const turns = new Map<AppStateColumn, number>();
function sentAppState(userId: string, cols: AppStateColumn[], at: Map<AppStateColumn, number>): void {
  keepUnsent({ user: userId, cols: readUnsent(userId).filter((c) => !cols.includes(c) || turns.get(c) !== at.get(c)) });
}

/** 1項目をサーバーへ反映（fire-and-forget）。ローカル保存の直後に呼ぶ。 */
export function pushAppState(col: AppStateColumn, value: unknown): void {
  const userId = currentUserId;
  if (!userId || !syncEnabled) return;
  turns.set(col, (turns.get(col) ?? 0) + 1);
  const at = new Map(turns);
  if (KEEP_UNSENT.includes(col)) keepUnsent({ user: userId, cols: [...new Set([...readUnsent(userId), col])] });
  void supabase
    .from(TABLE)
    .upsert({ user_id: userId, [col]: value, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .then(({ error }) => { if (!error && currentUserId === userId) sentAppState(userId, [col], at); }, () => {});
}

/** 今の人（未ログインなら null） */
export const appStateUser = (): string | null => currentUserId;

/** pushAppState と同じ。届いたかを知りたいときに使う */
export async function pushAppStateDone(col: AppStateColumn, value: unknown): Promise<boolean> {
  if (!currentUserId || !syncEnabled) return false;
  try {
    await ensureCanSave();
    const { error } = await supabase
      .from(TABLE)
      .upsert({ user_id: currentUserId, [col]: value, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    return !error;
  } catch { return false; }
}

/** 1項目の今のサーバーの値。読めなければ null（値が無いのは { value: null }） */
export async function readAppState(col: AppStateColumn): Promise<{ value: unknown } | null> {
  if (!currentUserId || !syncEnabled) return null;
  try {
    const { data, error } = await supabase.from(TABLE).select(col).eq('user_id', currentUserId).maybeSingle();
    return error ? null : { value: (data as Record<string, unknown> | null)?.[col] ?? null };
  } catch { return null; }
}

/**
 * 起動時の同期。サーバーに値があればそれを採用し、無ければ手元の値を初回アップロードする。
 * 「サーバーに列が null＝一度も同期していない」なので、既存ユーザーの端末データが消えることはない。
 */
export async function syncAppState(userId: string): Promise<void> {
  currentUserId = userId;
  if (!syncEnabled) return;
  try {
    // 列は KEYS から組み立てる（列を足したときに書き換え漏れが起きないように）。
    // ただし新しい列のSQLが未適用の環境では select ごと失敗するので、旧列だけで一度だけ retry する
    // （ここで諦めると既存の同期まで止まってしまう）。
    const ALL_COLS = (Object.keys(KEYS) as AppStateColumn[]).join(',');
    const OLD_COLS = (Object.keys(KEYS) as AppStateColumn[]).filter(c => !PENDING_COLS.includes(c)).join(',');
    let { data, error } = await supabase.from(TABLE).select(ALL_COLS).eq('user_id', userId).maybeSingle();
    if (error) {
      ({ data, error } = await supabase.from(TABLE).select(OLD_COLS).eq('user_id', userId).maybeSingle());
    }
    if (error) return;

    const row = (data ?? null) as Record<string, unknown> | null;
    const upload: Record<string, unknown> = {};
    const unsent = readUnsent(userId), at = new Map(turns);
    keepUnsent({ user: userId, cols: unsent });   // 前の人の分は捨てる
    // 2026-09-20 まで、無料の人は起動後の変更がサーバーに届いていなかった（AuthContext 参照）。
    // その端末で前に同期したことがあるなら手元が最新なので、一度だけ手元を正としてサーバーへ上げ直す。
    const localWins = localStorage.getItem(LOCAL_WINS_KEY) !== userId && localStorage.getItem(SYNCED_ONCE_KEY) === userId;

    for (const col of Object.keys(KEYS) as AppStateColumn[]) {
      const server = row ? row[col] : null;
      // 見た予定は増えるだけのものなので、サーバーで上書きせず両方を合わせる。上書きすると、
      // 上げ損ねた分（最後に見てすぐ閉じた分）が次の起動で未読に戻る（2026-10-04「全部見たのに1件残る」）
      if (col === 'seen_event_ids' && Array.isArray(server)) {
        const local = readLocal(col) as string[];
        const merged = [...new Set([...(server as string[]), ...local])].slice(-5000);
        writeLocal(col, merged);
        if (merged.length > (server as string[]).length) upload[col] = merged;
        continue;
      }
      if (unsent.includes(col)) { upload[col] = readLocal(col); continue; }
      // 仮置き・当落などの日は、送れなかった分を tentative.ts が覚えていて後で重ねるので、手元を正にしない
      // （正にすると、その間にほかの端末で入れた日が消える）
      const keepLocal = localWins && col !== 'tentative_dates';
      const local = keepLocal ? readLocal(col) : null;
      if (keepLocal && !isEmpty(local)) {
        upload[col] = local;
      } else if (server == null) {
        // 未同期の項目。手元の値をサーバーへ上げる（空なら上げる必要もない）
        const local = readLocal(col);
        if (!isEmpty(local)) upload[col] = local;
      } else {
        writeLocal(col, server);
      }
    }

    if (Object.keys(upload).length > 0) {
      const send = (cols: Record<string, unknown>) => supabase
        .from(TABLE)
        .upsert({ user_id: userId, ...cols, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      let { error: upErr } = await send(upload);
      if (upErr) {
        // 新しい列のSQLが未適用なら、その列を落として残りだけ上げる
        const rest = Object.fromEntries(Object.entries(upload).filter(([k]) => !PENDING_COLS.includes(k as AppStateColumn)));
        if (Object.keys(rest).length === 0) return;
        ({ error: upErr } = await send(rest));
        if (upErr) return;
      }
    }
    sentAppState(userId, unsent, at);
    if (localWins) { try { localStorage.setItem(LOCAL_WINS_KEY, userId); } catch { /* noop */ } }
    synced = true;
    // サーバーの値で手元を書き換えたので、覚えている値を読み直してもらう（dismissed.ts）
    window.dispatchEvent(new Event('fan-app-state-synced'));
  } catch {
    // オフライン・テーブル未作成でもアプリは通常どおり動く（ローカルが正のまま）
  }
}
