import { useEffect, useRef, useState } from 'react';
import { ImagePlus, MoreHorizontal } from 'lucide-react';
import OptImg from '../ui/OptImg';
import BirthdayArt from './BirthdayArt';
import { haptic } from '../../lib/haptics';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/ConfirmDialog';
import { getBlockedUserIds } from '../../lib/api';
import {
  BIRTHDAY_STAMPS, listBirthdayImages, setBirthdayStamp, uploadBirthdayImage, deleteBirthdayImage, reportBirthdayImage,
  type BirthdayImage, type BirthdayStamp,
} from '../../lib/birthday';

// 誕生日の予定の画像の欄（2026-12-03 柴野）。公式の画像（予定の画像）と、みんなが付けた画像（1人1枚）が自動で流れる。
// 画像ごとに特別なスタンプを押せる。自分の画像は消せる・差し替えられる。人の画像は通報できる（通報した人の画面から消える）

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

  const load = async () => {
    try {
      const [list, blocked] = await Promise.all([listBirthdayImages(eventId, userId ?? undefined), userId ? getBlockedUserIds(userId).catch(() => []) : []]);
      const b = new Set(blocked);
      setImages(list.filter((i) => !b.has(i.userId)));
    } catch { setImages([]); }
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
    fileRef.current?.click();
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
      toast(m === 'not_ready' ? '画像を追加する準備中です。もうしばらくお待ちください' : m === 'too_large' ? '画像が大きすぎて追加できませんでした' : '画像を追加できませんでした');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const stamp = async (img: BirthdayImage, s: BirthdayStamp) => {
    if (!userId) { toast('スタンプを押すにはログインが必要です'); return; }
    haptic.select();
    const next = img.mine === s ? null : s;
    const counts = { ...img.counts };
    if (img.mine) counts[img.mine] = Math.max(0, (counts[img.mine] ?? 1) - 1);
    if (next) counts[next] = (counts[next] ?? 0) + 1;
    setImages((l) => l?.map((x) => (x.id === img.id ? { ...x, mine: next, counts } : x)) ?? l);
    await setBirthdayStamp(img.id, userId, next).catch(() => { toast('スタンプを押せませんでした'); load(); });
  };

  const more = async (img: BirthdayImage) => {
    haptic.select();
    if (img.userId === userId) {
      if (!(await confirm({ title: 'この画像を消しますか？', confirmLabel: '消す', destructive: true }))) return;
      await deleteBirthdayImage(img.id).then(load, () => toast('消せませんでした'));
      return;
    }
    if (!userId) return;
    if (!(await confirm({ title: 'この画像を通報しますか？', message: '人の絵の無断転載・不適切な画像として運営に報告します。この画像はあなたの画面から消えます', confirmLabel: '通報する', destructive: true }))) return;
    await reportBirthdayImage(img.id, userId).catch(() => {});
    setImages((l) => l?.filter((x) => x.id !== img.id) ?? l);
    toast('通報しました');
  };

  const cur = slides[Math.min(index, slides.length - 1)];

  return (
    <div>
      <div className="relative rounded-[18px] overflow-hidden aspect-square" style={{ backgroundColor: 'var(--fill-quaternary)' }}>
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
        {cur?.kind === 'official' && (
          <span className="absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(0,0,0,.5)', color: '#fff' }}>公式</span>
        )}
      </div>

      {/* スタンプ（みんなの画像のときだけ） */}
      {cur?.kind === 'user' && (
        <div className="mt-2.5 flex gap-1.5 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
          {BIRTHDAY_STAMPS.map((s) => {
            const on = cur.img.mine === s.type;
            const n = cur.img.counts[s.type] ?? 0;
            return (
              <button key={s.type} onClick={() => stamp(cur.img, s.type)} aria-pressed={on}
                className="pressable flex-shrink-0 h-8 px-3 rounded-full text-[13px] font-extrabold flex items-center gap-1.5"
                style={on
                  ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }
                  : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>
                {s.label}{n > 0 && <span className="num text-[12px] opacity-80">{n}</span>}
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
        <p className="text-[11px] leading-snug text-label-tertiary">自分で描いたファンアートや、グッズの写真を投稿して盛り上げよう！</p>
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
    </div>
  );
}
