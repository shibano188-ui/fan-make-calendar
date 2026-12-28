import { useState, useEffect } from 'react';
import { X, ExternalLink, Crown, Ban } from 'lucide-react';
import { getUserPublicProfile, getProfileExtras, type ProfileExtras } from '../lib/api';
import { calcTitle, calcGrade, calcRadarData, type AchievementStats } from '../lib/achievements';
import FanStarChart from './FanStarChart';
import CardImage from './card/CardImage';
import { profileArt } from '../lib/card/cards';
import { safeHref } from '../lib/url';
import { useAuth } from '../contexts/AuthContext';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { useConfirm } from './ui/ConfirmDialog';
import { useToast } from './ui/Toast';
import { ANON_NAME, isOfficialUser } from '../lib/constants';
import OfficialBadge from './ui/OfficialBadge';
import { listWorkNushi, shortWorkName } from '../lib/ranking';
import { useBackToClose } from '../lib/backStack';

interface Profile {
  displayName: string | null;
  xUrl: string | null;
  avatarEmoji: string | null;
  postedCount: number;
  receivedLikes: number;
  likesGiven: number;
  works: number;
  birthdayPosts: number;
}

export default function UserProfileModal({
  userId,
  workId,
  workName,
  onClose,
  onBlocked,
}: {
  userId: string;
  /** いま見ている投稿の作品。渡すと「この作品のヌシか」だけをバッジに出す。
   *  パネルが狭いので、他の作品のヌシは出さない（仕様）。 */
  workId?: string;
  workName?: string;
  onClose: () => void;
  /** ブロックが成立したとき。開いていた投稿はもう見えないので、呼び出し側で画面を離れる */
  onBlocked?: () => void;
}) {
  // Android の戻るで閉じる（前は、ホーム・探す・カレンダー・マイページの上で開いているとアプリごと終わっていた）
  useBackToClose(true, onClose);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [extras, setExtras] = useState<ProfileExtras | null>(null);
  // 推しカードの絵が作れなかった時（圏外など）は、前からある字だけの札とファンスターに戻す
  const [cardFailed, setCardFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const { isBlocked, block, unblock } = useHiddenContent(user?.id);
  const confirm = useConfirm();
  const toast = useToast();
  const [working, setWorking] = useState(false);
  const [isNushi, setIsNushi] = useState(false);
  const isSelf = !!user && user.id === userId;
  const blocked = isBlocked(userId);

  useEffect(() => {
    // 推しカードかファンスターかは extras で決まる。両方そろってから出す（途中で入れ替わらないように）
    Promise.all([
      getUserPublicProfile(userId).then(setProfile).catch(() => setProfile(null)),
      getProfileExtras(userId).then(setExtras).catch(() => {}),
    ]).finally(() => setLoading(false));
    if (workId) {
      listWorkNushi(workId)
        .then((ns) => setIsNushi(ns.some((n) => n.userId === userId)))
        .catch(() => {});
    }
  }, [userId, workId]);

  const name = profile?.displayName ?? ANON_NAME;
  // 推しか好きな作品を書いている人は、推しカードで見せる（荷札・最初の色）。買う物・値段・写真は端末の中だけなので出ない
  const card = cardFailed ? null : profileArt(extras, profile?.displayName ?? '');
  const initials = name.slice(0, 2).toUpperCase();

  const achStats: AchievementStats | null = profile
    ? {
        posted: profile.postedCount,
        received: profile.receivedLikes,
        likesGiven: profile.likesGiven,
        works: profile.works,
        birthdayPosts: profile.birthdayPosts,
      }
    : null;

  const title = achStats ? calcTitle(achStats) : null;
  const grade = achStats ? calcGrade(achStats) : null;
  const radar = achStats ? calcRadarData(achStats) : null;

  const onToggleBlock = async () => {
    if (!user || working) return;
    if (blocked) {
      setWorking(true);
      const ok = await unblock(userId).then(() => true).catch(() => false);
      setWorking(false);
      toast(ok ? `${name}さんのブロックを解除しました` : '解除できませんでした。通信を確かめてください');
      return;
    }
    const ok = await confirm({
      title: `${name}さんをブロックしますか？`,
      message: 'この人の投稿が表示されなくなります。相手には通知されません',
      confirmLabel: 'ブロックする',
      destructive: true,
    });
    if (!ok) return;
    setWorking(true);
    const done = await block(userId).then(() => true).catch(() => false);
    setWorking(false);
    if (!done) {
      // 成功したように見せてはいけない（相手の投稿は消えていない）
      toast('ブロックできませんでした。通信を確かめてください');
      return;
    }
    toast(`${name}さんをブロックしました`);
    onBlocked?.();
  };

  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center px-6">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} style={{ animation: 'fadeIn 0.2s ease both' }} />
      <div
        className="relative w-full max-w-sm max-h-[calc(100dvh-48px)] rounded-[16px] overflow-y-auto overscroll-contain shadow-xl"
        style={{
          backgroundColor: 'var(--bg-primary)',
          animation: 'confirmIn 0.24s cubic-bezier(0.34,1.2,0.64,1) both',
        }}
      >
        <button
          onClick={onClose}
          className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center rounded-full text-label-tertiary active:opacity-60"
          style={{ backgroundColor: 'var(--bg-secondary)' }}
        >
          <X size={16} />
        </button>

        {loading ? (
          <div className="p-10 flex justify-center">
            <div
              className="w-6 h-6 rounded-full border-2 animate-spin"
              style={{ borderColor: 'var(--label-tertiary)', borderTopColor: 'var(--label-primary)' }}
            />
          </div>
        ) : (
          <div className="p-6 pt-5">
            {/* アバター（＋一言の吹き出し）＋名前 */}
            <div className="flex flex-col items-center gap-2 mb-4">
              <div className={`flex items-center gap-3 ${extras?.bio ? 'self-stretch justify-center' : ''}`}>
                <div
                  className="w-16 h-16 rounded-full flex items-center justify-center flex-shrink-0"
                  style={{ backgroundColor: 'var(--accent-color)' }}
                >
                  {profile?.avatarEmoji ? (
                    <span className="text-3xl leading-none">{profile.avatarEmoji}</span>
                  ) : (
                    <span className="text-xl font-bold" style={{ color: 'var(--accent-on)' }}>{initials}</span>
                  )}
                </div>
                {/* 一言コメント: アイコンから生える吹き出し */}
                {extras?.bio && (
                  <div className="relative min-w-0 rounded-[16px] px-3 py-2"
                    style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                    <span className="absolute top-1/2 -left-[5px] -translate-y-1/2 w-2.5 h-2.5 rotate-45"
                      style={{ backgroundColor: 'var(--fill-tertiary)' }} />
                    <p className="relative text-[13px] leading-snug text-label-primary break-words">{extras.bio}</p>
                  </div>
                )}
              </div>
              <p className="text-label-primary font-bold text-lg leading-tight flex items-center gap-1">{name}{isOfficialUser(userId) && <OfficialBadge size={17} />}</p>

              {/* 称号バッジ＋グレード */}
              {title && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[13px] font-bold"
                    style={{ background: 'linear-gradient(135deg, var(--accent-color), color-mix(in srgb, var(--accent-color) 55%, #ff8a00))', color: 'var(--accent-on)', boxShadow: '0 1px 6px color-mix(in srgb, var(--accent-color) 45%, transparent)' }}>
                    <Crown size={13} strokeWidth={2.5} /> {title}
                  </span>
                  {grade !== null && <span className="text-[13px] text-label-tertiary">Gr.{grade}</span>}
                </div>
              )}
              {/* ヌシは既存の称号と行を分ける。狭いので、いま見ている作品のぶんだけ */}
              {isNushi && workName && (
                <div className="mt-1">
                  <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold"
                    style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 16%, transparent)', color: 'var(--accent-text)' }}>
                    <Crown size={10} strokeWidth={2.5} />{shortWorkName(workName)}のヌシ
                  </span>
                </div>
              )}

              {/* 推し・好きな作品 */}
              {!card && (extras?.oshi || extras?.favWorks) && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {extras?.oshi && <span className="px-2 py-0.5 rounded-full text-[11px]" style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 16%, transparent)', color: 'var(--accent-text)' }}>推し: {extras.oshi}</span>}
                  {extras?.favWorks && <span className="px-2 py-0.5 rounded-full text-[11px]" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)' }}>好きな作品: {extras.favWorks}</span>}
                </div>
              )}

              {profile?.xUrl && (
                <a
                  href={safeHref(profile.xUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full text-sm active:opacity-60"
                  style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)' }}
                >
                  <ExternalLink size={13} />X でフォロー
                </a>
              )}
            </div>

            {card && (
              <div className="mx-auto mb-4 w-[68%]">
                <CardImage art={card} look={{ style: 'nifuda', ink: 'kinari' }} alt="推しカード" onDraw={(b) => { if (!b) setCardFailed(true); }} />
              </div>
            )}
            {/* ファンスター（推しカードの無い人） */}
            {!card && radar && (
              <div className="rounded-[16px] mb-3 px-1 mx-auto w-full" style={{ backgroundColor: 'var(--bg-secondary)', maxWidth: 220 }}>
                <FanStarChart data={radar} size={190} />
              </div>
            )}

            {/* 統計 */}
            <div className="grid grid-cols-2 gap-3">
              <div
                className="rounded-[16px] px-4 py-4 flex flex-col gap-1"
                style={{ backgroundColor: 'var(--bg-secondary)' }}
              >
                <span className="text-label-tertiary text-[11px]">投稿した予定</span>
                <span className="text-label-primary text-2xl font-bold leading-tight">
                  {profile?.postedCount ?? 0}
                  <span className="text-label-tertiary text-xs font-normal ml-0.5">件</span>
                </span>
              </div>
              <div
                className="rounded-[16px] px-4 py-4 flex flex-col gap-1"
                style={{ backgroundColor: 'var(--bg-secondary)' }}
              >
                <span className="text-label-tertiary text-[11px]">もらったいいね</span>
                <span className="text-label-primary text-2xl font-bold leading-tight">
                  {profile?.receivedLikes ?? 0}
                </span>
              </div>
            </div>

            {/* ブロック（自分のプロフィールと、FanHive公式には出さない） */}
            {!isSelf && user && !isOfficialUser(userId) && (
              <div className="mt-4 flex justify-center">
                <button
                  onClick={onToggleBlock}
                  disabled={working}
                  className="pressable inline-flex items-center gap-1.5 text-[13px] disabled:opacity-50"
                  style={{ color: blocked ? 'var(--label-secondary)' : 'var(--color-destructive)' }}
                >
                  <Ban size={13} />
                  {blocked ? 'ブロックを解除する' : 'この人をブロックする'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
