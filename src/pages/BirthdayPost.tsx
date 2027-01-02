import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, ImagePlus } from 'lucide-react';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../contexts/AuthContext';
import { haptic } from '../lib/haptics';
import { isComposing } from '../lib/ime';
import { ensureCanSave, supabase } from '../lib/supabase';
import { searchWorks, getOrCreateWork, createEvents, upsertParticipation, listAllParticipatedWorks, type Work } from '../lib/api';
import { peekFollows } from '../lib/mineCache';
import { serializeCategories } from '../lib/constants';
import { uploadBirthdayImage } from '../lib/birthday';
import { hasNativePhotoPicker, pickPhotoFile } from '../lib/pickPhoto';
import { todayStr } from '../design/tokens';
import BirthdayArt from '../components/birthday/BirthdayArt';

// 誕生日を投稿する（下の「＋」から・2026-12-03 柴野）。作品・キャラの名前・誕生日（月日）と、画像（任意）。
// 日付は確かめやすいので、確認を待たずにすぐ公開する。同じキャラの誕生日がもうあれば、新しく作らずにそこへ画像を付ける。
// 予定の日付は「今日以降で一番近いその日」（毎年の分は運営がまとめて入れる）

const inputCls = 'w-full rounded-[12px] px-3 py-2.5 text-[15px] outline-none';
const inputStyle = { backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' };
const labelCls = 'text-[13px] text-label-secondary mb-1 mt-4';
const norm = (s: string) => s.replace(/[\s・･.]/g, '');
/** 改行（完了）でキーボードを閉じる */
const closeOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter' && !isComposing(e)) e.currentTarget.blur(); };
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** 今日以降で一番近い m月d日（2/29 は、うるう年でない年は 2/28 にずらさず次のうるう年まで待たない＝3/1 は使わず 2/28） */
function nextDate(m: number, d: number): string {
  const today = todayStr();
  const y = +today.slice(0, 4);
  const make = (yy: number) => {
    const last = new Date(Date.UTC(yy, m, 0)).getUTCDate();
    return `${yy}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  };
  return make(y) >= today ? make(y) : make(y + 1);
}

export default function BirthdayPost() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const [workName, setWorkName] = useState('');
  const [work, setWork] = useState<Work | null>(null);
  const [matches, setMatches] = useState<Work[]>([]);
  // フォロー中の作品（入れる前に並べて、押すだけで選べるように・2026-12-03 柴野）
  const [follows, setFollows] = useState<Work[]>(() => (user ? peekFollows(user.id) : null) ?? []);
  const [name, setName] = useState('');
  const [month, setMonth] = useState(0);
  const [day, setDay] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  // iOS ではファイル入力を押すと「写真を撮る」が出て、カメラの利用目的が無いので落ちる（lib/pickPhoto.ts）。ネイティブは写真ライブラリだけを開く
  const pickImage = () => {
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    void pickPhotoFile().then((res) => {
      if (res.status === 'picked') setFile(res.file);
      else if (res.status === 'denied') toast('写真へのアクセスが必要です。設定アプリ ＞ FanHive ＞ 写真 で許可してください', 'error');
    });
  };

  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1); else navigate('/', { replace: true });
  };

  useEffect(() => {
    if (!user) return;
    listAllParticipatedWorks(user.id).then(setFollows, () => {});
  }, [user]);

  useEffect(() => {
    const q = workName.trim();
    if (!q || work?.name === q) { setMatches([]); return; }
    let alive = true;
    const t = setTimeout(() => { searchWorks(q).then((r) => alive && setMatches(r.slice(0, 5))).catch(() => {}); }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [workName, work]);

  const ready = !!workName.trim() && !!norm(name) && month > 0 && day > 0 && !busy;

  const send = async () => {
    if (!ready) return;
    if (!user) { toast('投稿するにはログインが必要です'); return; }
    haptic.select();
    setBusy(true);
    try {
      await ensureCanSave();
      const w = work?.name === workName.trim() ? work : await getOrCreateWork(workName.trim());
      const date = nextDate(month, day);
      const charName = name.trim();
      // 同じ作品・同じ日・同じ名前の誕生日がもうあれば、そこへ（題名の空白・「の」の有無は見ない）
      const { data: same } = await supabase.from('events').select('id, title, category')
        .eq('work_id', w.id).eq('event_date', date).eq('pool', 0).like('category', '%誕生日%');
      const hit = (same ?? []).find((e) => norm((e.title as string).replace(/\s*の?誕生日$/, '')) === norm(charName));
      const id = hit ? (hit.id as string) : (await createEvents(w.id, [{
        title: `${charName}の誕生日`, date, category: serializeCategories(['誕生日']), type: 'event',
      } as Parameters<typeof createEvents>[1][number]], user.id))[0];
      if (!hit) await upsertParticipation(w.id, user.id).catch(() => {});
      if (file) {
        try { await uploadBirthdayImage(id, file); }
        catch (e) { toast((e as Error).message === 'not_ready' ? '投稿しました。画像はまだ付けられません' : '投稿しました。画像は付けられませんでした'); }
      }
      if (hit) toast('同じ誕生日がもう投稿されています');
      navigate(`/item/${id}`, { replace: true });
    } catch {
      toast('投稿できませんでした。時間をおいてお試しください', 'error');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app">
        <div className="sticky top-0 z-20 flex items-center gap-1 px-3 py-2.5 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 10px)' }}>
          <button onPointerDown={(e) => e.preventDefault()} onClick={goBack} aria-label="閉じる" className="pressable tap-44 p-1"><X size={22} /></button>
          <span className="flex-1 font-bold">誕生日を投稿</span>
          <button onClick={send} disabled={!ready} className="pressable tap-h44 px-3 py-1.5 rounded-full text-[13px] font-bold"
            style={ready ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
            {busy ? '投稿中…' : '投稿'}
          </button>
        </div>

        <div className="px-4 pb-10">
          <div className={labelCls}>作品名 <span style={{ color: 'var(--color-destructive)' }}>*</span></div>
          <input value={workName} onChange={(e) => { setWorkName(e.target.value); setWork(null); }} placeholder="作品名" enterKeyHint="done" onKeyDown={closeOnEnter} className={inputCls} style={inputStyle} />
          {!workName.trim() && follows.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {follows.slice(0, 12).map((w) => (
                <button key={w.id} onClick={() => { haptic.select(); setWorkName(w.name); setWork(w); setMatches([]); }}
                  className="pressable relative after:absolute after:-inset-[2.5px] text-[13px] px-2.5 py-1 rounded-full" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>
                  {w.name}
                </button>
              ))}
            </div>
          )}
          {matches.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {matches.map((w) => (
                <button key={w.id} onClick={() => { haptic.select(); setWorkName(w.name); setWork(w); setMatches([]); }}
                  className="pressable relative after:absolute after:-inset-[2.5px] text-[13px] px-2.5 py-1 rounded-full" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>
                  {w.name}
                </button>
              ))}
            </div>
          )}

          <div className={labelCls}>キャラの名前 <span style={{ color: 'var(--color-destructive)' }}>*</span></div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="キャラの名前" enterKeyHint="done" onKeyDown={closeOnEnter} className={inputCls} style={inputStyle} />

          <div className={labelCls}>誕生日 <span style={{ color: 'var(--color-destructive)' }}>*</span></div>
          <div className="flex items-center gap-2">
            <select value={month} onChange={(e) => { setMonth(+e.target.value); if (day > DAYS[+e.target.value - 1]) setDay(0); }} className={inputCls} style={{ ...inputStyle, width: 110 }} aria-label="月">
              <option value={0}>月</option>
              {DAYS.map((_, i) => <option key={i} value={i + 1}>{i + 1}月</option>)}
            </select>
            <select value={day} onChange={(e) => setDay(+e.target.value)} className={inputCls} style={{ ...inputStyle, width: 110 }} aria-label="日" disabled={!month}>
              <option value={0}>日</option>
              {Array.from({ length: month ? DAYS[month - 1] : 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}日</option>)}
            </select>
          </div>

          <div className={labelCls}>画像（任意）</div>
          <p className="text-[13px] text-label-secondary mb-2">自分で描いたファンアートや、グッズの写真を投稿して盛り上げよう！</p>
          <button onClick={pickImage}
            className="pressable relative w-40 aspect-square rounded-[16px] overflow-hidden flex items-center justify-center"
            style={{ backgroundColor: 'var(--fill-tertiary)' }} aria-label={file ? '画像を選び直す' : '画像を追加'}>
            {preview ? <img src={preview} alt="" className="w-full h-full object-cover" />
              : norm(name) ? <BirthdayArt name={name.trim()} className="w-full h-full opacity-60" />
              : <ImagePlus size={26} className="text-label-tertiary" />}
            {!preview && <span className="absolute bottom-2 text-[13px] font-bold px-2.5 py-1 rounded-full" style={{ backgroundColor: 'rgba(0,0,0,.55)', color: '#fff' }}>画像を追加</span>}
          </button>
          {file && <button onClick={() => { haptic.select(); setFile(null); }} className="pressable mt-1.5 text-[13px] text-label-secondary">画像を外す</button>}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        </div>
      </div>
    </div>
  );
}
