import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, BellRing, ChevronRight, Heart, TrendingDown } from 'lucide-react';
import { App } from '@capacitor/app';
import { listSavedEvents, listAllParticipatedWorks, type Work } from '../lib/api';
import { getCached, setCached } from '../lib/swrCache';
import { buildWorkColorMap } from '../lib/workColors';
import { loadWorkImages } from '../lib/workImages';
import { loadNotifyLeadDays, saveNotifyLeadDays, loadBellPrefs, saveBellPrefs, type BellPrefs, loadMutedWorkIds, toggleMutedWorkId } from '../lib/constants';
import { ensurePermission, notificationPermission, notificationsSupported, rescheduleAll } from '../lib/notifications';
import { pushSupported, isDigestOn, setDigestOn, getNotifyMode, setNotifyMode, getWorkNotifyModes, setWorkNotifyMode, registerPush, type NotifyMode } from '../lib/push';
import { authHeaders } from '../lib/apiAuth';
import { useFeature, usePremium } from '../lib/premium';
import { FEATURE_PREMIUM } from '../lib/constants';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/ui/Toast';
import Toggle from '../components/ui/Toggle';
import { haptic } from '../lib/haptics';

// 通知の設定をまとめたページ。マイページから開く。
//
// バラバラにあると「通知が来ない」ときに見る場所が分からないので1枚にまとめた。
// 一番上は**許可の状態**。ここが断られていると下の設定は全部意味を持たないため、
// 最初に出して、その場で直せるなら直せるようにしている。

const MODE_LABEL: Record<NotifyMode, string> = { instant: 'すぐ', thrice: '1日3回', daily: '1日1回' };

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
  const [notifyMode, setNotifyModeState] = useState<NotifyMode>(getNotifyMode());
  const [bell, setBell] = useState<BellPrefs>(loadBellPrefs());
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
  const onChangeWorkMode = async (w: Work, next: NotifyMode | 'off' | 'default') => {
    haptic.select();
    const prev = workChoice(w);
    if (next === prev) return;
    // 通知しない ⇔ それ以外 は、今までのミュートを切り替える（値下げ・再入荷も一緒に止まる・戻る）
    if ((next === 'off') !== (prev === 'off')) setMutedWorks(toggleMutedWorkId(w.id));
    if (next !== 'off') {
      const mode = next === 'default' ? null : next;
      setWorkModes((m) => { const n = { ...m }; if (mode) n[w.id] = mode; else delete n[w.id]; return n; });
      if (user && !(await setWorkNotifyMode(user.id, w.id, mode))) { toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
    }
    toast(next === 'off' ? `「${w.name}」の通知を止めました` : next === 'default' ? `「${w.name}」は全体の設定でお知らせします` : `「${w.name}」の新着を${MODE_LABEL[next]}でお知らせします`);
  };
  const onToggleWork = (w: Work) => {
    haptic.select();
    const next = toggleMutedWorkId(w.id);
    setMutedWorks(next);
    toast(next.has(w.id) ? `「${w.name}」の通知を止めました` : `「${w.name}」の通知を受け取ります`);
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
    if (user) await setDigestOn(user.id, next);
    toast(next ? '毎朝9時にまとめてお知らせします' : '新着のまとめ通知を止めました');
  };

  const onChangeMode = async (next: NotifyMode) => {
    haptic.select();
    const prev = notifyMode;
    setNotifyModeState(next);
    const ok = user ? await setNotifyMode(user.id, next) : false;
    if (!ok) { setNotifyModeState(prev); toast('変更できませんでした。時間をおいてお試しください', 'error'); return; }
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
      if (r.status === 429) toast('少し時間をおいてお試しください');
      else if (!r.ok) toast('送れませんでした。時間をおいてお試しください', 'error');
      else if (!j.devices) toast('この端末の宛先が登録できていません。アプリを開き直してから、もう一度お試しください', 'error');
      else if (!j.sent) toast('送れませんでした。アプリを開き直してから、もう一度お試しください', 'error');
      else toast(`テスト通知を送りました（${j.sent}台）。数秒で届かなければ、端末の通知の設定を確かめてください`);
    } catch {
      toast('送れませんでした。電波のよいところでお試しください', 'error');
    } finally {
      setTesting(false);
    }
  };

  const row = 'px-3 py-2.5 border-b border-subtle';

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app flex-1 flex flex-col">
        <div className="sticky top-0 z-20 flex items-center gap-1 px-2 py-2 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 8px)' }}>
          <button onClick={() => { haptic.select(); navigate(-1); }} aria-label="戻る" className="pressable tap-44 p-2"><ArrowLeft size={22} /></button>
          <span className="text-[16px] font-bold flex-1">通知</span>
        </div>

        <div className="px-3 pt-2 pb-8">
          {/* 許可の状態。ここが断られていると下の設定は全部効かない */}
          {perm !== null && perm !== 'unsupported' && perm !== 'granted' && (
            <div className="rounded-[12px] p-3 mb-3" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
              <p className="text-[14px] font-semibold mb-1">通知が許可されていません</p>
              {perm === 'prompt' ? (
                <>
                  <p className="text-[12px] text-label-secondary mb-2.5">
                    許可すると、発売日や締切の前にお知らせできます。
                  </p>
                  <button onClick={askPermission}
                    className="pressable text-[13px] font-semibold px-4 py-2 rounded-full"
                    style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                    通知を許可する
                  </button>
                </>
              ) : (
                <p className="text-[12px] text-label-secondary">
                  一度断ると、アプリからは聞き直せません。端末の「設定」→「アプリ」→「FanHive」→「通知」からONにしてください。
                  ONにしてこの画面に戻ると、表示が切り替わります。
                </p>
              )}
            </div>
          )}
          {perm === 'unsupported' && (
            <div className="rounded-[12px] p-3 mb-3" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
              <p className="text-[12px] text-label-secondary">
                ブラウザ版では通知を出せません。アプリ版をお使いください。
              </p>
            </div>
          )}

          {/* 無料プランだと、この画面から3つの項目が丸ごと消えている。
              何も言わずに消すと「機能が無い」と読まれるので、ここで違いを出して案内へ送る。
              通知を見に来ている＝取りこぼしを気にしている人なので、一番刺さる位置 */}
          {!instantAlerts && (
            <button onClick={() => { haptic.select(); navigate('/premium'); }}
              className="pressable w-full text-left rounded-[12px] p-3 mb-3"
              style={{ border: '1.5px solid var(--accent-color)' }}>
              {/* 2026-10-05 に今の動きに合わせて直した。前は「無料プランのお知らせは翌朝のまとめ」と書いていたが、
                  無料の人に届くのは、ベルを押した予定の端末の通知（◯日前・当日の朝）だけで、受付開始のまとめは無い */}
              <p className="text-[14px] font-semibold">プレミアムなら、受付開始の瞬間に届く</p>
              <p className="text-[11px] text-label-secondary mt-1 leading-relaxed">
                無料プランでは、ベルを押した予定を前もって・当日の朝にお知らせします。
                プレミアムなら、予約受付が始まった瞬間・締切の直前と、値下げ・再入荷があったときにもお知らせします。
                新着も朝を待たずに、作品ごとに届き方を選べます。
              </p>
            </button>
          )}


          {/* ♡で通知もONにするか（2026-11-07 から既定OFF。ふだんはベルか、カレンダーで右へ払って ON にする）。
              プレミアムは♡だけで通知が ON になる（2026-12-05 柴野）ので、選ぶところは出さずに説明だけ */}
          <div className="rounded-[12px] overflow-hidden mb-4" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <div className="px-3 py-2.5">
              {instantAlerts ? (
                <>
                  <div className="flex items-center gap-2">
                    <Heart size={16} className="text-label-secondary" />
                    <span className="text-[14px] flex-1">♡した予定は通知ON</span>
                  </div>
                  <p className="text-[11px] text-label-secondary mt-1 ml-6">
                    プレミアムでは、♡しただけで通知が届きます。止めたい予定は、その予定のベルを押してOFFにします。
                  </p>
                </>
              ) : (
                <div className="flex items-center gap-2">
                  <Heart size={16} className="text-label-secondary" />
                  <span className="text-[14px] flex-1">♡を押したら通知もONにする</span>
                  <Toggle checked={bell.onLike} onChange={(v) => onToggleBell('onLike', v)} />
                </div>
              )}
            </div>
          </div>

          {/* 予定のベルを押したときに何をONにするか。ベルは1回押すだけにしたので、細かい選択はここで */}
          <p className="text-[12px] text-label-secondary px-1 mb-1.5">予定のベルを押したときにONにするもの</p>
          <div className="rounded-[12px] overflow-hidden mb-4" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            <div className={row}>
              <div className="flex items-center gap-2">
                <Bell size={16} className="text-label-secondary" />
                <span className="text-[14px] flex-1">受付開始・締切・発売の前</span>
                <Toggle checked={bell.reminder} onChange={(v) => onToggleBell('reminder', v)} />
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="flex items-center gap-2">
                <TrendingDown size={16} className="text-label-secondary" />
                <span className="text-[14px] flex-1">値下げ・再入荷（グッズ）</span>
                {priceAlerts
                  ? <Toggle checked={bell.price} onChange={(v) => onToggleBell('price', v)} />
                  : <button onClick={() => { haptic.select(); navigate('/premium'); }}
                      className="pressable text-[10px] font-bold px-1.5 py-0.5 rounded"
                      style={{ color: 'var(--accent-on)', backgroundColor: 'var(--accent-color)' }}>プレミアム</button>}
              </div>
            </div>
          </div>

          <div className="rounded-[12px] overflow-hidden" style={{ backgroundColor: 'var(--bg-secondary)' }}>
            {/* 予定のリマインダー（端末で組む・無料） */}
            <div className={row}>
              <div className="flex items-center gap-2">
                <Bell size={16} className="text-label-secondary" />
                <span className="text-[14px] flex-1">受付開始・締切・発売の前に</span>
                <select value={leadDays} onChange={(e) => onChangeLead(Number(e.target.value))}
                  className="bg-transparent text-[14px] outline-none" style={{ color: 'var(--input-text)' }}>
                  {[0, 1, 2, 3, 5, 7].map((d) => <option key={d} value={d}>{d === 0 ? '当日のみ' : `${d}日前`}</option>)}
                </select>
              </div>
              <p className="text-[11px] text-label-secondary mt-1 ml-6">
                ベルをONにした予定が対象です。{leadDays > 0 ? '当日の朝にもお知らせします。' : '当日の朝にだけお知らせします。'}
              </p>
            </div>

            {/* フォロー作品の新着まとめ（既定ON）。2026-10-04 から無料の人にも毎朝9時に送る。
                課金の人は届き方を選べる（すぐ／1日3回／1日1回） */}
            {pushSupported() && (
              <div className={row}>
                <div className="flex items-center gap-2">
                  <BellRing size={16} className="text-label-secondary" />
                  <span className="text-[14px] flex-1">フォロー作品の新着</span>
                  <Toggle checked={digestOn} onChange={onToggleDigest} />
                </div>
                {digestOn && premium && (
                  <div className="flex items-center gap-2 mt-2 ml-6">
                    <span className="text-[13px] text-label-secondary flex-1">届き方</span>
                    <select value={notifyMode} onChange={(e) => void onChangeMode(e.target.value as NotifyMode)}
                      className="bg-transparent text-[14px] outline-none" style={{ color: 'var(--input-text)' }}>
                      <option value="instant">すぐ（30分ごとにまとめて）</option>
                      <option value="thrice">1日3回（9時・13時・19時）</option>
                      <option value="daily">1日1回（9時）</option>
                    </select>
                  </div>
                )}
                <p className="text-[11px] text-label-secondary mt-1 ml-6">
                  {premium
                    ? 'フォロー中の作品に追加された予定をお知らせします。押すと、新着を1件ずつ見られます。'
                    : 'フォロー中の作品に追加された予定を、毎朝9時に1通でお知らせします。押すと、新着を1件ずつ見られます。'}
                  {!premium && FEATURE_PREMIUM && ' プレミアムなら「すぐ」「1日3回」も選べます。'}
                </p>
              </div>
            )}

            {/* 値下げ・再入荷（プレミアム・既定ONのオプトアウト） */}
            {priceAlerts && (
              <button onClick={() => { haptic.select(); navigate('/price-drops'); }} className={`pressable w-full text-left ${row}`}>
                <div className="flex items-center gap-2">
                  <TrendingDown size={16} className="text-label-secondary" />
                  <span className="text-[14px] flex-1">値下げ・再入荷</span>
                  <ChevronRight size={16} className="text-label-tertiary" />
                </div>
                <p className="text-[11px] text-label-secondary mt-1 ml-6">
                  ♡したグッズが安くなったとき、在庫が戻ったときにお知らせします。
                  止めたいものは、そのグッズのベルを押してOFFにします。
                </p>
              </button>
            )}

            {/* 受付開始・予約締切の即時通知（プレミアム・設定項目は無い＝説明だけ） */}
            {instantAlerts && (
              <div className={row}>
                <div className="flex items-center gap-2">
                  <BellRing size={16} className="text-label-secondary" />
                  <span className="text-[14px] flex-1">受付開始・締切のお知らせ</span>
                </div>
                <p className="text-[11px] text-label-secondary mt-1 ml-6">
                  ♡した予定の予約受付が始まったら、その時点でお知らせします。締切の時刻が分かっているものは、その1時間前にもお知らせします。早く受付が終わったものには届きません。
                </p>
              </div>
            )}

          </div>

          {/* 作品ごとに止める。フォロー中の作品ページから飛ばずに、ここで切り替える */}
          {works.length > 0 && (
            <>
              {/* 課金の人は、作品ごとに新着の届き方を選べる（2026-10-05）。無料の人は止めるか（毎朝9時）だけなのでトグル */}
              <p className="text-[12px] text-label-secondary px-1 mt-4 mb-0.5">{premium ? '作品ごとの届き方' : '作品ごとに通知を止める'}</p>
              <p className="text-[11px] text-label-tertiary px-1 mb-1.5">
                {premium
                  ? '新着の届き方を作品ごとに選べます。「通知しない」にすると、その作品の受付開始・締切・値下げ・再入荷も止めます'
                  : 'OFFにすると、その作品の新着のお知らせ（毎朝9時）を止めます'}
              </p>
              <div className="rounded-[12px] overflow-hidden" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                {works.map((w, i) => (
                  <div key={w.id} className={`flex items-center gap-2 px-3 py-2.5 ${i < works.length - 1 ? 'border-b border-subtle' : ''}`}>
                    {workImages[w.id]
                      ? <img src={workImages[w.id]} alt="" className="w-5 h-5 rounded-[5px] object-cover flex-shrink-0" />
                      : <span className="w-5 h-5 rounded-[5px] flex-shrink-0" style={{ backgroundColor: workColors.get(w.id) ?? 'var(--accent-color)' }} />}
                    <span className="text-[14px] flex-1 truncate">{w.name}</span>
                    {premium ? (
                      <select value={workChoice(w)} onChange={(e) => void onChangeWorkMode(w, e.target.value as NotifyMode | 'off' | 'default')}
                        className="bg-transparent text-[13px] outline-none text-right" style={{ color: 'var(--input-text)' }}>
                        <option value="default">全体の設定（{MODE_LABEL[notifyMode]}）</option>
                        <option value="instant">{MODE_LABEL.instant}</option>
                        <option value="thrice">{MODE_LABEL.thrice}</option>
                        <option value="daily">{MODE_LABEL.daily}</option>
                        <option value="off">通知しない</option>
                      </select>
                    ) : (
                      <Toggle checked={!mutedWorks.has(w.id)} onChange={() => onToggleWork(w)} />
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          {/* テスト通知（アプリ版だけ）。届けば、サーバーから端末までつながっている */}
          {pushSupported() && perm === 'granted' && (
            <div className="mt-4">
              <button onClick={() => void sendTest()} disabled={testing}
                className="pressable w-full rounded-[12px] px-3 py-3 text-[14px] font-semibold text-center"
                style={{ backgroundColor: 'var(--bg-secondary)', opacity: testing ? 0.5 : 1 }}>
                {testing ? '送っています…' : 'テスト通知を送る'}
              </button>
              <p className="text-[11px] text-label-tertiary mt-1.5 px-1">
                通知が届かないときに押してください。この端末に「テスト通知」が届けば、FanHive からの通知は届きます。
              </p>
            </div>
          )}

          {!notificationsSupported() && (
            <p className="text-[11px] text-label-tertiary mt-3 px-1">
              予定のリマインダーはアプリ版のみで動きます。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
