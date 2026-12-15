import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ImagePlus, History, X, Check } from 'lucide-react';
import { haptic } from '../lib/haptics';
import Layout from '../components/Layout';
import Header from '../components/Header';
import LineLoader from '../components/ui/LineLoader';
import { useToast } from '../components/ui/Toast';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { useTheme, type ThemeDraft } from '../contexts/ThemeContext';
import { usePremium } from '../lib/premium';
import { PRESET_SPECS } from '../design/skins';
import type { ThemeSpec } from '../design/themeSpec';
import { type ContrastReport } from '../design/themeCheck';
import { hasNativePhotoPicker, pickPhoto } from '../lib/pickPhoto';
import { shrinkImage } from '../lib/shrinkImage';
import {
  generateTheme, createUserTheme, updateUserTheme,
  ThemeLimitError, FREE_THEME_LIMIT, tweakLimit, canMakeTheme, markThemeMade,
} from '../lib/userThemes';

// ═══════════════════════════════════════════════════════════════════
// テーマを作る画面。
//
// **プリセットを改造して作るのではない。** 言葉（と、あれば参考画像）を渡すと
// 色・形・書体・質感が丸ごと決まる。7本の軸は AI が埋めるためのもので、
// 使う人に選ばせるものではないので、作る前には一切出さない。
//
// 出来たら**アプリ全体がその見た目に変わる**。他の画面へ見に行っているあいだは
// DraftBar（細い帯）が出て、1タップでここへ戻れる。
// 下書きは画面でなく ThemeContext が持っているので、移動しても消えない。
//
// 版権: 入力した言葉も参考画像も保存しない。残るのは数字と選択肢だけ。
// ═══════════════════════════════════════════════════════════════════

const MAX_REFS = 3;

const PLACEHOLDER = `例）落ち着いた青をメインに。角は丸めで、文字は柔らかめの書体で。
派手にしすぎず、背景の写真が映えるように。`;

function blankDraft(): ThemeDraft {
  // 角丸だけは必ず数字を入れる（null は「アプリ既定の角丸のまま」＝デフォルト専用の意味）
  const spec: ThemeSpec = { ...PRESET_SPECS.classic, name: '新しいテーマ', radius: 12 };
  return { spec, versions: [], index: -1, editingId: null, tweaks: 0, note: '', nameLocked: false };
}

export default function ThemeCreate() {
  const { userThemes, selectUserTheme, reloadUserThemes, draft, setDraft } = useTheme();
  const premium = usePremium();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get('edit');

  const [prompt, setPrompt] = useState('');
  const [refs, setRefs] = useState<{ preview: string; base64: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<ContrastReport[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  // 入った時点で下書きを用意する。手直しなら既にあるテーマから始める。
  // 他の画面を見に行って戻ってきたときは、続きから（下書きを作り直さない）
  useEffect(() => {
    if (draft) return;
    if (editId) {
      const t = userThemes.find(x => x.id === editId);
      if (t) {
        setDraft({
          spec: t.spec,
          versions: [{ spec: t.spec, note: '' }],
          index: 0,
          editingId: t.id,
          tweaks: Number(localStorage.getItem(`fan_theme_tweaks_${t.id}`) ?? 0),
          note: '',
          nameLocked: true,
        });
        return;
      }
      // 一覧がまだ来ていないだけかもしれないので、来るまで待つ
      if (userThemes.length === 0) return;
    }
    setDraft(blankDraft());
  }, [draft, editId, userThemes, setDraft]);

  const spec = draft?.spec ?? null;
  const made = (draft?.versions.length ?? 0) > 0;
  // 無料プランは最初の1回だけ（作りかけの手直しは続けられる）。保存したテーマを言葉で直すのも作り直しなのでプレミアム
  const aiLocked = !premium && !!draft && (draft.editingId ? true : !made && !canMakeTheme(false, userThemes.length));
  const limit = tweakLimit(premium);
  const tweaksLeft = limit - (draft?.tweaks ?? 0);
  const fixedCount = report.filter(r => r.fixed).length;

  /** 一覧から版を選ぶ。選んだら一覧は畳む。保存するのは選んでいる版 */
  const goToVersion = useCallback((i: number) => {
    if (!draft || i < 0 || i >= draft.versions.length) return;
    haptic.select();
    setHistoryOpen(false);
    if (i === draft.index) return;
    setDraft({ ...draft, spec: draft.versions[i].spec, note: draft.versions[i].note, index: i });
  }, [draft, setDraft]);

  const rename = useCallback((name: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      spec: { ...draft.spec, name },
      nameLocked: true,
    });
  }, [draft, setDraft]);

  // ── 参考画像（任意） ─────────────────────────────────────────
  const addImage = useCallback(async (dataUrl: string) => {
    const shrunk = await shrinkImage(dataUrl);
    if (!shrunk) { toast('この画像は読み込めませんでした', 'error'); return; }
    setRefs(prev => prev.length >= MAX_REFS ? prev : [...prev, { preview: dataUrl, base64: shrunk.base64 }]);
  }, [toast]);

  const openPicker = useCallback(async () => {
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    const res = await pickPhoto();
    if (res.status === 'denied') {
      await confirmDialog({
        title: '写真へのアクセスが必要です',
        message: '設定アプリ ＞ FanHive ＞ 写真 で許可すると、参考画像を選べます。',
        hideCancel: true,
      });
      return;
    }
    if (res.status === 'picked') await addImage(res.dataUrl);
  }, [addImage, confirmDialog]);

  const onFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => addImage(ev.target?.result as string);
    reader.readAsDataURL(file);
  }, [addImage]);

  // ── 作る／直す ───────────────────────────────────────────────
  const ask = useCallback(async () => {
    const wish = prompt.trim();
    if (!draft || busy || aiLocked) return;
    if (!wish && refs.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await generateTheme(wish, draft.spec, refs.map(r => r.base64));
      // 名前を自分で付けている人のものは、AIの付ける名前で上書きしない
      const next = draft.nameLocked ? { ...res.spec, name: draft.spec.name } : res.spec;
      // 作った版は**全部残す**。前の版に戻ってから直しても、後ろの版は消さない
      // （いくつか試して見比べ、好きな版を選んで保存できるように）
      setDraft({
        ...draft,
        spec: next,
        versions: [...draft.versions, { spec: next, note: res.note }],
        index: draft.versions.length,
        note: res.note,
        // 最初の1回（作る）は手直しに数えない
        tweaks: made ? draft.tweaks + 1 : draft.tweaks,
      });
      if (!draft.editingId && !made) markThemeMade();
      setReport(res.report);
      setPrompt('');
      setRefs([]);
    } catch (e) {
      setError(e instanceof ThemeLimitError
        ? (e.premium
          ? '今日はこれ以上作れません。明日また試せます'
          : '今日の分を使い切りました。明日また作れます（プレミアムなら1日にもっと作れます）')
        : 'うまく作れませんでした。書き方を変えてもう一度お試しください');
    } finally {
      setBusy(false);
    }
  }, [prompt, refs, draft, busy, made, aiLocked, setDraft]);

  // ── 保存・やめる ─────────────────────────────────────────────
  const save = useCallback(async () => {
    if (!draft) return;
    const { spec: s, editingId, tweaks } = draft;
    if (editingId) {
      if (!await updateUserTheme(editingId, s)) { toast('保存できませんでした', 'error'); return; }
      localStorage.setItem(`fan_theme_tweaks_${editingId}`, String(tweaks));
      await reloadUserThemes();
      selectUserTheme(editingId);
      setDraft(null);
      navigate('/customize', { replace: true });
      toast('保存しました');
      return;
    }
    if (!premium && userThemes.length >= FREE_THEME_LIMIT) {
      toast(`無料で保存できるテーマは${FREE_THEME_LIMIT}つです`, 'error');
      return;
    }
    const created = await createUserTheme(s);
    if (!created) { toast('保存できませんでした', 'error'); return; }
    localStorage.setItem(`fan_theme_tweaks_${created.id}`, String(tweaks));
    await reloadUserThemes();
    selectUserTheme(created.id);
    setDraft(null);
    navigate('/customize', { replace: true });
    toast('保存しました');
  }, [draft, premium, userThemes.length, toast, reloadUserThemes, selectUserTheme, setDraft, navigate]);

  const quit = useCallback(async () => {
    if (made) {
      const ok = await confirmDialog({
        title: '保存せずにやめますか？',
        message: '作ったテーマは残りません。',
        confirmLabel: 'やめる',
        destructive: true,
      });
      if (!ok) return;
    }
    setDraft(null);
    // **履歴から作る画面を消す**。残すと「戻る」でここへ来るたびに下書きが作り直されて、
    // ホームまで戻れなくなる（実機で発生）
    navigate('/customize', { replace: true });
  }, [made, confirmDialog, setDraft, navigate]);

  if (!spec || !draft) return null;

  return (
    <Layout hideBottomTab>
      <Header title={draft.editingId ? 'テーマを直す' : 'テーマを作る'} onBack={quit} />

      <div className="px-4 pt-4 pb-8 flex flex-col gap-4">
        {/* 名前は自分で付け替えられる。付けたらAIの付ける名前で上書きしない */}
        {made && (
          <div className="flex items-center gap-2">
            <input
              value={spec.name}
              onChange={e => rename(e.target.value.slice(0, 24))}
              aria-label="テーマの名前"
              className="flex-1 min-w-0 bg-transparent text-label-primary text-[17px] font-medium outline-none border-b border-subtle focus:border-strong py-1"
            />
            <button
              onClick={() => { haptic.select(); setHistoryOpen(v => !v); }}
              disabled={draft.versions.length <= 1}
              className="flex items-center gap-1 text-[12px] text-label-secondary disabled:opacity-30 pressable flex-shrink-0"
            >
              <History size={13} />版を選ぶ（{draft.versions.length}）
            </button>
          </div>
        )}

        {/* 作った版の一覧。押すとその版になる。保存するのは選んでいる版 */}
        {made && historyOpen && draft.versions.length > 1 && (
          <div className="flex flex-col rounded-xl border border-subtle overflow-hidden">
            {draft.versions.map((v, i) => {
              const on = i === draft.index;
              return (
                <button key={i} onClick={() => goToVersion(i)} aria-pressed={on}
                  className="pressable flex items-center gap-2 px-3 py-2.5 text-left border-b border-subtle last:border-b-0"
                  style={on ? { backgroundColor: 'var(--fill-tertiary)' } : undefined}>
                  <span className="text-[11px] text-label-tertiary w-12 flex-shrink-0">
                    {i === 0 ? '最初' : `${i}回目`}
                  </span>
                  <span className="text-[12px] flex-1 min-w-0 truncate" style={{ color: on ? 'var(--label-primary)' : 'var(--label-secondary)' }}>
                    {v.note || v.spec.name}
                  </span>
                  {on && <Check size={15} className="flex-shrink-0" style={{ color: 'var(--accent-text)' }} strokeWidth={3} />}
                </button>
              );
            })}
          </div>
        )}
        {made && draft.note && <p className="text-label-tertiary text-xs leading-relaxed">{draft.note}</p>}

        {aiLocked && (
          <div className="rounded-xl border border-subtle px-3.5 py-3 flex flex-col gap-2">
            <p className="text-[14px] font-medium">AIテーマは、無料プランでは最初の1回だけ作れます</p>
            <button onClick={() => { haptic.select(); navigate('/premium?from=themes'); }}
              className="self-start text-[13px] font-semibold pressable" style={{ color: 'var(--accent-text)' }}>
              プレミアムを見る
            </button>
          </div>
        )}

        {/* 書き込む欄。ここが主役 */}
        {!aiLocked && <>
        <textarea
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={made ? '直したいところを書いてください（例：もっと落ち着いた色に）' : PLACEHOLDER}
          rows={made ? 3 : 6}
          maxLength={600}
          disabled={busy || (made && tweaksLeft <= 0)}
          className="w-full px-3.5 py-3 rounded-xl bg-bg-secondary border border-subtle text-[14px] leading-relaxed text-input-text placeholder:text-input-placeholder outline-none resize-none disabled:opacity-50"
        />

        {/* 参考画像は任意。無くても作れる */}
        <div className="flex items-center gap-2 flex-wrap">
          {refs.map((r, i) => (
            <div key={i} className="relative">
              <img src={r.preview} alt="" className="w-14 h-14 object-cover rounded-lg border border-subtle" />
              <button
                onClick={() => setRefs(prev => prev.filter((_, j) => j !== i))}
                aria-label="外す"
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center"
                style={{ backgroundColor: 'var(--label-primary)', color: 'var(--bg-primary)' }}
              >
                <X size={11} />
              </button>
            </div>
          ))}
          {refs.length < MAX_REFS && (
            <button
              onClick={openPicker}
              className="w-14 h-14 rounded-lg border border-dashed border-subtle flex flex-col items-center justify-center gap-0.5 pressable"
            >
              <ImagePlus size={15} className="text-label-secondary" />
              <span className="text-[9px] text-label-tertiary">参考画像</span>
            </button>
          )}
          {!hasNativePhotoPicker() && (
            <input ref={fileRef} type="file" accept="image/*" onChange={onFile} className="hidden" />
          )}
        </div>

        {busy && <LineLoader label="AIが色と形を選んでいます…" />}
        {!busy && (
          <button
            onClick={ask}
            disabled={!prompt.trim() && refs.length === 0}
            className="w-full py-3 rounded-xl text-[15px] font-medium disabled:opacity-40 pressable"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}
          >
            {made ? '直す' : '作る'}
          </button>
        )}
        </>}
        {error && <p className="text-xs" style={{ color: 'var(--color-destructive)' }}>{error}</p>}
        {made && !aiLocked && (
          <p className="text-label-tertiary text-xs leading-relaxed">
            {tweaksLeft > 0
              ? `手直しはあと${tweaksLeft}回（1つのテーマにつき${limit}回まで）。`
              : `手直しは${limit}回までです。新しく作り直すと戻ります。`}
          </p>
        )}

        {made && !busy && (
          <button onClick={() => navigate('/explore')} className="text-[12px] text-left pressable" style={{ color: 'var(--accent-color)' }}>
            実際の画面で見てみる
          </button>
        )}

        {!busy && fixedCount > 0 && (
          <p className="text-label-tertiary text-xs leading-relaxed">
            読みにくい組み合わせが{fixedCount}か所あったので、文字の色を自動で寄せました。
          </p>
        )}

        {made && (
          <div className="flex gap-2 pt-2">
            <button onClick={quit} className="flex-1 py-3 rounded-xl bg-fill-tertiary text-[14px] text-label-primary pressable">
              やめる
            </button>
            <button
              onClick={save}
              className="flex-1 py-3 rounded-xl text-[14px] font-medium pressable"
              style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}
            >
              保存する
            </button>
          </div>
        )}

        {made && !premium && !draft.editingId && userThemes.length >= FREE_THEME_LIMIT && (
          <button onClick={() => navigate('/premium?from=themes')} className="text-xs text-left leading-relaxed pressable" style={{ color: 'var(--accent-color)' }}>
            保存できるテーマは無料で{FREE_THEME_LIMIT}つまで。プレミアムなら無制限。
          </button>
        )}
      </div>
    </Layout>
  );
}
