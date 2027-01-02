import { useEffect, useRef, useState } from 'react';
import { ImagePlus, MoreHorizontal } from 'lucide-react';
import OptImg from '../ui/OptImg';
import BirthdayArt from './BirthdayArt';
import StampBurst from './StampBurst';
import { haptic } from '../../lib/haptics';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/ConfirmDialog';
import { getBlockedUserIds } from '../../lib/api';
import { hasNativePhotoPicker, pickPhotoFile } from '../../lib/pickPhoto';
import SiteLink from '../SiteLink';
import {
  BIRTHDAY_STAMPS, listBirthdayImages, setBirthdayStamp, uploadBirthdayImage, deleteBirthdayImage, reportBirthdayImage,
  listOfficialStamps, setOfficialStamp, type BirthdayImage, type BirthdayStamp, type StampTally,
} from '../../lib/birthday';

// 誕生日の予定の画像の欄（2026-12-03 柴野）。公式の画像（予定の画像）と、みんなが付けた画像（1人1枚）が自動で流れる。
// 画像ごとに特別なスタンプを押せる（公式の画像にも・押すと画像の上で弾ける）。自分の画像は消せる・差し替えられる。人の画像は通報できる（通報した人の画面から消える）

type Slide = { kind: 'official'; url: string } | { kind: 'user'; img: BirthdayImage };
const AUTO_MS = 3800;

export default function BirthdayGallery({ eventId, name, officialImages, userId, color }: {
  eventId: string; name: string; officialImages: string[]; userId: string | null; color?: string;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [images, setImages] = useState<BirthdayImage[] | null>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [official, setOfficial] = useState<Map<string, StampTally>>(new Map());
  // 押したときの演出（押すたびに key を変えて最初から動かす）
  const [burst, setBurst] = useState<{ key: number; label: string; image: string } | null>(null);
  const burstTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(burstTimer.current), []);

  const load = async () => {
    try {
      const [list, blocked] = await Promise.all([listBirthdayImages(eventId, userId ?? undefined), userId ? getBlockedUserIds(userId).catch(() => []) : []]);
      const b = new Set(blocked);
      setImages(list.filter((i) => !b.has(i.userId)));
    } catch { setImages([]); }
    listOfficialStamps(eventId, userId ?? undefined).then(setOfficial, () => {});
  };
  useEffect(() => { load(); }, [eventId, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = images?.find((i) => i.userId === userId) ?? null;
  // 自分の画像を先頭に。そのあと公式、みんなの画像（新しい順）
  const slides: Slide[] = [
    ...(mine ? [{ kind: 'user' as const, img: mine }] : []),
    ...officialImages.map((url) => ({ kind: 'official' as const, url })),
    ...(images ?? []).filter((i) => i !== mine).map((img) => ({ kind: 'user' as const, img })),
  ];

  // 自動で次へ（触っている間・動きを減らす設定のときは止める）
  useEffect(() => {
    if (slides.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => {
      const el = scroller.current;
      if (!el || paused.current) return;
      const next = (Math.round(el.scrollLeft / el.clientWidth) + 1) % slides.length;
      el.scrollTo({ left: next * el.clientWidth, behavior: next === 0 ? 'auto' : 'smooth' });
    }, AUTO_MS);
    return () => clearInterval(t);
  }, [slides.length]);

  const onScroll = () => { const el = scroller.current; if (el) setIndex(Math.round(el.scrollLeft / el.clientWidth)); };

  const pick = () => {
    if (!userId) { toast('画像を追加するにはログインが必要です'); return; }
    haptic.select();
    // iOS ではファイル入力を押すと「写真を撮る」が出て、カメラの利用目的が無いので落ちる（lib/pickPhoto.ts）。ネイティブは写真ライブラリだけを開く
    if (!hasNativePhotoPicker()) { fileRef.current?.click(); return; }
    void pickPhotoFile().then((res) => {
      if (res.status === 'picked') void onFile(res.file);
      else if (res.status === 'denied') toast('写真へのアクセスが必要です。設定アプリ ＞ FanHive ＞ 写真 で許可してください', 'error');
    });
  };
  const onFile = async (file: File | undefined) => {
    if (!file || !userId) return;
    setBusy(true);
    try {
      await uploadBirthdayImage(eventId, file);
      await load();
      scroller.current?.scrollTo({ left: 0 });
      toast(mine ? '画像を差し替えました' : '画像を追加しました');
    } catch (e) {
      const m = (e as Error).message;
      toast(m === 'not_ready' ? '画像を追加する準備中です。もうしばらくお待ちください' : m === 'too_large' ? '画像が大きすぎて追加できませんでした' : '画像を追加できませんでした', 'error');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const tallyOf = (sl: Slide): StampTally => (sl.kind === 'user' ? sl.img : official.get(sl.url) ?? { counts: {}, mine: null });
  const stamp = async (sl: Slide, st: BirthdayStamp) => {
    if (!userId) { toast('スタンプを押すにはログインが必要です'); return; }
    const t = tallyOf(sl);
    const next = t.mine === st ? null : st;
    const counts = { ...t.counts };
    if (t.mine) counts[t.mine] = Math.max(0, (counts[t.mine] ?? 1) - 1);
    if (next) counts[next] = (counts[next] ?? 0) + 1;
    if (next) {
      haptic.success();
      clearTimeout(burstTimer.current);
      const st = BIRTHDAY_STAMPS.find((x) => x.type === next)!;
      setBurst({ key: Date.now(), label: st.label, image: st.image });
      burstTimer.current = setTimeout(() => setBurst(null), 1400);
    } else haptic.select();
    if (sl.kind === 'user') {
      setImages((l) => l?.map((x) => (x.id === sl.img.id ? { ...x, mine: next, counts } : x)) ?? l);
      await setBirthdayStamp(sl.img.id, userId, next).catch(() => { toast('スタンプを押せませんでした', 'error'); load(); });
    } else {
      setOfficial((m) => new Map(m).set(sl.url, { counts, mine: next }));
      await setOfficialStamp(eventId, sl.url, userId, next).catch(() => { toast('スタンプを押せませんでした', 'error'); load(); });
    }
  };

  const more = async (img: BirthdayImage) => {
    haptic.select();
    if (img.userId === userId) {
      if (!(await confirm({ title: 'この画像を消しますか？', confirmLabel: '消す', destructive: true }))) return;
      await deleteBirthdayImage(img.id).then(load, () => toast('消せませんでした', 'error'));
      return;
    }
    if (!userId) return;
    if (!(await confirm({ title: 'この画像を通報しますか？', message: '人の絵の無断転載・不適切な画像として運営に報告します。この画像はあなたの画面から消えます', confirmLabel: '通報する', destructive: true }))) return;
    try { await reportBirthdayImage(img.id, userId); } catch { toast('送れませんでした', 'error'); return; }
    setImages((l) => l?.filter((x) => x.id !== img.id) ?? l);
    toast('通報しました');
  };

  const cur = slides[Math.min(index, slides.length - 1)];

  return (
    <div>
      <div className="relative rounded-[16px] overflow-hidden aspect-square" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
        {slides.length === 0 ? (
          <BirthdayArt name={name} color={color} className="w-full h-full" />
        ) : (
          <div ref={scroller} onScroll={onScroll}
            onPointerDown={() => { paused.current = true; }} onPointerUp={() => { setTimeout(() => { paused.current = false; }, AUTO_MS); }}
            className="flex w-full h-full overflow-x-auto snap-x snap-mandatory" style={{ scrollbarWidth: 'none' }}>
            {slides.map((s, i) => (
              <div key={s.kind === 'user' ? s.img.id : `o${i}`} className="w-full h-full flex-shrink-0 snap-center flex items-center justify-center">
                <OptImg src={s.kind === 'user' ? s.img.url : s.url} w={828} alt="" loading={i < 2 ? 'eager' : 'lazy'} className="w-full h-full object-contain" />
              </div>
            ))}
          </div>
        )}
        {slides.length > 1 && (
          <div className="absolute bottom-2 inset-x-0 flex justify-center gap-1 pointer-events-none">
            {slides.slice(0, 12).map((_, i) => (
              <span key={i} className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: i === index ? '#fff' : 'rgba(255,255,255,.55)', boxShadow: '0 0 0 .5px rgba(0,0,0,.25), 0 1px 2px rgba(0,0,0,.35)' }} />
            ))}
          </div>
        )}
        {cur?.kind === 'user' && (
          <button onClick={() => more(cur.img)} aria-label={cur.img.userId === userId ? 'この画像を消す' : 'この画像を通報'}
            className="pressable absolute top-2 right-2 w-8 h-8 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'rgba(0,0,0,.45)', color: '#fff' }}>
            <MoreHorizontal size={17} />
          </button>
        )}
        {burst && <StampBurst key={burst.key} label={burst.label} image={burst.image} color={color} />}
        {cur?.kind === 'official' && (
          <span className="absolute top-2 left-2 text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(0,0,0,.5)', color: '#fff' }}>公式</span>
        )}
      </div>

      {/* スタンプ（公式の画像にも、みんなの画像にも）。主役は画像なので、低い1列に（2026-12-04 柴野「高さ幅があり過ぎ」） */}
      {cur && (
        <div className="mt-2 flex gap-1.5">
          {BIRTHDAY_STAMPS.map((st) => {
            const t = tallyOf(cur);
            const on = t.mine === st.type;
            const n = t.counts[st.type] ?? 0;
            return (
              <button key={st.type} onClick={() => stamp(cur, st.type)} aria-pressed={on} aria-label={st.label}
                className="pressable flex-1 h-9 rounded-full flex items-center justify-center gap-1"
                style={on
                  ? { backgroundColor: 'color-mix(in srgb, var(--accent-color) 22%, transparent)', boxShadow: 'inset 0 0 0 2px var(--accent-color)' }
                  : { backgroundColor: 'var(--fill-tertiary)' }}>
                <img src={st.image} alt="" className="stamp w-6 h-6" />
                {n > 0 && <span className="num text-[13px] font-bold leading-none" style={{ color: on ? 'var(--accent-text)' : 'var(--label-secondary)' }}>{n}</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* 主役はみんなの画像なので、追加のボタンは控えめに */}
      <div className="mt-3 flex items-center gap-3">
        <button onClick={pick} disabled={busy}
          className="pressable flex-shrink-0 h-9 px-3.5 rounded-full flex items-center gap-1.5 text-[13px] font-bold disabled:opacity-50"
          style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>
          <ImagePlus size={16} /> {busy ? '追加しています…' : mine ? '画像を差し替え' : '画像を追加'}
        </button>
        <p className="text-[11px] leading-snug text-label-tertiary">自分で描いた絵やグッズの写真を。追加すると<SiteLink path="/terms.html">利用規約</SiteLink>に同意したものとみなされます。</p>
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
    </div>
  );
}
