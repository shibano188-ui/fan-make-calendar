import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, BellOff, Check, ChevronRight, Crown, Heart, Sparkles, TrendingDown, Zap } from 'lucide-react';
import { App } from '@capacitor/app';
import { listSavedEvents, listAllParticipatedWorks, type Work } from '../lib/api';
import { getCached, setCached } from '../lib/swrCache';
import { buildWorkColorMap } from '../lib/workColors';
import { loadWorkImages } from '../lib/workImages';
import { loadNotifyLeadDays, saveNotifyLeadDays, loadBellPrefs, saveBellPrefs, type BellPrefs, loadMutedWorkIds } from '../lib/constants';
import { ensurePermission, notificationPermission, rescheduleAll } from '../lib/notifications';
import { pushSupported, isDigestOn, setDigestOn, getNotifyMode, setNotifyMode, getWorkNotifyModes, setWorkNotifyMode, setWorkMuted, registerPush, type NotifyMode } from '../lib/push';
import { authHeaders } from '../lib/apiAuth';
import { useFeature, usePremium, type PremiumFeature } from '../lib/premium';
import { FEATURE_PREMIUM } from '../lib/constants';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import Toggle from '../components/ui/Toggle';
import SubPageHeader from '../components/SubPageHeader';
import { haptic } from '../lib/haptics';

// 通知の設定をまとめたページ。マイページから開く。
//
// バラバラにあると「通知が来ない」ときに見る場所が分からないので1枚にまとめた。
// 2026-12-05 作り直し（柴野「分かりにくい・文字を多くしすぎず直感的に」）: 「何が届くか」で3つに分ける
//   1. この端末に届くか（許可の状態・テスト通知）。ここが OFF だと下は全部効かない
//   2. ♡した予定に届くもの。無料はベルを押した予定に前もって・当日の朝。プレミアムは♡だけで、受付開始の瞬間・値下げ・再入荷も
//      （プレミアムの分は無料の人にも王冠つきで見せる。押すと案内へ）
//   3. フォロー中の作品の新着（届き方・作品ごと）
// 「ベルを押したときにONにするもの」（端末の通知・値下げの2つのスイッチ）は無くした（いちばん分かりにくかった）。
// 前に OFF にしていた人も、ベルを押した予定には届く（lib/constants の loadBellPrefs）

const MODE_LABEL: Record<NotifyMode, string> = { instant: 'すぐ', thrice: '1日3回', daily: '毎朝9時' };

const MODE_TOAST: Record<NotifyMode, string> = {
  instant: '新着を30分ごとにまとめてお知らせします',
  thrice: '新着を9時・13時・19時にお知らせします',
  daily: '新着を毎朝9時にお知らせします',
};

export default function NotificationSettings() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const [perm, setPerm] = useState<'granted' | 'denied' | 'prompt' | 'unsupported' | null>(null);
  const [leadDays, setLeadDays] = useState(loadNotifyLeadDays());
  const [digestOn, setDigestEnabled] = useState(isDigestOn());
  const premium = usePremium();
  const [notifyMode, setNotifyModeState] = useState<NotifyMode>(() => getNotifyMode(premium));
  // 会員と後から分かった時も、選んである届き方にそろえる
  useEffect(() => { setNotifyModeState(getNotifyMode(premium)); }, [premium]);
  const [bell, setBell] = useState<BellPrefs>(loadBellPrefs());
  const [worksOpen, setWorksOpen] = useState(false);
  // 作品ごとの通知（値下げ・再入荷と新着のまとめ）。フォロー中の作品を並べて、ここで切り替える
  const [works, setWorks] = useState<Work[]>(() => (user ? getCached<Work[]>(`follows:${user.id}`) ?? [] : []));
  const [mutedWorks, setMutedWorks] = useState<Set<string>>(() => loadMutedWorkIds());
  const workColors = buildWorkColorMap(works);
  const workImages = loadWorkImages();
  useEffect(() => {
    if (!user) return;
    listAllParticipatedWorks(user.id).then((ws) => { setWorks(ws); setCached(`follows:${user.id}`, ws); }).catch(() => {});
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 作品ごとの届き方（課金の人）。'default'＝全体の設定に従う・'off'＝通知しない（ミュート）
  const [workModes, setWorkModes] = useState<Record<string, NotifyMode>>(() => getWorkNotifyModes());
  const workChoice = (w: Work): NotifyMode | 'off' | 'default' => (mutedWorks.has(w.id) ? 'off' : workModes[w.id] ?? 'default');
  const showWorkMode = (id: string, mode: NotifyMode | null) => setWorkModes((m) => { const n = { ...m }; if (mode) n[id] = mode; else delete n[id]; return n; });
  const showMuted = (id: string, muted: boolean) => setMutedWorks((m) => { const n = new Set(m); if (muted) n.add(id); else n.delete(id); return n; });
  const onChangeWorkMode = async (w: Work, next: NotifyMode | 'off' | 'default') => {
    haptic.select();
    const prev = workChoice(w);
    if (next === prev) return;
    const mode = next === 'off' || next === 'default' ? null : next;
    // 通知しない ⇔ それ以外 は、今までのミュートを切り替える（値下げ・再入荷も一緒に止まる・戻る）
    const mute = (next === 'off') !== (prev === 'off');
    if (mute) showMuted(w.id, next === 'off');
    if (next !== 'off') showWorkMode(w.id, mode);
    let ok = !!user;
    if (ok && user && next !== 'off') ok = await setWorkNotifyMode(user.id, w.id, mode);
    if (ok && mute) ok = await setWorkMuted(w.id, next === 'off');
    // 控えは保存できた時だけ変わるので、どちらでも控えのとおりに見せる
    showWorkMode(w.id, getWorkNotifyModes()[w.id] ?? null);
    showMuted(w.id, loadMutedWorkIds().has(w.id));
    if (!ok) { toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
    toast(next === 'off' ? `「${w.name}」の通知を止めました` : next === 'default' ? `「${w.name}」を全体と同じ設定にしました` : `「${w.name}」の新着を「${MODE_LABEL[next]}」にしました`);
  };
  const onToggleWork = async (w: Work) => {
    haptic.select();
    const mute = !mutedWorks.has(w.id);
    showMuted(w.id, mute);
    const ok = await setWorkMuted(w.id, mute);
    showMuted(w.id, loadMutedWorkIds().has(w.id));
    if (!ok) { toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
    toast(mute ? `「${w.name}」の通知を止めました` : `「${w.name}」の通知を受け取ります`);
  };
  const priceAlerts = useFeature('priceAlerts');
  const instantAlerts = useFeature('instantAlerts');

  const refreshPerm = useCallback(() => { notificationPermission().then(setPerm).catch(() => {}); }, []);

  // 端末の設定でONにして戻ってきたら、その場で表示に反映する
  useEffect(() => {
    refreshPerm();
    let handle: { remove: () => void } | undefined;
    App.addListener('resume', refreshPerm).then((h) => { handle = h; }).catch(() => {});
    return () => { handle?.remove(); };
  }, [refreshPerm]);

  const askPermission = async () => {
    haptic.select();
    const ok = await ensurePermission();
    refreshPerm();
    if (ok) {
      toast('通知を受け取ります');
      if (user) listSavedEvents(user.id).then(rescheduleAll).catch(() => {});
    }
  };

  const onChangeLead = (d: number) => {
    setLeadDays(d);
    saveNotifyLeadDays(d);
    if (user) listSavedEvents(user.id).then(rescheduleAll).catch(() => {});
  };

  const onToggleDigest = async (next: boolean) => {
    haptic.select();
    setDigestEnabled(next);
    try { if (!user) throw new Error(); await setDigestOn(user.id, next); }
    catch { setDigestEnabled(isDigestOn()); toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
    toast(next ? (premium ? MODE_TOAST[notifyMode] : '毎朝9時にまとめてお知らせします') : '新着・締切のまとめを止めました');
  };

  const onChangeMode = async (next: NotifyMode) => {
    haptic.select();
    setNotifyModeState(next);
    const ok = user ? await setNotifyMode(user.id, next) : false;
    if (!ok) { setNotifyModeState(getNotifyMode(premium)); toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
    toast(MODE_TOAST[next]);
  };

  const onToggleBell = (key: keyof BellPrefs, next: boolean) => {
    haptic.select();
    const p = { ...bell, [key]: next };
    setBell(p);
    saveBellPrefs(p, key === 'onLike');
  };

  // テスト通知（2026-12-05）。サーバーから自分の端末に1通送る。「通知が来ない」ときに、どこで止まっているかを分けるため
  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    if (!user || testing) return;
    haptic.select();
    if (!(await ensurePermission())) { refreshPerm(); toast('通知が許可されていません。端末の設定から許可してください', 'error'); return; }
    setTesting(true);
    try {
      await registerPush(user.id); // 宛先を登録し直してから送る（許可した直後でも届くように）
      const apiBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';
      const r = await fetch(`${apiBase}/api/notify-new-events?test=1`, { method: 'POST', headers: await authHeaders() });
      const j = (await r.json().catch(() => ({}))) as { devices?: number; sent?: number };
      if (r.status === 429) toast('少し時間をおいてお試しください', 'error');
      else if (!r.ok) toast('送れませんでした。時間をおいてお試しください', 'error');
      else if (!j.devices) toast('通知の準備ができていません。アプリを開き直してからお試しください', 'error');
      else if (!j.sent) toast('送れませんでした。アプリを開き直してから、もう一度お試しください', 'error');
      else toast('テスト通知を送りました。届かないときは、端末の通知の設定を確かめてください');
    } catch {
      toast('送れませんでした。通信を確かめてください', 'error');
    } finally {
      setTesting(false);
    }
  };

  // 押した行の機能の話から始める（from）
  const goPremium = (from: PremiumFeature) => { haptic.select(); navigate(`/premium?from=${from}`); };
  const card = 'rounded-[12px] overflow-hidden';
  const cardBg = { backgroundColor: 'var(--bg-secondary)' };
  const row = 'flex items-center gap-2.5 px-3 py-3';
  const line = { borderTop: '0.5px solid var(--separator)' };
  const label = 'text-[13px] font-bold text-label-secondary px-1 mt-5 mb-1.5';
  const icon = 'text-label-secondary flex-shrink-0';
  /** プレミアムの分の右端: 会員はチェック、無料は王冠（押すと案内へ） */
  const premiumMark = instantAlerts
    ? <Check size={17} style={{ color: 'var(--accent-text)' }} />
    : <Crown size={15} style={{ color: 'var(--accent-color)' }} />;

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col">
        <SubPageHeader title="通知" />

        <div className="px-3 pt-2 pb-10">
          {/* 1. この端末に届くか。OFF のときは、その場で直せるならボタンを出す */}
          {perm !== null && (
            <div className={`${card} ${row}`} style={cardBg}>
              {perm === 'granted'
                ? <Bell size={18} style={{ color: 'var(--accent-text)' }} className="flex-shrink-0" />
                : <BellOff size={18} className={icon} />}
              <div className="flex-1 min-w-0">
                <div className="text-[15px] font-bold">
                  {perm === 'granted' ? 'この端末に届きます' : perm === 'unsupported' ? '通知はアプリで届きます' : '通知がOFFです'}
                </div>
                {perm === 'denied' && <div className="text-[11px] text-label-secondary mt-0.5">端末の「設定」→ FanHive → 通知 でONにできます</div>}
              </div>
              {perm === 'prompt' && (
                <button onClick={askPermission} className="pressable tap-h44 text-[13px] font-bold px-3.5 py-1.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>ONにする</button>
              )}
              {perm === 'granted' && pushSupported() && (
                <button onClick={() => void sendTest()} disabled={testing}
                  className="pressable tap-h44 text-[13px] font-bold px-3 py-1.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: 'var(--fill-tertiary)', opacity: testing ? 0.5 : 1 }}>
                  {testing ? '送信中…' : 'テスト通知'}
                </button>
              )}
            </div>
          )}

          {/* 2. ♡した予定に届くもの */}
          <p className={label}>♡した予定</p>
          <div className={card} style={cardBg}>
            {/* 無料はベルを押した予定だけ。♡でベルもONにするかを選べる。プレミアムは♡だけで届く（2026-12-05） */}
            {instantAlerts ? (
              <div className={row}>
                <Heart size={17} className={icon} />
                <span className="text-[15px] flex-1">♡するだけで届く</span>
                <Check size={17} style={{ color: 'var(--accent-text)' }} />
              </div>
            ) : (
              <div className={row}>
                <Heart size={17} className={icon} />
                <span className="text-[15px] flex-1">♡でベルもON</span>
                <Toggle checked={bell.onLike} onChange={(v) => onToggleBell('onLike', v)} />
              </div>
            )}
            <div className={row} style={line}>
              <Bell size={17} className={icon} />
              <span className="text-[15px] flex-1">受付・締切・発売の前</span>
              <select value={leadDays} onChange={(e) => onChangeLead(Number(e.target.value))} aria-label="何日前に知らせるか"
                className="bg-transparent text-[15px] outline-none text-right py-3 -my-3" style={{ color: 'var(--input-text)' }}>
                {[0, 1, 2, 3, 5, 7].map((d) => <option key={d} value={d}>{d === 0 ? '当日の朝' : `${d}日前と当日`}</option>)}
              </select>
            </div>
            <button onClick={instantAlerts ? undefined : () => goPremium('instantAlerts')} className={`${row} w-full text-left ${instantAlerts ? '' : 'pressable'}`} style={line}>
              <Zap size={17} className={icon} />
              <span className="text-[15px] flex-1">受付開始の瞬間</span>
              {premiumMark}
            </button>
            <button onClick={() => (priceAlerts ? (haptic.select(), navigate('/price-drops')) : goPremium('priceAlerts'))} className={`${row} w-full text-left pressable`} style={line}>
              <TrendingDown size={17} className={icon} />
              <span className="text-[15px] flex-1">値下げ・再入荷</span>
              {priceAlerts ? <ChevronRight size={16} className="text-label-tertiary" /> : premiumMark}
            </button>
          </div>
          <p className="text-[11px] text-label-secondary px-1 mt-1.5">
            {instantAlerts ? '止めたい予定は、ベルをOFFに' : 'ベルを押した予定に届きます'}
          </p>

          {/* 3. フォロー中の作品の新着（2026-10-04 から無料も毎朝9時。プレミアムは届き方を選べる） */}
          <p className={label}>フォロー中の作品</p>
          <div className={card} style={cardBg}>
            <div className={row}>
              <Sparkles size={17} className={icon} />
              <span className="text-[15px] flex-1">新着・締切</span>
              <Toggle checked={digestOn} onChange={onToggleDigest} />
            </div>
            {digestOn && (
              premium ? (
                <div className={row} style={line}>
                  <span className="w-[17px] flex-shrink-0" />
                  <span className="text-[15px] flex-1 text-label-secondary">新着の届き方</span>
                  <select value={notifyMode} onChange={(e) => void onChangeMode(e.target.value as NotifyMode)} aria-label="新着の届き方"
                    className="bg-transparent text-[15px] outline-none text-right py-3 -my-3" style={{ color: 'var(--input-text)' }}>
                    <option value="instant">すぐ</option>
                    <option value="thrice">1日3回</option>
                    <option value="daily">毎朝9時</option>
                  </select>
                </div>
              ) : (
                <button onClick={FEATURE_PREMIUM ? () => goPremium('newEventDigest') : undefined} className={`${row} w-full text-left ${FEATURE_PREMIUM ? 'pressable' : ''}`} style={line}>
                  <span className="w-[17px] flex-shrink-0" />
                  <span className="text-[15px] flex-1 text-label-secondary">新着の届き方</span>
                  <span className="text-[15px] text-label-secondary">毎朝9時</span>
                  {FEATURE_PREMIUM && <><span className="text-[11px] text-label-secondary ml-1">すぐ</span>{premiumMark}</>}
                </button>
              )
            )}
            {/* 作品ごと（止める・届き方）。作品が多いと長くなるので、押して開く */}
            {works.length > 0 && (
              <>
                <button onClick={() => { haptic.select(); setWorksOpen((v) => !v); }} aria-expanded={worksOpen}
                  className={`${row} w-full text-left pressable`} style={line}>
                  <span className="w-[17px] flex-shrink-0" />
                  <span className="text-[15px] flex-1 text-label-secondary">作品ごと</span>
                  <span className="text-[13px] text-label-secondary">{works.length}作品</span>
                  <ChevronRight size={16} className="text-label-tertiary" style={{ transform: worksOpen ? 'rotate(90deg)' : undefined }} />
                </button>
                {worksOpen && works.map((w) => (
                  <div key={w.id} className="flex items-center gap-2.5 pl-[38px] pr-3 py-2.5" style={line}>
                    {workImages[w.id]
                      ? <img src={workImages[w.id]} alt="" className="w-5 h-5 rounded-[8px] object-cover flex-shrink-0" />
                      : <span className="w-5 h-5 rounded-[8px] flex-shrink-0" style={{ backgroundColor: workColors.get(w.id) ?? 'var(--accent-color)' }} />}
                    <span className="text-[15px] flex-1 truncate">{w.name}</span>
                    {premium ? (
                      <select value={workChoice(w)} onChange={(e) => void onChangeWorkMode(w, e.target.value as NotifyMode | 'off' | 'default')}
                        className="bg-transparent text-[13px] outline-none text-right py-3 -my-3" style={{ color: 'var(--input-text)' }}>
                        <option value="default">全体と同じ</option>
                        <option value="instant">{MODE_LABEL.instant}</option>
                        <option value="thrice">{MODE_LABEL.thrice}</option>
                        <option value="daily">{MODE_LABEL.daily}</option>
                        <option value="off">通知しない</option>
                      </select>
                    ) : (
                      <Toggle checked={!mutedWorks.has(w.id)} onChange={() => void onToggleWork(w)} />
                    )}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
