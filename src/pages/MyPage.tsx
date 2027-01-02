import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ChevronDown, Bell, Crown, CalendarSync, Palette, Pencil, Check, MessageCircle, MessageSquareText, UserRound, Star, Trash2, Lightbulb, LayoutGrid, Sticker } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

// マイページ下部の規約類。iOS は画面を同梱していて住所が capacitor://localhost になるので、
// 本番の URL を固定で開く（openExternal は http(s) しか開かない）
const LEGAL_LINKS = [
  ['利用規約', '/terms.html'],
  ['プライバシーポリシー', '/privacy.html'],
  ['特定商取引法に基づく表記', '/tokushoho.html'],
] as const;

import {
  getUserPublicProfile, getHomePrefecture, saveHomePrefecture, saveDisplayName, saveAvatarEmoji,
  listAllParticipatedWorks, getProfileExtras, saveProfileExtras,
  listNotices, listBlockedUsers, type Work,
} from '../lib/api';
import { keepMine, peekFollows, peekMine, type Mine } from '../lib/mineCache';
import { useHiddenContent } from '../hooks/useHiddenContent';
import { unseenNotices } from '../lib/notices';
import { useFeature, usePremium } from '../lib/premium';
import { useConfirm } from '../components/ui/ConfirmDialog';
import CalendarSubscribe from '../components/CalendarSubscribe';
import AccountSheet from '../components/AccountSheet';
import { accountState, accountEmail, signOutAccount, deleteAccount } from '../lib/account';
import OshiCards from '../components/card/OshiCards';
import { loadCards, saveCardName, type OshiCard } from '../lib/card/cards';
import { REGIONS } from '../lib/prefectures';
import { clearAccountScopedCache, FEATURE_GOOGLE_CALENDAR, FEATURE_PREMIUM, ANON_NAME, DEFAULT_AVATAR } from '../lib/constants';
import { isGoogleConfigured, isGoogleLinked, linkGoogle, unlinkGoogle } from '../lib/googleCalendar';
import { useAuth } from '../contexts/AuthContext';
import { useLoadGate } from '../hooks/useLoadGate';
import { useToast } from '../components/ui/Toast';
import { openExternal } from '../lib/openExternal';
import { storeReviewUrl, openStoreReview } from '../lib/review';
import { prefersReducedMotion } from '../lib/fluid';
import { haptic, hapticsDebug } from '../lib/haptics';
import { isComposing } from '../lib/ime';
import { notificationPermission } from '../lib/notifications';
import { widgetSupported } from '../lib/widget';

const ALL_PREFS = REGIONS.flatMap((r) => r.prefectures);

// 「その他」の中の行
const MORE_ROW = 'pressable w-full flex items-center px-1 min-h-[48px] text-left';

type EditableField = 'name' | 'bio' | 'oshi' | 'fav' | 'pref';
const FIELD_META: Record<EditableField, { label: string; placeholder: string; max: number }> = {
  name: { label: '表示名', placeholder: '名前', max: 20 },
  bio:  { label: '一言コメント', placeholder: '', max: 40 },
  oshi: { label: '推し', placeholder: '', max: 30 },
  fav:  { label: '好きな作品', placeholder: '', max: 60 },
  pref: { label: 'ホーム県', placeholder: '', max: 0 },
};

const ANIMAL_AVATARS = [
  '🐝', '🦊', '🐱', '🐼', '🐻', '🐰', '🐨', '🐯',
  '🐶', '🦁', '🐮', '🐷', '🐸', '🦋', '🐬', '🐧',
  '🦄', '🐙', '🦜', '🦅', '🦖', '🐳', '🦓', '🐢',
];

/** ログインの確かめが後から終わった時に作り直す（端末の控えを、最初の描画から読むため） */
export default function MyPage() {
  const { user } = useAuth();
  return <MyPageBody key={user?.id ?? ''} user={user} />;
}

function MyPageBody({ user }: { user: ReturnType<typeof useAuth>['user'] }) {
  const { tries } = useLoadGate();
  const { unblock } = useHiddenContent(user?.id);
  const toast = useToast();
  const navigate = useNavigate();
  // 前に開いた時の中身から描き始め、裏で読み直す。null は「まだ分からない」（名無しさん・0作品とは出さない）
  const [kept] = useState(() => (user ? peekMine(user.id) : null));
  const [stats, setStats] = useState<Pick<Mine, 'posted' | 'received'> | null>(kept);
  const [avatar, setAvatar] = useState<string | null>(kept?.avatar ?? null);
  const [name, setName] = useState(kept?.name ?? '');
  const [nameReady, setNameReady] = useState(!!kept);
  const [extrasReady, setExtrasReady] = useState(!!kept);
  const [homePref, setHomePref] = useState('');
  // 行に出す県（選んでいる途中ではなく、保存してある県）
  const [shownPref, setShownPref] = useState('');
  const [bio, setBio] = useState(kept?.bio ?? '');
  const [oshi, setOshi] = useState(kept?.oshi ?? '');
  const [favWorks, setFavWorks] = useState(kept?.favWorks ?? '');
  const [works, setWorks] = useState<Work[] | null>(() => (user ? peekFollows(user.id) : null));
  // 推しカードに出す名前（打っている途中の字ではなく、保存してある名前）と、材料がそろったか
  const [shownName, setShownName] = useState(kept?.name ?? '');
  const [cardReady, setCardReady] = useState(!!kept && !!works);
  const [firstCard] = useState<OshiCard | undefined>(() => loadCards()[0]);
  // 札を出すかは、保存してある推しで決める（打っている途中で空にしても札が消えないように）
  const [shownOshi, setShownOshi] = useState(kept?.oshi ?? '');
  const [shownBio, setShownBio] = useState(kept?.bio ?? '');
  const [shownFav, setShownFav] = useState(kept?.favWorks ?? '');
  // 通知の許可（マイページの「通知」の行に、届かない状態のときだけ OFF を出す）
  const [notifPerm, setNotifPerm] = useState<'granted' | 'denied' | 'prompt' | 'unsupported' | null>(null);
  useEffect(() => { notificationPermission().then(setNotifPerm).catch(() => {}); }, []);
  const [blockedUsers, setBlockedUsers] = useState<{ userId: string; displayName: string | null }[]>([]);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  // 開いた中身は下のバーの裏に出るので、「その他」を画面の上へ送る
  useEffect(() => {
    if (moreOpen) moreRef.current?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [moreOpen]);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  // この画面で保存した分。その前に投げた読みが後から届いても、前の値に戻さない
  const saved = useRef<Partial<Mine>>({});
  const editingRef = useRef(editingField);
  editingRef.current = editingField;
  const confirm = useConfirm();
  const [gcalLinked, setGcalLinked] = useState(isGoogleLinked());
  const [acctSheet, setAcctSheet] = useState<null | 'link' | 'signin'>(null);
  // お知らせの未読数（バッジ）。中身はサーバー、既読の位置だけ端末に持つ
  const [unreadNotices, setUnreadNotices] = useState(0);
  // カレンダー自動同期（プレミアム）。URLは開いたときに初めて作る（使わない人の行を作らない）
  const calendarSync = useFeature('calendarAutoSync');
  const premium = usePremium();
  const [icsOpen, setIcsOpen] = useState(false);
  const [signOutConfirm, setSignOutConfirm] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // アカウント削除。5.1.1(v)で「アカウント設定の中の見つけやすい場所」に置くことが要る。
  const [delConfirm, setDelConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const onDeleteAccount = async () => {
    setDeleting(true);
    const r = await deleteAccount();  // 成功したら '/' に飛ぶので戻ってこない
    if (!r.ok) { setDeleting(false); setDelConfirm(false); toast(r.error, 'error'); }
  };

  const acctState = accountState(user);
  const acctEmail = accountEmail(user);

  const onLinkGoogle = async () => {
    haptic.select();
    if (gcalLinked) { unlinkGoogle(); setGcalLinked(false); toast('連携を解除しました'); return; }
    const ok = await linkGoogle();
    setGcalLinked(ok);
    toast(ok ? 'Googleカレンダーと連携しました' : '連携に失敗しました', ok ? undefined : 'error');
  };

  useEffect(() => {
    if (!user) return;
    listNotices(user.id).then((ns) => setUnreadNotices(unseenNotices(ns).length)).catch(() => {});
  }, [user?.id, tries]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    const profile = getUserPublicProfile(user.id).then((p) => {
      // 読めなかった数は、前に読めた数のまま
      const got = { name: p.displayName ?? '', avatar: p.avatarEmoji, posted: p.postedCount ?? kept?.posted ?? null, received: p.receivedLikes ?? kept?.received ?? null, ...saved.current };
      if (!alive) return got;
      // 開いている欄の、打っている途中の字は上書きしない
      setShownName(got.name); if (editingRef.current !== 'name') setName(got.name);
      setStats(got);
      setAvatar(got.avatar);
      setNameReady(true);
      return got;
    });
    getHomePrefecture(user.id).then((p) => { if (alive) { if (editingRef.current !== 'pref') setHomePref(p ?? ''); setShownPref(p ?? ''); } }).catch(() => {});
    const follows = listAllParticipatedWorks(user.id).then((ws) => { if (alive) setWorks(ws); });
    listBlockedUsers(user.id).then((bs) => alive && setBlockedUsers(bs)).catch(() => {});
    const extras = getProfileExtras(user.id).then((x) => {
      const got = { bio: x.bio ?? '', oshi: x.oshi ?? '', favWorks: x.favWorks ?? '', ...saved.current };
      if (!alive) return got;
      const open = editingRef.current;
      setShownBio(got.bio); if (open !== 'bio') setBio(got.bio);
      setShownOshi(got.oshi); if (open !== 'oshi') setOshi(got.oshi);
      setShownFav(got.favWorks); if (open !== 'fav') setFavWorks(got.favWorks);
      setExtrasReady(true);
      return got;
    });
    void Promise.all([profile, extras]).then(([p, x]) => keepMine(user.id, { ...p, ...x, ...saved.current })).catch(() => {});
    // 読めなかった時（圏外など）は、推しカードは前の名前の控えで描く
    Promise.all([profile, follows, extras]).then(() => { if (alive) setCardReady(true); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 打ちかけの字を、保存してある物に戻す（やめた・ほかの欄を開いた時。保存した名前のように見え続けないように） */
  const revert = (field: EditableField) => {
    if (field === 'name') setName(shownName);
    else if (field === 'bio') setBio(shownBio);
    else if (field === 'oshi') setOshi(shownOshi);
    else if (field === 'fav') setFavWorks(shownFav);
    else setHomePref(shownPref);
  };
  const editField = (field: EditableField | null) => {
    if (editingField && editingField !== field) revert(editingField);
    setEditingField(field);
  };

  // インライン編集の保存（フィールドごとに対応するAPIへ）。直した1つだけを送る（読めていない欄を空で上書きしない）
  const onSaveField = async () => {
    if (!user || !editingField) return;
    haptic.select();
    const field = editingField;
    setEditingField(null);
    try {
      if (field === 'name') { await saveDisplayName(user.id, name.trim()); saved.current.name = name.trim(); setName(name.trim()); setShownName(name.trim()); saveCardName(name.trim()); toast('表示名を保存しました'); }
      else if (field === 'pref') { await saveHomePrefecture(user.id, homePref || null); setShownPref(homePref); toast('ホーム県を保存しました'); }
      else if (field === 'bio') { await saveProfileExtras(user.id, { bio }); saved.current.bio = bio.trim(); setBio(bio.trim()); setShownBio(bio.trim()); toast('プロフィールを保存しました'); }
      else if (field === 'oshi') { await saveProfileExtras(user.id, { oshi }); saved.current.oshi = oshi.trim(); setOshi(oshi.trim()); setShownOshi(oshi.trim()); toast('プロフィールを保存しました'); }
      else { await saveProfileExtras(user.id, { favWorks }); saved.current.favWorks = favWorks.trim(); setFavWorks(favWorks.trim()); setShownFav(favWorks.trim()); toast('プロフィールを保存しました'); }
    } catch (e) {
      // 打った字を残したまま、開き直す。待つ間にほかの欄を開いていたら、そちらを残す
      if (editingRef.current && editingRef.current !== field) revert(field); else setEditingField(field);
      toast(e instanceof Error && e.message === 'reserved_name' ? '「FanHive」「公式」「運営」は表示名に使えません' : '保存できませんでした', 'error');
    }
  };

  const onPickAvatar = async (emoji: string) => {
    haptic.select();
    const prev = avatar;
    setAvatar(emoji);
    setAvatarOpen(false);
    if (user) saveAvatarEmoji(user.id, emoji).then(() => { saved.current.avatar = emoji; }).catch(() => { setAvatar(prev); toast('保存できませんでした', 'error'); });
  };

  const onToggleMore = () => {
    haptic.select();
    setMoreOpen((v) => !v);
    setDelConfirm(false);
    if (editingField === 'pref') setEditingField(null);
  };

  const onUnblock = async (b: { userId: string; displayName: string | null }) => {
    const label = b.displayName ?? ANON_NAME;
    haptic.select();
    const ok = await confirm({ title: `${label}さんのブロックを解除しますか？`, message: 'この人の投稿がまた表示されるようになります', confirmLabel: '解除する' });
    if (!ok) return;
    setBlockedUsers((prev) => prev.filter((x) => x.userId !== b.userId));
    await unblock(b.userId).catch(() => { setBlockedUsers(blockedUsers); toast('解除できませんでした', 'error'); });
  };

  const showOshi = !firstCard || (firstCard.kind === 'works' && !!shownOshi);

  // インライン編集の箱。ホーム県は「その他」の行のすぐ下、ほかは名前の下に出す（行の名前と重なるので、県は見出しなし）
  const editPanel = editingField && (
    <div className="mt-3 rounded-[12px] border border-subtle p-3" style={{ backgroundColor: 'var(--bg-secondary)' }}>
      {editingField !== 'pref' && <div className="text-[13px] text-label-secondary mb-1.5">{FIELD_META[editingField].label}</div>}
      {editingField === 'pref' ? (
        <select value={homePref} onChange={(e) => setHomePref(e.target.value)} autoFocus
          className="w-full rounded-[12px] px-3 py-2.5 text-[15px] outline-none"
          style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }}>
          <option value="">未設定</option>
          {ALL_PREFS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      ) : (
        <input
          value={editingField === 'name' ? name : editingField === 'bio' ? bio : editingField === 'oshi' ? oshi : favWorks}
          onChange={(e) => {
            const v = e.target.value;
            if (editingField === 'name') setName(v);
            else if (editingField === 'bio') setBio(v);
            else if (editingField === 'oshi') setOshi(v);
            else setFavWorks(v);
          }}
          maxLength={FIELD_META[editingField].max} placeholder={FIELD_META[editingField].placeholder} autoFocus
          enterKeyHint="done" onKeyDown={(e) => { if (e.key === 'Enter' && !isComposing(e)) void onSaveField(); }}
          className="w-full rounded-[12px] px-3 py-2.5 text-[15px] outline-none"
          style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' }} />
      )}
      <div className="flex gap-2 mt-2.5">
        <button onClick={() => { haptic.select(); editField(null); }}
          className="pressable flex-1 py-2 rounded-[12px] text-[13px]"
          style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>キャンセル</button>
        <button onClick={onSaveField}
          className="pressable flex-1 py-2 rounded-[12px] text-[13px] font-bold"
          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>保存</button>
      </div>
    </div>
  );

  // アカウント削除（Appleの5.1.1(v)は「見つけやすい場所」を求める）。「その他」を開いた一番上に置く。
  // 誤爆しないよう2段階にする。処理は lib/account.ts に1つだけ置いてある。
  const deleteRow = !delConfirm ? (
    <button onClick={() => { haptic.select(); setDelConfirm(true); }}
      className="pressable w-full flex items-center gap-3 px-1 min-h-[52px] text-left">
      <Trash2 size={20} style={{ color: 'var(--color-destructive)' }} />
      <span className="text-[15px] flex-1" style={{ color: 'var(--color-destructive)' }}>アカウントを削除する</span>
    </button>
  ) : (
    <div className="px-1 py-3.5">
      <div className="flex items-center gap-3">
        <Trash2 size={20} style={{ color: 'var(--color-destructive)' }} />
        <span className="text-[15px] flex-1" style={{ color: 'var(--color-destructive)' }}>アカウントを削除する</span>
      </div>
      <p className="text-[11px] text-label-secondary mt-1.5 ml-8">
        いいね・保存した予定・自分の予定・誕生日の画像が削除されます。投稿した予定は、投稿者が分からない形で残ります。この操作は取り消せません。
      </p>
      <div className="mt-2 ml-8 flex gap-2">
        <button onClick={onDeleteAccount} disabled={deleting}
          className="pressable text-[13px] font-bold px-3 py-1 rounded-full disabled:opacity-40"
          style={{ backgroundColor: 'var(--color-destructive)', color: '#ffffff' }}>
          {deleting ? '削除中…' : '本当に削除する'}
        </button>
        <button onClick={() => setDelConfirm(false)} className="pressable text-[13px] text-label-secondary px-2">
          キャンセル
        </button>
      </div>
    </div>
  );

  return (
    <div className="px-4 pt-4 pb-4" style={{ paddingTop: 'calc(var(--sat) + 16px)' }}>
      {/* プロフィール（各項目はその場で編集: アバター=タップ / 一言=吹き出し / 名前・チップ=タップ） */}
      <div className="flex items-center gap-3">
        <button onClick={() => { haptic.select(); setAvatarOpen((v) => !v); editField(null); }} aria-label="アバターを変更"
          className="pressable relative w-16 h-16 rounded-full flex items-center justify-center text-[32px] flex-shrink-0"
          style={{ backgroundColor: 'var(--fill-tertiary)' }}>
          {nameReady ? avatar ?? DEFAULT_AVATAR : null}
          <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
            <Pencil size={11} />
          </span>
          {/* 一言コメントの吹き出し */}
          <span onClick={(e) => { e.stopPropagation(); haptic.select(); setAvatarOpen(false); editField('bio'); }}
            role="button" aria-label="一言コメントを編集"
            className="pressable absolute -top-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center border"
            style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}>
            <MessageCircle size={13} />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <button onClick={() => { haptic.select(); editField('name'); }} className="pressable flex items-center gap-1.5 max-w-full" style={{ visibility: nameReady ? undefined : 'hidden' }}>
            <span className="text-[17px] font-bold truncate">{name || '名無しさん'}</span>
            <Pencil size={12} className="text-label-tertiary flex-shrink-0" />
          </button>
          {/* 投稿した人にだけ（まだの人に大きな「0」を見せない） */}
          {!!stats?.posted && stats.received !== null && (
            <p className="mt-1 text-[13px] text-label-secondary truncate">投稿 {stats.posted}　もらったいいね {stats.received}</p>
          )}
          {bio && (
            <button onClick={() => { haptic.select(); editField('bio'); }} className="pressable mt-1 max-w-full text-left">
              <span className="text-[13px] text-label-secondary line-clamp-1">💬 {bio}</span>
            </button>
          )}
        </div>
      </div>
      {/* 推し・好きな作品（タップで編集。未設定はゴーストチップ）。推しカードがある人は、推しと作品がカードに出ている。
          1枚目が「作品をならべる」の人は、前に書いた推しがカードに出ないのに、名前を押した窓には出続けるので、推しの札だけ残す */}
      {showOshi && (
        <div className="mt-2 flex flex-wrap gap-1.5" style={{ visibility: extrasReady ? undefined : 'hidden' }}>
          <button onClick={() => { haptic.select(); editField('oshi'); }}
            className="pressable px-3 h-[30px] rounded-full text-[13px] font-bold max-w-full truncate"
            style={oshi
              ? { backgroundColor: 'color-mix(in srgb, var(--accent-color) 16%, transparent)', color: 'var(--accent-text)' }
              : { boxShadow: 'inset 0 0 0 1px var(--border-default)', color: 'var(--label-secondary)' }}>
            {oshi ? `推し: ${oshi}` : '＋ 推し'}
          </button>
          {!firstCard && (
            <button onClick={() => { haptic.select(); editField('fav'); }}
              className="pressable px-3 h-[30px] rounded-full text-[13px] font-bold max-w-full truncate"
              style={favWorks
                ? { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)' }
                : { boxShadow: 'inset 0 0 0 1px var(--border-default)', color: 'var(--label-secondary)' }}>
              {favWorks ? `好きな作品: ${favWorks}` : '＋ 好きな作品'}
            </button>
          )}
        </div>
      )}

      {editingField !== 'pref' && editPanel}

      {/* アバターピッカー（アバタータップで開閉） */}
      {avatarOpen && (
        <div className="mt-3 rounded-[16px] border border-subtle p-3 grid grid-cols-8 gap-1.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
          {ANIMAL_AVATARS.map((emoji) => (
            <button key={emoji} onClick={() => onPickAvatar(emoji)} aria-label={`アバター ${emoji}`}
              className="pressable aspect-square rounded-[12px] flex items-center justify-center text-[24px]"
              style={emoji === avatar ? { backgroundColor: 'color-mix(in srgb, var(--accent-color) 22%, transparent)' } : { backgroundColor: 'var(--fill-tertiary)' }}>
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* 推しカード（2026-12-28）。前はここにファンスターの星形のグラフがあった（components/FanStarChart.tsx に残してある） */}
      <OshiCards userId={user?.id} name={cardReady ? shownName : null} oshi={oshi} favWorks={favWorks} works={cardReady && works ? works.map((w) => w.name) : null} />

      {/* プレミアムの入口。設定リストの中に埋めると「設定項目のひとつ」にしか見えず、
          一番下だと見つけられない。無料の人には何が良くなるかを添えたカードとして出し、
          既に会員の人には主張しない1行に落とす。 */}
      {FEATURE_PREMIUM && (
        premium ? (
          <button onClick={() => { haptic.select(); navigate('/premium'); }}
            className="pressable w-full flex items-center gap-3 mt-2 px-1 min-h-[52px] text-left"
            style={{ borderBottom: '0.5px solid var(--separator)' }}>
            <Crown size={20} style={{ color: 'var(--accent-color)' }} />
            <span className="text-[15px] flex-1">プレミアム</span>
            <span className="text-[13px] text-label-tertiary">利用中</span>
            <ChevronRight size={16} className="text-label-tertiary" />
          </button>
        ) : (
          <button onClick={() => { haptic.select(); navigate('/premium?from=mypage'); }}
            className="pressable w-full mt-5 px-3.5 py-3 rounded-[12px] text-left"
            style={{ border: '1.5px solid var(--accent-color)' }}>
            <div className="flex items-center gap-2">
              <Crown size={16} style={{ color: 'var(--accent-color)' }} />
              <span className="text-[15px] font-bold flex-1">プレミアム</span>
              {/* 金額は見出しの右に置く。説明文に混ぜると読み流されるうえ、行が伸びて折り返しが崩れる */}
              <span className="text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>月¥500</span>
              <ChevronRight size={16} className="text-label-tertiary" />
            </div>
            {/* 日本語は単語の区切りが無いので、CSSは文字数で機械的に折り返す＝句の途中で切れる。
                2文に分けて <br> で確実に切り、各行の中は inline-block で句のまとまりを守る。 */}
            {/* 2026-12-29 おまかせは無料でも使えるので「自動で入る」と書き、プレミアムの画面と同じ順に */}
            {/* 2026-12-05 今の中身に合わせて短く（前の「新着は毎朝まとめて」は無料と同じになっていた） */}
            <p className="text-[11px] text-label-secondary mt-1 ml-6 leading-relaxed">
              <span className="inline-block">予定が自動で入る・</span>
              <span className="inline-block">フォロー無制限・</span>
              <span className="inline-block">受付をすぐ通知 など</span>
            </p>
          </button>
        )
      )}


      {/* 2026-12-05 作り直し（柴野「マイページは改善されていない・文字を多くしすぎず直感的に」）。
          「設定」の見出しの下に9つが同じ並びだったのを、意味のまとまりごとの箱に分けた（見出しは付けない）:
          報告（声を集めたいのでいちばん上・柴野）／自分のもの（作品・お知らせ）／アプリの設定（通知・見た目・連携）／アカウント／その他 */}
      <div className="mt-4 divide-y divide-[color:var(--separator)]" style={{ borderColor: 'var(--separator)' }}>
        {/* バグ・改善の報告（2026-09-30）。何でも自由に書いてもらい、運営だけが読む。
            今は声を集めたい時期なので設定の一番上に置く（柴野） */}
        <button onClick={() => { haptic.select(); navigate('/feedback'); }}
          className="pressable w-full flex items-center gap-3 px-1 min-h-[52px] text-left">
          <Lightbulb size={20} className="text-label-secondary" />
          <span className="text-[15px] flex-1">バグ・改善の報告</span>
          <ChevronRight size={16} className="text-label-tertiary" />
        </button>
      </div>
      <div className="mt-2 pt-2 divide-y divide-[color:var(--separator)] border-t" style={{ borderColor: 'var(--separator)' }}>
        {/* フォロー中の作品（フォロー解除・作品ごとの通知はここから） */}
        <button onClick={() => { haptic.select(); navigate('/follows'); }} className="w-full flex items-center gap-3 px-1 min-h-[52px] pressable text-left">
          <Star size={20} className="text-label-secondary" />
          <span className="text-[15px] flex-1">フォロー中の作品</span>
          <span className="text-[13px] text-label-tertiary">{works && `${works.length}作品`}</span>
          <ChevronRight size={16} className="text-label-tertiary" />
        </button>
        {/* 届いたお知らせの履歴。端末の通知欄は消えると戻せないので、見返す場所をここに置く */}
        <button onClick={() => { haptic.select(); navigate('/notices'); }}
          className="pressable w-full flex items-center gap-3 px-1 min-h-[52px] text-left">
          {/* 通知の設定（ベル）と見分けるため、お知らせは吹き出し */}
          <MessageSquareText size={20} className="text-label-secondary" />
          <span className="text-[15px] flex-1">お知らせ</span>
          {unreadNotices > 0 && (
            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full"
              style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              {unreadNotices}
            </span>
          )}
          <ChevronRight size={16} className="text-label-tertiary" />
        </button>
      </div>
      <div className="mt-2 pt-2 divide-y divide-[color:var(--separator)] border-t" style={{ borderColor: 'var(--separator)' }}>
        {/* 通知の設定（許可の状態・リマインダー・まとめ・値下げ）は1ページにまとめてある。
            「通知が来ない」ときに見る場所が分かれていると直せないため。 */}
        <button data-hint="my-notify" onClick={() => { haptic.select(); navigate('/notifications'); }}
          className="pressable w-full flex items-center gap-3 px-1 min-h-[52px] text-left">
          <Bell size={20} className="text-label-secondary" />
          <span className="text-[15px] flex-1">通知</span>
          {/* 届かない状態（許可が無い）だけ目立たせる。届くときは何も出さない */}
          {(notifPerm === 'denied' || notifPerm === 'prompt') && (
            <span className="text-[13px] font-bold" style={{ color: 'var(--color-destructive)' }}>OFF</span>
          )}
          <ChevronRight size={16} className="text-label-tertiary" />
        </button>
        {/* ホーム画面のウィジェット（プラグインの入った新しいアプリだけ） */}
        {widgetSupported() && (
          <button onClick={() => { haptic.select(); navigate('/widgets'); }} className="w-full flex items-center gap-3 px-1 min-h-[52px] pressable text-left">
            <LayoutGrid size={20} className="text-label-secondary" />
            <span className="text-[15px] flex-1">ウィジェット</span>
            <ChevronRight size={16} className="text-label-tertiary" />
          </button>
        )}
        {/* ブラウザにはウィジェットが無いので、壁紙を作れるステッカーボードだけ出す */}
        {!Capacitor.isNativePlatform() && (
          <button onClick={() => { haptic.select(); navigate('/stickers'); }} className="w-full flex items-center gap-3 px-1 min-h-[52px] pressable text-left">
            <Sticker size={20} className="text-label-secondary" />
            <span className="text-[15px] flex-1">ステッカーボード</span>
            <ChevronRight size={16} className="text-label-tertiary" />
          </button>
        )}
        {/* テーマ・カレンダーの配色（カスタマイズ）。カラーモードとアクセントカラーもこの先に移した */}
        <button onClick={() => { haptic.select(); navigate('/customize'); }} className="w-full flex items-center gap-3 px-1 min-h-[52px] pressable text-left">
          <Palette size={20} className="text-label-secondary" />
          <span className="text-[15px] flex-1">テーマ・見た目</span>
          <ChevronRight size={16} className="text-label-tertiary" />
        </button>
        {/* 外部カレンダー連携（プレミアム）。購読URLだけで Apple / Google / Outlook に入れる */}
        {calendarSync && user && (
          <div className="px-1 py-3.5">
            <button data-hint="my-sync" onClick={() => { haptic.select(); setIcsOpen((v) => !v); }} className="pressable w-full flex items-center gap-3 text-left">
              <CalendarSync size={20} className="text-label-secondary" />
              <span className="text-[15px] flex-1">カレンダー連携</span>
              <ChevronRight size={16} className="text-label-tertiary" style={{ transform: icsOpen ? 'rotate(90deg)' : undefined }} />
            </button>
            {icsOpen && <div className="mt-2 ml-8"><CalendarSubscribe userId={user.id} /></div>}
          </div>
        )}
        {/* 無料の人にも行だけ見せて、押したらプレミアムの案内へ（あること自体が見えないと選ばれない。2026-10-05 柴野） */}
        {!calendarSync && FEATURE_PREMIUM && (
          <button onClick={() => { haptic.select(); navigate('/premium?from=calendarAutoSync'); }}
            className="pressable w-full flex items-center gap-3 px-1 min-h-[52px] text-left">
            <CalendarSync size={20} className="text-label-secondary" />
            <span className="text-[15px] flex-1">カレンダー連携</span>
            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded"
              style={{ color: 'var(--accent-on)', backgroundColor: 'var(--accent-color)' }}>プレミアム</span>
          </button>
        )}
        {/* Googleカレンダー連携。フラグが立つまで**何も出さない**。
            「外部カレンダー連携（近日）」を出していたが、そのすぐ上にある
            「端末のカレンダーに書き込む」「カレンダー自動同期」で既に連携できるので矛盾する。
            再開するときは FEATURE_GOOGLE_CALENDAR を true にすれば元の行が戻る。 */}
        {FEATURE_GOOGLE_CALENDAR && isGoogleConfigured() ? (
          <div className="flex items-center gap-3 px-1 min-h-[52px]">
            <CalendarSync size={20} className="text-label-secondary" />
            <span className="text-[15px] flex-1">Googleカレンダー連携</span>
            <button onClick={onLinkGoogle} className="pressable text-[13px] font-bold px-3 py-1 rounded-full"
              style={gcalLinked ? { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-secondary)' } : { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
              {gcalLinked ? '連携済み（解除）' : '連携する'}
            </button>
          </div>
        ) : null}
      </div>
      <div className="mt-2 pt-2 divide-y divide-[color:var(--separator)] border-t" style={{ borderColor: 'var(--separator)' }}>
        {/* アカウント（デバイス間のデータ引き継ぎ） */}
        {acctState === 'email' ? (
          <div className="px-1 py-3.5">
            <div className="flex items-center gap-3">
              <UserRound size={20} className="text-label-secondary" />
              <div className="flex-1 min-w-0">
                <div className="text-[15px]">アカウント</div>
                <div className="text-[11px] text-label-tertiary truncate">{acctEmail} で引き継ぎ済み</div>
              </div>
              <Check size={16} style={{ color: 'var(--color-success)' }} />
            </div>
            {!signOutConfirm ? (
              <button onClick={() => { haptic.select(); setSignOutConfirm(true); }}
                className="pressable text-[11px] text-label-tertiary mt-1.5 ml-8">
                この端末からログアウト
              </button>
            ) : (
              <div className="mt-2 ml-8">
                <div className="flex gap-2">
                  <button onClick={async () => { haptic.select(); setSigningOut(true); const r = await signOutAccount(); if (!r.ok) { setSigningOut(false); setSignOutConfirm(false); toast(r.error, 'error'); } }}
                    disabled={signingOut}
                    className="pressable text-[13px] font-bold px-3 py-1 rounded-full disabled:opacity-40"
                    style={{ backgroundColor: 'var(--color-destructive)', color: '#ffffff' }}>
                    {signingOut ? 'ログアウト中…' : 'ログアウトする'}
                  </button>
                  <button onClick={() => setSignOutConfirm(false)} className="pressable text-[13px] text-label-secondary px-2">
                    キャンセル
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          // data-tour: オンボーディングの最後に「メールを登録すると引き継げる」とここを光らせて見せる（OnboardingTour）
          <div className="px-1 py-3.5" data-tour="account">
            <div className="flex items-center gap-3">
              <UserRound size={20} className="text-label-secondary" />
              {/* 「データ引き継/ぎ」と語の途中で折れていたので、折れるならかっこの前で */}
              <span className="text-[15px] flex-1"><span className="inline-block">アカウント</span><span className="inline-block">（データ引き継ぎ）</span></span>
              <button onClick={() => { haptic.select(); setAcctSheet('link'); }}
                className="pressable text-[13px] font-bold px-3 py-1 rounded-full"
                style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                メールで登録
              </button>
            </div>
            <button onClick={() => { haptic.select(); setAcctSheet('signin'); }}
              className="pressable text-[11px] text-label-tertiary mt-1.5 ml-8">
              登録済みの方は<span className="underline" style={{ color: 'var(--accent-text)' }}>ログイン</span>
            </button>
          </div>
        )}
      </div>

      {acctSheet && (
        <AccountSheet mode={acctSheet} onClose={() => setAcctSheet(null)}
          onDone={(email) => {
            setAcctSheet(null);
            toast(acctSheet === 'link' ? `${email} を登録しました` : 'ログインしました');
            // 別アカウントに入る場合のみ、前アカウントのサーバーキャッシュを捨てる。
            // link は同一uidの恒久化なので消さない（端末ローカルのデータもそのまま）。
            if (acctSheet === 'signin') clearAccountScopedCache();
            // セッションが更新される（onAuthStateChange）ので、少し待ってから再読込
            setTimeout(() => window.location.reload(), 600);
          }} />
      )}

      {/* 毎日は使わない物（削除・レビュー・ホーム県・ブロック・規約）は、ここを押すとその場で開く */}
      <div ref={moreRef} className="mt-2 pt-2 border-t" style={{ borderColor: 'var(--separator)', scrollMarginTop: 'calc(var(--sat) + 8px)' }}>
        <button onClick={onToggleMore} aria-expanded={moreOpen}
          className="pressable w-full flex items-center px-1 min-h-[48px] text-left">
          <span className="text-[13px] text-label-secondary flex-1">その他</span>
          <ChevronDown size={16} className="text-label-tertiary" style={{ transform: moreOpen ? 'rotate(180deg)' : undefined, transition: 'transform .25s' }} />
        </button>
        {moreOpen && (
          <>
            <div className="border-t divide-y divide-[color:var(--separator)]" style={{ borderColor: 'var(--separator)' }}>
              {deleteRow}
              {/* ストアのレビューを書く画面へ（2026-12-16）。アプリの中だけ。
                  OS の星のカード（lib/review.ts）とは別で、こちらは押せばいつでも開く */}
              {storeReviewUrl() && (
                <button onClick={() => { haptic.select(); openStoreReview(); }} className={MORE_ROW}>
                  <span className="text-[13px] text-label-secondary flex-1">レビューを書く</span>
                  <ChevronRight size={16} className="text-label-tertiary" />
                </button>
              )}
              <div>
                <button onClick={() => { haptic.select(); setHomePref(shownPref); editField(editingField === 'pref' ? null : 'pref'); }} className={MORE_ROW}>
                  <span className="text-[13px] text-label-secondary flex-1">ホーム県</span>
                  <span className="text-[13px] text-label-tertiary mr-3">{shownPref}</span>
                  <ChevronRight size={16} className="text-label-tertiary" style={{ transform: editingField === 'pref' ? 'rotate(90deg)' : undefined }} />
                </button>
                {editingField === 'pref' && <div className="pb-3">{editPanel}</div>}
              </div>
              {/* ブロック中のユーザー（0人のときは出さない。ブロックは投稿者のプロフィールから行う） */}
              {blockedUsers.length > 0 && (
                <div>
                  <button onClick={() => { haptic.select(); setBlocksOpen((v) => !v); }} className={MORE_ROW}>
                    <span className="text-[13px] text-label-secondary flex-1">ブロック中（{blockedUsers.length}）</span>
                    <ChevronRight size={16} className="text-label-tertiary" style={{ transform: blocksOpen ? 'rotate(90deg)' : undefined }} />
                  </button>
                  {blocksOpen && (
                    <div className="flex flex-col gap-1.5 pb-3 max-h-[40vh] overflow-y-auto no-scrollbar">
                      {blockedUsers.map((b) => (
                        <div key={b.userId} className="flex items-center justify-between gap-2 rounded-[12px] px-3 py-2.5" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                          <span className="text-[15px] truncate">{b.displayName ?? ANON_NAME}</span>
                          <button onClick={() => onUnblock(b)} className="pressable text-[13px] text-label-secondary flex-shrink-0">解除</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {/* 規約類（審査・ストア要件で辿れる必要がある）。static HTML をアプリ内ブラウザで開く。
                  WebView の中で開くと iOS はスワイプで戻れず、ページ側の「戻る」も上端が見切れていたため */}
              {LEGAL_LINKS.map(([label, path]) => (
                <button key={path} onClick={() => { haptic.select(); openExternal(`https://fanhive.jp${path}`); }} className={MORE_ROW}>
                  <span className="text-[13px] text-label-secondary flex-1">{label}</span>
                  <ChevronRight size={16} className="text-label-tertiary" />
                </button>
              ))}
            </div>

            {/* 権利についての断り書き（2026-12-06。App Store で「権利が怪しい」というレビューが付いたため） */}
            <p className="mt-4 px-2 text-[11px] leading-relaxed text-label-tertiary">
              FanHive はファンが作る非公式のアプリです。作品・商品の名前や画像の権利は、各権利者に帰属します。掲載に問題がある場合は <a href="mailto:contact@fanhive.jp" className="underline">contact@fanhive.jp</a> までご連絡ください。すぐに対応します。
            </p>

            {/* ビルド刻印（キャッシュ判別用）。タップで隠しハプティクス診断（バイブしない端末の切り分け用） */}
            <p className="mt-3 text-center text-[11px] text-label-tertiary" onClick={() => hapticsDebug(toast)}>build {__BUILD_TIME__}</p>
          </>
        )}
      </div>
    </div>
  );
}
