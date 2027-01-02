import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useLocation, useParams } from 'react-router-dom';
import { X, Plus, Check, Sparkles, Link2, Loader2, Search, Share2, CalendarPlus, Trash2, ChevronLeft, Lock } from 'lucide-react';
import Chip from '../components/ui/Chip';
import { resolveWorkName, sameWorkName } from '../lib/workName';
import { getMyStaffRole, getPersonalEvent, createPersonalEvent, updatePersonalEvent, deletePersonalEvent, searchWorks, getOrCreateWork, createEvents, addEventSchedules, toggleLike, upsertParticipation, findDuplicateEvents, findDuplicatesByTitleGlobal, distinguishSameNameByPlace, isOtherPlaceMatch, listAllParticipatedWorks, type Work } from '../lib/api';
import { serializeCategories, parseCategories, parseImageUrls, serializeImageUrls, GOODS_SUBCATEGORIES, GOODS_TAG, ONBOARDING_DEMO_KEY, isNotifyActive } from '../lib/constants';
import { sendLike } from '../lib/likeQueue';
import { notificationPermission, upcomingNotices } from '../lib/notifications';
import { DEMO_POST_TEXT } from '../lib/demoPost';
import { isPremiumCached, canFollowMore, freeFollowLimit } from '../lib/premium';
import { affiliatize, buildOffer, primaryOffer, isAffiliateUrl, offerUrl, isNoiseLink } from '../lib/affiliate';
import { parseEventsApiWithMeta, verifyAgainstPost, type ParsedEvent, type ListMeta, type ParseProgress } from '../lib/parseEvents';
import PostBuildDetail from '../components/post/PostBuildDetail';
import { canShareToApp } from '../lib/appShare';
import { holdReload } from '../lib/appUpdate';
import { logAiExtraction, logSearch } from '../lib/dataLogs';
import { maybeAddWorkAlias } from '../lib/workAliases';
import { searchProductCandidates, searchProductCandidatesWithMeta, titleMatchScore, retailerSearchUrls, highConfidenceCandidates, labelVariants, offerFromCandidate, buildPinnedOffer, variantMismatch, searchKeyword, type ProductCandidate } from '../lib/searchProduct';
import { openExternal } from '../lib/openExternal';
import type { CalendarEvent, EventSchedule, Offer } from '../types';
import { useLoadGate } from '../hooks/useLoadGate';
import { peekFollows } from '../lib/mineCache';
import LoadFailed from '../components/ui/LoadFailed';
import { useToast } from '../components/ui/Toast';
import LineLoader from '../components/ui/LineLoader';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { peekSaved, updateSaved } from '../lib/savedStore';
import WorkFollowSheet from '../components/WorkFollowSheet';
import { haptic } from '../lib/haptics';
import { todayStr, deriveItemType, type ItemType } from '../design/tokens';
import { SEASON_LABELS, DATE_LABEL_OPTIONS, ambiguousDate } from '../lib/ambiguousDate';
import SiteLink from '../components/SiteLink';

const GOODS_CATS = [...GOODS_SUBCATEGORIES, 'グルメ', '書籍'];
const EVENT_CATS = ['イベント', 'アニメ・映画', '誕生日', 'キャンペーン', GOODS_TAG];


const inputCls = 'w-full rounded-[12px] px-3 py-2.5 text-[15px] outline-none';
const dateCls = 'flex-1 rounded-[12px] px-3 py-2.5 text-[15px] outline-none';
const timeCls = 'rounded-[12px] px-3 py-2.5 text-[15px] outline-none';
const inputStyle = { backgroundColor: 'var(--fill-tertiary)', color: 'var(--input-text)' };
const labelCls = 'text-[13px] text-label-secondary mb-1 mt-4';

const DRAFT_KEY = 'fanhive_post_draft';
// 解析済みの共有内容。別の予定を確認しに行って戻ると画面が作り直され、同じ共有をまた解析していた
// （入力し直した内容も上書きされる）。下書きと同じく sessionStorage に持つ。
const SHARE_HANDLED_KEY = 'fanhive_post_share_handled';
// 解析が終わりまで進んだ共有内容。始めた印（上）だけだと、解析の途中で画面が読み込み直されたとき
// （新しい版への切り替え lib/appUpdate.ts）に「もう済んだ」扱いになり、何も始まらなかった（2026-12-17 柴野）
const SHARE_DONE_KEY = 'fanhive_post_share_done';
// 画面が閉じられる・読み込み直される所か（途中で切れた解析を「済んだ」と数えない）
let pageLeaving = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { pageLeaving = true; });
  window.addEventListener('beforeunload', () => { pageLeaving = true; });
  // 戻る・進むで同じ画面が生き返ったとき
  window.addEventListener('pageshow', () => { pageLeaving = false; });
}
function readShareDone(): string | null {
  try { return sessionStorage.getItem(SHARE_DONE_KEY); } catch { return null; }
}
// 一覧から「使わない」で消した候補の購入リンク。同じ一覧をまた解析しても出さない（端末ごと）
const DISMISSED_KEY = 'fanhive_post_dismissed_offers';
function loadDismissed(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]') as string[]); } catch { return new Set(); }
}
/** 購入リンクが全部「使わない」にしたものなら、その候補は出さない（一覧ページの候補だけ。Xのポストの候補は対象外） */
function withoutDismissed(list: ParsedEvent[]): ParsedEvent[] {
  const d = loadDismissed();
  if (!d.size) return list;
  return list.filter((p) => !(p.offers?.length && p.offers.every((o) => d.has(o.url))));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readDraft(): Record<string, any> | null {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
}
// 販路をURL重複なしで追加
function addOffer(list: Offer[], o: Offer): Offer[] {
  return o.url && !list.some((x) => x.url === o.url) ? [...list, o] : list;
}

// 共有インテント（X等の共有シート / PWA share_target）で渡された内容を取り出す。
// X アプリは url=ツイートURL, text=本文 を送る場合と、url=空・text="本文 https://t.co/xxx" の場合がある。
function readShare(sp: URLSearchParams): { url: string; text: string } {
  const urlParam = sp.get('url') || '';
  const textParam = sp.get('text') || '';
  if (!urlParam && !textParam) return { url: '', text: '' };
  const firstUrl = (s: string) => s.match(/https?:\/\/\S+/)?.[0] ?? '';
  const url = urlParam.startsWith('http') ? urlParam
    : textParam.startsWith('http') ? textParam
    : firstUrl(textParam) || firstUrl(urlParam) || urlParam || textParam;
  const text = (() => {
    if (!urlParam.startsWith('http')) return '';
    const s = textParam.replace(/https?:\/\/\S+/g, '').trim();
    return s.length > 5 ? s : '';
  })();
  return { url, text };
}

// personal: 自分用の予定（/personal/:id。2026-09-30 柴野「今までの投稿フォームをそのまま使う」）。
//   同じフォームで、必須は作品（フォロー中から選ぶ）とタイトルだけ。カテゴリは自由に足せる。
//   AI入力・重複検知・販売先を探す・購入リンクの一覧は出さない（リンクは1つだけ持てる）。本人のカレンダーにだけ入る
export default function PostNew({ personal = false }: { personal?: boolean } = {}) {
  const navigate = useNavigate();
  const { id: personalId } = useParams();
  const editingPersonal = personal && !!personalId && personalId !== 'new';
  const location = useLocation();
  // 投稿したものをカレンダーに登録するか。前は自分の投稿が必ず入っていた（外せなかった）。
  // 選んだものは覚えておく（毎回外すのは手間なので）
  const [addToCalendar, setAddToCalendar] = useState(() => {
    try { return localStorage.getItem('fan_post_add_calendar') !== '0'; } catch { return true; }
  });
  const [searchParams] = useSearchParams();
  const { user, lost, tries, retry } = useLoadGate();
  const toast = useToast();
  // 店の一覧ページの解析は運営だけ（api/parse-event.ts）。説明文もそれに合わせる
  const [isStaff, setIsStaff] = useState(false);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    getMyStaffRole(user.id).then((r) => { if (alive) setIsStaff(r === 'admin'); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 共有から来たときは「新しい予定」なので下書きを引き継がない（前の予定の入力が残るのを防ぐ）
  const share = readShare(personal ? new URLSearchParams() : searchParams);
  // 自分用の予定は下書きを使わない（みんなへの投稿の下書きと混ざらないように）
  // ただし、この共有をもう解析し終えているなら（読み込み直し・別の画面から戻ってきた）、そのときの入力を戻す
  const shareParsed = useRef(!!share.url && readShareDone() === `${share.url} | ${share.text}`).current;
  const draft0 = useRef((share.url && !shareParsed) || personal ? null : readDraft()).current;
  const today = todayStr();
  // カレンダーの「この日に追加」から来たときは、その日付を入れて開く（下書きの日付より優先）。
  // 自分の予定の ?date= は、カレンダーで見ていた月（人が選んだ日ではない）なので、欄には入れない
  const dateParam = searchParams.get('date');
  const monthParam = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null;
  const presetDate = personal ? null : monthParam;
  // 自分の予定は空から始める（触っていない発売日に、今日が入ったまま保存されていた）
  const firstDate = personal ? '' : today;
  const [type, setType] = useState<ItemType>(draft0?.type ?? 'goods');  // 自分用の予定も最初はグッズ（柴野 2026-09-30）
  const [workId, setWorkId] = useState<string | null>(draft0?.workId ?? null);
  const [workName, setWorkName] = useState<string>(draft0?.workName ?? '');
  const [workQuery, setWorkQuery] = useState<string>(draft0?.workQuery ?? '');
  const [workResults, setWorkResults] = useState<Work[]>([]);
  // 表記ゆれ辞書からの候補。「ぼざろ」「ドラクエ」は既存作品名の部分一致では出てこない
  const [masterNames, setMasterNames] = useState<string[]>([]);
  const [workSheetOpen, setWorkSheetOpen] = useState(false);
  const [title, setTitle] = useState<string>(draft0?.title ?? '');
  const [cats, setCats] = useState<Set<string>>(new Set(draft0?.cats ?? []));
  const [allDay, setAllDay] = useState<boolean>(draft0?.allDay ?? true);
  const [dateTBD, setDateTBD] = useState<boolean>(presetDate ? false : (draft0?.dateTBD ?? false));
  const [dateLabel, setDateLabel] = useState<string>(presetDate ? '' : (draft0?.dateLabel ?? '')); // 上旬/中旬/下旬/中/春頃…
  const [date, setDate] = useState<string>(presetDate ?? draft0?.date ?? firstDate);
  const [endDate, setEndDate] = useState<string>(presetDate ?? draft0?.endDate ?? firstDate);
  const [time, setTime] = useState<string>(draft0?.time ?? '');
  const [endTime, setEndTime] = useState<string>(draft0?.endTime ?? '');
  const [isOrder, setIsOrder] = useState<boolean>(draft0?.isOrder ?? false);
  const [preAllDay, setPreAllDay] = useState<boolean>(draft0?.preAllDay ?? true);
  const [preStart, setPreStart] = useState<string>(draft0?.preStart ?? firstDate);
  const [preEnd, setPreEnd] = useState<string>(draft0?.preEnd ?? firstDate);
  // 受付終了日を手動で触るまでは発売日に自動追従させる（下書き復元時は触った扱い）
  const [preEndTouched, setPreEndTouched] = useState<boolean>(!!draft0);
  const [preStartTime, setPreStartTime] = useState<string>(draft0?.preStartTime ?? '');
  const [preEndTime, setPreEndTime] = useState<string>(draft0?.preEndTime ?? '');
  const [price, setPrice] = useState<string>(draft0?.price ?? '');
  const [link, setLink] = useState<string>(draft0?.link ?? '');
  const [offers, setOffers] = useState<Offer[]>(draft0?.offers ?? []);
  const [showExtra, setShowExtra] = useState<boolean>(draft0?.showExtra ?? false);
  const [stockNote, setStockNote] = useState<string>(draft0?.stockNote ?? '');
  const [memo, setMemo] = useState<string>(draft0?.memo ?? '');
  const [imageUrl, setImageUrl] = useState<string>(draft0?.imageUrl ?? '');
  const [prefecture, setPrefecture] = useState<string>(draft0?.prefecture ?? '');
  const [locationDetail, setLocationDetail] = useState<string>(draft0?.locationDetail ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Xのポストから追加は、最初はリンクの入力欄だけを出し、解析してからフォームを開く（リンクなしで投稿させない。2026-09-30 柴野）。
  // Xから直接共有したとき・下書きを戻したとき・自分用の予定は最初から開く
  const [formOpen, setFormOpen] = useState<boolean>(personal || !!share.url || searchParams.get('demo') === '1' || !!draft0?.formOpen);
  // 自分用の予定: フォロー中の作品（ここからだけ選べる）と、自分で足したカテゴリ
  // null は、まだ読めていない
  const [myWorks, setMyWorks] = useState<Work[] | null>(() => (personal && user ? peekFollows(user.id) : null));
  // 直す画面: 中身が入ったか・読めなかったか・もう触ったか
  const [loaded, setLoaded] = useState(!editingPersonal);
  const [loadFailed, setLoadFailed] = useState(false);
  const touched = useRef(false);
  const [newCat, setNewCat] = useState('');
  // AI入力
  const [aiText, setAiText] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [parsedList, setParsedList] = useState<ParsedEvent[] | null>(draft0?.parsedList ?? null);
  // AI が読んでいる途中の様子（予定の詳細ページが組み上がっていく。PostBuildDetail）。読み終えたら null
  const [build, setBuild] = useState<ParseProgress | null>(
    // 共有から来たときは、最初の1コマから組み上がる画面にする（入力欄が一瞬見えていた）
    share.url && !shareParsed ? { image: null, events: [], stage: 'post' } : null);
  // 投稿できた後の締めくくり（♡ が付いて「カレンダーに入りました」）を出している間
  const [posted, setPosted] = useState<{ calendar: boolean; notify: boolean } | null>(null);
  // 同じポストの2件目以降を確かめているところ（なぜ別の予定が出たのかを、上に1行で言う）
  const [followUp, setFollowUp] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // 読み終えた予定を、カードで確かめているところ（2026-12-16 柴野: 合っていれば「投稿する」を押すだけ。直すときだけフォームを開く）
  const [review, setReview] = useState<boolean>(draft0?.review ?? false);
  // AI が読み取った、同じ予定の中の回（昼の部・二次受付など）。投稿と一緒に入れる
  const [parsedSchedules, setParsedSchedules] = useState<NonNullable<ParsedEvent['schedules']>>([]);
  // 解析で複数見つかったとき、選んで反映したもの以外の残り。1件投稿したらこの一覧に戻って続けて投稿する
  // （前は1つ選ぶと残りが消え、全部登録するには解析からやり直しだった）
  const [pendingParsed, setPendingParsed] = useState<ParsedEvent[]>(draft0?.pendingParsed ?? []);
  // 一覧から選んでフォームに入れた候補と、一覧での位置。閉じる・戻るで一覧のその位置に戻す
  // （前は閉じると解析結果ごと消え、解析し直すしかなかった）
  const [fromList, setFromList] = useState<{ p: ParsedEvent; index: number } | null>(draft0?.fromList ?? null);
  // 一覧ページ（公式通販・アニメイト・ムービック）を解析したときの補足。登録済みで外した数と、続きのページ
  const [listMeta, setListMeta] = useState<(ListMeta & { url: string }) | null>(draft0?.listMeta ?? null);
  const [loadingMore, setLoadingMore] = useState(false);
  // 公式通販のシリーズの一覧で「まとめる」ために選んだ行
  const [mergePick, setMergePick] = useState<Set<number>>(new Set());
  // いまフォームに入っている解析結果（リンクを外したとき、その商品を1件の予定として一覧に戻すのに使う）
  const appliedRef = useRef<ParsedEvent | null>(null);
  // ライブ重複検知
  const [dupMatches, setDupMatches] = useState<{ id: string; title: string }[]>([]);
  const [dupDismissed, setDupDismissed] = useState(false);
  // 同じ予定と言い切れるもの（同じ商品ページ・名前と日付/期間が同じ）がある。閉じられない・投稿もさせない
  const [dupStrong, setDupStrong] = useState(false);
  // 同じ名前で都道府県が違う既存予定（巡回POP UPの別会場など）。重複ではないので警告にせず、
  // 投稿時にタイトルへ都道府県を付けて区別することを知らせるだけ。
  const [otherPlaces, setOtherPlaces] = useState<string[]>([]);
  // 販売先候補検索
  const [candidates, setCandidates] = useState<ProductCandidate[] | null>(null);
  const [searchingProduct, setSearchingProduct] = useState(false);
  // 候補は複数選んでまとめて追加できる（種類違いを全部付けたいとき）
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);

  // 開いたら最上部から（前ページのスクロール位置を引き継がない）
  useEffect(() => {
    let el = rootRef.current?.parentElement as HTMLElement | null;
    while (el) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') el.scrollTop = 0;
      el = el.parentElement;
    }
    window.scrollTo(0, 0);
  }, []);

  // 投稿し終えて画面を離れるところ。下書きを消したあとの描き直しで、投稿済みの内容をまた下書きに書かない
  const draftDone = useRef(false);
  // 下書き保持（確認のため離れて戻っても内容を復元）。毎レンダーで保存。
  useEffect(() => {
    if (personal || draftDone.current) return;
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
      formOpen, review, type, workId, workName, workQuery, title, cats: [...cats], allDay, dateTBD, dateLabel, date, endDate, time, endTime,
      isOrder, preAllDay, preStart, preEnd, preStartTime, preEndTime, price, link, offers, showExtra, stockNote, memo, imageUrl, prefecture, locationDetail,
      parsedList, pendingParsed, listMeta, fromList,
    }));
  });
  const clearDraft = () => sessionStorage.removeItem(DRAFT_KEY);
  // 共有インテント経由では /post が履歴の最初のページになり navigate(-1) が
  // no-op になる（投稿後も画面が残り「投稿中…」のまま見える）。戻り先が
  // 無ければホームへ置き換え遷移する。
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };
  // 閉じた・投稿した後に同じポストをまた共有したら、もう一度解析する
  const forgetShare = () => { try { sessionStorage.removeItem(SHARE_HANDLED_KEY); sessionStorage.removeItem(SHARE_DONE_KEY); } catch { /* ignore */ } };
  // 一覧から候補を選んだ状態で閉じたら、画面を閉じずに一覧へ戻る（下の「戻る」と同じ）
  const onClose = () => {
    // 戻る先が無いとき（投稿の締めくくりの間に「戻る」を押して履歴の先頭にいる）は、押しても何も起きなくなるので閉じる
    if (fromList && ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) { navigate(-1); return; }
    clearDraft(); forgetShare(); goBack();
  };

  // 受付終了日の既定値は発売日（日付未定なら空＝未定のまま）。手動で編集したら追従をやめる
  useEffect(() => {
    if (!personal && isOrder && !preEndTouched) setPreEnd(dateTBD ? '' : (date || ''));
  }, [isOrder, date, dateTBD, preEndTouched]);

  // 保存の間も、新しい版への切り替えで画面を読み込み直さない（投稿が途中で切れる・二重になるのを防ぐ）
  useEffect(() => { if (!saving) return; return holdReload(); }, [saving]);

  // 共有シートから来た内容（?url / ?text）を受けて自動でAI解析。
  // アプリを閉じずに再度Xから共有すると、同じ /post に search だけ変えて遷移するので
  // このコンポーネントは再マウントされない。共有内容が変わったらフォームを初期化してから解析する。
  const shareKey = `${share.url} | ${share.text}`;
  // 「済んだ」と見るのは、解析が終わりまで進んだ共有だけ（途中で読み込み直されたら、もう一度解析する）
  const handledShare = useRef<string | null>(readShareDone());
  useEffect(() => {
    if (!share.url || handledShare.current === shareKey) return;
    const isFirst = handledShare.current === null;
    handledShare.current = shareKey;
    try { sessionStorage.setItem(SHARE_HANDLED_KEY, shareKey); } catch { /* 覚えられなくても動く */ }
    if (!isFirst) resetForm(); // 2回目以降＝前の予定の入力が残っているので消す
    setAiText(share.url);
    void runParse({ url: share.url, sharedText: share.text || undefined }).finally(() => {
      // 少し待ってから印を付ける。画面が読み込み直されると通信が切れて「失敗で終わった」形でここへ来るが、
      // そのときは画面ごと無くなるので、この待ちは走らない（＝読み込み直した後にもう一度解析する）
      setTimeout(() => {
        if (pageLeaving) return;
        try { sessionStorage.setItem(SHARE_DONE_KEY, shareKey); } catch { /* 覚えられなくても動く */ }
      }, 500);
    });
  }, [shareKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // 初回オンボーディングのAI体験（?demo=1）。例のポストを**本番と同じ経路で**解析する。
  // モックにしないのは、画像・購入リンク・価格が自動で埋まるところまで見せたいため。
  // 保存だけはしない（架空の投稿を「探す」に流さない）。判定は onSubmit 側。
  const demo = searchParams.get('demo') === '1';
  const confirm = useConfirm();
  const demoStarted = useRef(false);
  useEffect(() => {
    if (!demo || demoStarted.current) return;
    demoStarted.current = true;
    runParse({ url: DEMO_POST_TEXT });
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps

  // 作品オートコンプリート（名寄せ簡易版: 既存検索＋新規作成）
  useEffect(() => {
    const q = workQuery.trim();
    if (!q || workId) { setWorkResults([]); setMasterNames([]); return; }
    let alive = true;
    const t = setTimeout(() => {
      searchWorks(q).then((r) => {
        if (!alive) return;
        setWorkResults(r);
        // 検索クエリログ（データ資産化②の素材）
        logSearch('post_work', q, r.length, user?.id);
      }).catch(() => {});
      resolveWorkName(q).then((res) => {
        if (!alive) return;
        const names = res.canonical ? [res.canonical] : res.candidates.map((c) => c.name).slice(0, 4);
        setMasterNames(names.filter((n) => n !== q));
      }).catch(() => setMasterNames([]));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [workQuery, workId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 重複を探すときに渡す今の入力（入力中の検知と、投稿ボタンを押したときの確認で同じものを見る）
  const dupOpts = (offersNow: Offer[]) => ({
    date: dateTBD ? null : (date || null), endDate: dateTBD ? null : (endDate || null),
    workName: workName || workQuery.trim() || null, prefecture: type === 'event' ? (prefecture || null) : null,
    // 購入先が同じなら、タイトルが違っても同じ予定（2026-10-04 フリーレンのクリスマスグッズが2つになっていた）
    buyUrls: [link, ...offersNow.map((o) => o.url)],
    // 予約・受注の期間と画像も見る（2026-10-04 呪術廻戦PLAZA は発売日の欄がずれていて、名前も「＆」1文字違いだった）
    preorderStart: isOrder ? (preStart || null) : null, preorderEnd: isOrder ? (preEnd || null) : null,
    imageUrls: parseImageUrls(imageUrl || undefined),
  });

  // ライブ重複検知（タイトル＋作品が分かれば。作品は未選択でも名前から既存を解決）
  useEffect(() => {
    // 自分用の予定は重複を気にしない（自分のメモなので邪魔になるだけ）
    if (personal || !title.trim()) { setDupMatches([]); setOtherPlaces([]); return; }
    let alive = true;
    const t = setTimeout(async () => {
      let wid = workId;
      if (!wid && workQuery.trim()) {
        const rs = await searchWorks(workQuery.trim()).catch(() => [] as Work[]);
        wid = rs.find((w) => w.name === workQuery.trim())?.id ?? null;
      }
      const seen = new Map<string, string>();
      const places = new Set<string>();
      let strong = false;
      if (wid) {
        const catStr = cats.size ? serializeCategories([...cats]) : null;
        const dup = await findDuplicateEvents(wid, title.trim(), null, catStr ?? null, dupOpts(offers))
          .catch(() => ({ byUrl: [], byTitle: [], byDateKeyword: [], strong: [] }));
        const pref = type === 'event' ? prefecture : null;
        for (const m of dup.byTitle) if (isOtherPlaceMatch(m, pref)) places.add(m.prefecture!);
        strong = dup.strong.length > 0;
        for (const m of [...dup.strong, ...dup.byUrl, ...dup.byTitle.filter((m) => !isOtherPlaceMatch(m, pref)), ...dup.byDateKeyword]) if (!seen.has(m.id)) seen.set(m.id, m.title);
      } else {
        // 作品未確定でもタイトルで全体検知（保守的・正規化完全一致）
        const g = await findDuplicatesByTitleGlobal(title.trim()).catch(() => []);
        for (const m of g) if (!seen.has(m.id)) seen.set(m.id, m.title);
      }
      if (!alive) return;
      setDupMatches([...seen].map(([id, t2]) => ({ id, title: t2 })));
      setDupStrong(strong);
      setOtherPlaces([...places]);
      setDupDismissed(false);
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [workId, workQuery, title, date, endDate, dateTBD, prefecture, type, link, offers, isOrder, preStart, preEnd, imageUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const catList = type === 'goods' ? GOODS_CATS : EVENT_CATS;
  const toggleCat = (c: string) => {
    haptic.select();
    setCats((prev) => { const n = new Set(prev); n.has(c) ? n.delete(c) : n.add(c); return n; });
  };

  // 解析結果をフォームに反映
  // AI教師データログ用: 直近の解析入力と、フォームに反映したAI出力を保持し、
  // 投稿完了時に「入力×AI出力×最終保存値」をセットで記録する（データ資産化①）
  const aiSourceRef = useRef<{ sourceUrl?: string; sourceText?: string; sourceKind: 'url' | 'image' | 'shared_text' } | null>(null);
  const aiLogRef = useRef<{ sourceUrl?: string; sourceText?: string; sourceKind: 'url' | 'image' | 'shared_text'; output: ParsedEvent } | null>(null);

  // フォームを初期状態へ戻す（別の予定を続けて入力するとき、前の内容を持ち越さない）
  const resetForm = () => {
    setType('goods'); setWorkId(null); setWorkName(''); setWorkQuery(''); setWorkResults([]);
    setTitle(''); setCats(new Set()); setAllDay(true); setDateTBD(false); setDateLabel('');
    setDate(today); setEndDate(today); setTime(''); setEndTime('');
    setIsOrder(false); setPreAllDay(true); setPreStart(today); setPreEnd(today); setPreEndTouched(false);
    setPreStartTime(''); setPreEndTime('');
    setPrice(''); setLink(''); setOffers([]); setShowExtra(false); setStockNote(''); setMemo('');
    setImageUrl(''); setPrefecture(''); setLocationDetail('');
    setError(''); setAiError(''); setParsedList(null); setPendingParsed([]); setMergePick(new Set()); setListMeta(null); setFromList(null);
    setReview(false);
    appliedRef.current = null;
    setCandidates(null); setSearchingProduct(false); setPicked(new Set());
    setDupMatches([]); setDupDismissed(false); setDupStrong(false);
    aiSourceRef.current = null; aiLogRef.current = null;
    draftDone.current = false;
    clearDraft();
  };

  // アフィリンクが取れていないグッズは、AI入力の画面でその場で販売先を探して添付する。
  // 高信頼（公式店/高一致度）なら自動で追加、確度が足りなければ候補を出して手動で選んでもらう。
  // 販売先を検索済みのタイトル。投稿時に同じ検索をもう一度しない（楽天は1秒1回の制限で間隔を空けて
  // 5回叩くので、それだけで投稿が3〜4秒待たされていた）
  const searchedTitles = useRef(new Set<string>());
  const autoFindOffers = async (t: string, w: string, current: Offer[]) => {
    if (!t.trim() || current.some((o) => isAffiliateUrl(offerUrl(o)))) return;
    searchedTitles.current.add(t.trim());
    setSearchingProduct(true); setCandidates(null);
    try {
      const kw = searchKeyword(w, t);
      const { items, animateTotal } = await searchProductCandidatesWithMeta(kw);
      const picks = highConfidenceCandidates(t, items, w);
      if (picks.length) {
        const now = new Date().toISOString();
        let next = picks.map((c) => offerFromCandidate(c, now));
        // 種類違いが多い（アニメイトの総件数が付けた数より多い）ときは、取りこぼしても辿れるように
        // アニメイトの検索結果も購入リンクとして付ける（本人要望・2026-09-26）
        const fromAnimate = picks.filter((c) => c.retailer === 'アニメイト').length;
        const missing = animateTotal != null && animateTotal > fromAnimate && picks.some((c) => c.label);
        if (missing) next = [...next, searchOffer('アニメイト', kw)];
        setOffers((prev) => next.reduce(addOffer, prev));
        if (picks[0].price) setPrice((prev) => prev || String(picks[0].price));
        if (picks[0].image) setImageUrl((prev) => prev || picks[0].image);
        const kinds = new Set(picks.map((c) => c.label).filter(Boolean)).size;
        toast(kinds >= 2 ? `${kinds}種類の購入リンクを追加しました` : `購入リンクを${picks.length}件追加しました`);
        if (missing) toast(`アニメイトの検索結果も追加しました（全${animateTotal}件）`);
      } else if (items.length) {
        setCandidates(items);
      }
    } catch { /* 検索失敗は無視（「販売先を探す」で手動リトライできる） */ }
    finally { setSearchingProduct(false); }
  };

  // グッズのタイトルを入れ終えたら販売先を探す（AI入力を使わない投稿でも候補が見えるように）。
  // 確実なものだけ自動で付き、怪しいものは候補に並ぶだけ＝選ばないと付かない。同じタイトルでは探し直さない。
  const lastSearchedTitle = useRef('');
  const onTitleBlur = () => {
    const t = title.trim();
    if (type !== 'goods' || !t || demo || t === lastSearchedTitle.current) return;
    lastSearchedTitle.current = t;
    void autoFindOffers(t, workName || workQuery, offers);
  };

  /** 正式表記の候補を選んだとき。既に同名の作品があればそれに確定し、無ければ入力欄を正式表記にする */
  const pickWorkName = (name: string) => {
    haptic.select();
    setWorkQuery(name); setWorkName(name); setWorkId(null);
    setWorkResults([]); setMasterNames([]);
    searchWorks(name).then((rs) => {
      const exact = rs.find((w) => w.name === name);
      if (exact) { setWorkId(exact.id); setWorkName(exact.name); }
    }).catch(() => {});
  };

  const applyParsed = (p: ParsedEvent) => {
    appliedRef.current = p;
    setFormOpen(true);
    if (aiSourceRef.current) aiLogRef.current = { ...aiSourceRef.current, output: p };
    const parsedType = deriveItemType({ category: p.category ?? undefined });
    setType(parsedType);
    if (p.title) setTitle(p.title);
    if (p.work) {
      // 作品の名寄せ: まず表記ゆれ辞書で正式表記に直し、既存に完全一致があれば確定。
      // AIは「略称は正式名称に直す」と指示していても表記が揺れるので、ここで揃える
      const name = p.work;
      setWorkId(null); setWorkName(''); setWorkQuery(name);
      resolveWorkName(name)
        .then((res) => res.canonical ?? name)
        .catch(() => name)
        .then((canonical) => {
          if (canonical !== name) setWorkQuery(canonical);
          return searchWorks(canonical).then((rs) => {
            const exact = rs.find((w) => w.name === canonical);
            if (exact) { setWorkId(exact.id); setWorkName(exact.name); }
          });
        })
        .catch(() => {});
    }
    if (p.price != null) setPrice(String(p.price));
    // カテゴリ。イベントで物販あり（AI検出）なら「グッズあり」を付与（グッズ一覧にも出る）
    const sells = parsedType === 'event' && !!p.sellsGoods;
    if (p.category || sells) {
      const finalCats = new Set(p.category ? parseCategories(p.category) : []);
      if (sells) finalCats.add(GOODS_TAG);
      setCats(finalCats);
    }
    if (p.dateLabel) {
      // 曖昧日付（上旬・春頃・月のみ等）: ラベルを保持し、代表日も入れる
      setDateTBD(true); setDateLabel(p.dateLabel);
      if (p.date) { setDate(p.date); setEndDate(p.date); }
    } else if (p.date) {
      setDateTBD(false); setDateLabel(''); setDate(p.date); setEndDate(p.endDate || p.date);
    }
    if (p.time && !p.dateLabel) { setAllDay(false); setTime(p.time); if (p.endTime) setEndTime(p.endTime); }
    setParsedSchedules(p.schedules ?? []);
    if (p.isOrderMade) {
      setIsOrder(true); if (p.preorderStart) setPreStart(p.preorderStart); if (p.preorderEnd) { setPreEnd(p.preorderEnd); setPreEndTouched(true); }
      // 「11時予約開始」のように時刻が分かれば、終日を外して時刻を入れる
      if (p.preorderStartTime || p.preorderEndTime) {
        setPreAllDay(false);
        if (p.preorderStartTime) setPreStartTime(p.preorderStartTime);
        if (p.preorderEndTime) setPreEndTime(p.preorderEndTime);
      }
    }
    // まとめ記事・ニュース・SNSのURLは購入リンクではないので販路にしない（Xのまとめアカウント対策）
    const parsedOffers = p.offers?.length
      // Shopifyのシリーズ: 中の商品のリンクがそろっている（名前・値段・在庫つき）
      ? p.offers.map((o) => ({ ...buildOffer(o.url), ...o, fetchedAt: new Date().toISOString() }))
      : p.link && !isNoiseLink(p.link) ? [buildOffer(p.link, p.price ?? undefined)] : [];
    if (parsedOffers.length) setOffers((prev) => parsedOffers.reduce(addOffer, prev));
    if (p.prefecture) setPrefecture(p.prefecture);
    if (p.locationDetail) setLocationDetail(p.locationDetail);
    if (p.imageUrl) setImageUrl(p.imageUrl);
    if (p.memo) { setShowExtra(true); setMemo(p.memo); }
    setParsedList(null); setMergePick(new Set());
    // グッズで収益リンクが取れていなければ、この場で販売先を探す（投稿時まで待たない）
    if (parsedType === 'goods' && p.title && !p.offers?.length) {
      void autoFindOffers(p.title, p.work || workName || workQuery, parsedOffers);
    }
  };

  // 作品・名前・日付が読めている（カードで確かめるだけでよい）
  const readable = (p: ParsedEvent) => !!p.title && !!p.work && !!(p.date || p.dateLabel);

  const runParse = async (body: { url?: string; imageBase64?: string; mimeType?: string; sharedText?: string }) => {
    // 解析入力を記録（画像はbase64が巨大なので本体は保存しない）
    aiSourceRef.current = body.imageBase64
      ? { sourceKind: 'image' }
      : body.sharedText
        ? { sourceKind: 'shared_text', sourceUrl: body.url, sourceText: body.sharedText }
        : /^https?:\/\//.test(body.url ?? '')
          ? { sourceKind: 'url', sourceUrl: body.url }
          : { sourceKind: 'url', sourceText: body.url };
    // 解析の間は、新しい版への切り替えで画面を読み込み直さない（終わってから）
    const releaseReload = holdReload();
    setAiLoading(true); setAiError(''); setParsedList(null); setPendingParsed([]); setListMeta(null); setReview(false); setFollowUp(false);
    // Xのポスト・貼った文章は、読めた順に少しずつ届く。届く前からカードの枠を出しておく（店の一覧は今までどおり）
    const input = body.url ?? '';
    const isLink = /^https?:\/\/\S+$/.test(input.trim());
    if (!body.imageBase64 && (!isLink || /\/\/(www\.|mobile\.)?(x|twitter)\.com\/|\/\/t\.co\//.test(input) || body.sharedText)) setBuild({ image: null, events: [], stage: 'post' });
    // 読めなかったときは、フォームを開いて自分で入れてもらう（リンクは購入・公式ページの欄に入れておく）
    const openManual = (msg: string) => {
      setAiError(msg);
      if (isStaff) return;
      setFormOpen(true);
      const u = input.match(/https?:\/\/\S+/)?.[0];
      if (u && !/\/\/(www\.|mobile\.)?(x|twitter)\.com\//.test(u)) setLink((cur) => cur || u);
    };
    try {
      const { events, list } = await parseEventsApiWithMeta(body, setBuild);
      if (list && body.url) {
        // 一覧ページ: 1件でも一覧で出す（「登録済みを除いた数」や「次のページ」を見せるため）。
        // 全部登録済みなら空の一覧に「すべて登録済み」を出す
        setListMeta({ ...list, url: body.url });
        setParsedList(withoutDismissed(events));
      } else if (events.length === 0) { openManual(isStaff ? '情報を読み取れませんでした' : '予定を読み取れませんでした。下に入力してください'); }
      else if (events.length === 1) {
        applyParsed(events[0]);
        // 作品・名前・日付が読めていれば、カードで確かめるだけ。足りなければフォームで入れてもらう
        const enough = readable(events[0]);
        setReview(enough);
        if (!enough) toast('読み取れなかったところを入れてください');
      }
      else {
        // 複数の予定が書いてあるポスト: 組み上がった予定が消えて一覧に変わると、何が起きたか分からない。
        // 読めている1件目をそのまま確かめてもらい、ほかの予定はボタンから（投稿したら残りの一覧に戻る）
        const i = events.findIndex(readable);
        if (i < 0) setParsedList(events); else pickFromList(i, events);
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      if (code === 'rate_limited') setAiError('混雑しています。少し待って再試行');
      else if (code === 'unsupported_url') openManual(isStaff
        ? '読み取れるのはXのポストと、公式通販の商品一覧ページ（ちいかわマーケットなど）です。販売先のURLは下の「購入・予約ページのURL」へ、告知は本文を貼り付けてください'
        : '読み取れないリンクです。下に入力してください');
      else openManual(isStaff ? '解析に失敗しました' : '読み取れませんでした。もう一度試すか、下に入力してください');
    } finally {
      releaseReload();
      setAiLoading(false);
      setBuild(null);
    }
  };

  const onAnalyzeText = () => { if (aiText.trim()) runParse({ url: aiText.trim() }); };

  // 一覧から候補を選んでフォームに入れる。履歴を1つ積むので、スマホの「戻る」でも一覧に戻れる
  // （同じURLに印（listPick）を付けて積むだけなので、画面は作り直されない）
  const pickFromList = (i: number, list = parsedList) => {
    if (!list) return;
    const p = list[i];
    setPendingParsed(list.filter((_, j) => j !== i));
    setFromList({ p, index: i });
    applyParsed(p);
    // Xのポストから読んだ予定は、カードで確かめるだけ（店の一覧から選んだものは今までどおりフォーム）
    setReview(!listMeta && !!p.title && !!p.work && !!(p.date || p.dateLabel));
    navigate(`${location.pathname}${location.search}`, { state: { ...(location.state as object | null), listPick: true } });
  };
  // 一覧に戻す（選んだ候補は元の位置へ。フォームに入れた内容は捨てる）
  const backToList = () => {
    if (!fromList) return;
    const list = [...pendingParsed];
    list.splice(Math.min(fromList.index, list.length), 0, fromList.p);
    const meta = listMeta;
    resetForm();
    setParsedList(list);
    setListMeta(meta);
    setFromList(null);
    window.scrollTo(0, 0);
  };
  // 最後の1件を投稿して戻るところ（下の onSubmit）。戻った先が共有で開いた投稿画面なら、一覧を出さずにホームへ
  const leaveHome = useRef(false);
  // 「戻る」（閉じる・スマホの戻る）で印の無い履歴に戻ったら一覧を出す
  useEffect(() => {
    if (leaveHome.current) { leaveHome.current = false; navigate('/', { replace: true }); return; }
    if (fromList && !(location.state as { listPick?: boolean } | null)?.listPick) backToList();
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // 要らない候補を一覧から消す。同じ一覧をまた解析しても出さないよう、購入リンクを覚えておく
  const dismissFromList = (i: number) => {
    if (!parsedList) return;
    haptic.select();
    const p = parsedList[i];
    if (p.offers?.length) {
      const d = loadDismissed();
      for (const o of p.offers) d.add(o.url);
      try { localStorage.setItem(DISMISSED_KEY, JSON.stringify([...d].slice(-2000))); } catch { /* 覚えられなくても今は消える */ }
    }
    setParsedList(parsedList.filter((_, j) => j !== i));
    setMergePick(new Set());
  };

  // 一覧ページの続き（2ページ目以降）を読んで、今の一覧の後ろに足す。登録済みはサーバーが外して返す
  const loadMore = async () => {
    if (!listMeta?.nextPage || loadingMore) return;
    haptic.select();
    setLoadingMore(true);
    try {
      const { events, list } = await parseEventsApiWithMeta({ url: listMeta.url, page: listMeta.nextPage });
      setParsedList((prev) => [...(prev ?? []), ...withoutDismissed(events)]);
      setListMeta((prev) => prev && { ...prev, excluded: prev.excluded + (list?.excluded ?? 0), read: prev.read + (list?.read ?? 0), nextPage: list?.nextPage ?? null });
    } catch {
      toast('続きを読めませんでした', 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  // 販売先候補を検索（リンク無し/価格不明の補完）
  const onSearchProduct = async () => {
    const kw = searchKeyword(workName || workQuery, title);
    if (!kw) return;
    haptic.select();
    setSearchingProduct(true); setCandidates(null); setPicked(new Set());
    const items = await searchProductCandidates(kw);
    setSearchingProduct(false);
    setCandidates(items);
  };
  const togglePick = (i: number) => {
    haptic.select();
    setPicked((prev) => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n; });
  };
  const addPicked = () => {
    if (!candidates || !picked.size) return;
    haptic.select();
    const list = [...picked].sort((a, b) => a - b).map((i) => candidates[i]);
    // 選んだものどうしで種類の名前を付ける（同じ店で2件以上選んだとき）
    const labels = labelVariants(list);
    // 自分で選んだ候補は pinned（Cronが商品名検索で別の商品に付け替えないように）
    setOffers((prev) => list.reduce((acc, c) => addOffer(acc, { ...offerFromCandidate({ ...c, label: labels.get(c) }), pinned: true }), prev));
    const c = list[0];
    // タイトルはユーザー/AIが決めたものを正とする（ショップの商品名で上書きしない）
    if (!price && c.price) setPrice(String(c.price));
    if (!imageUrl && c.image) setImageUrl(c.image);
    setCandidates(null); setPicked(new Set());
    toast(list.length > 1 ? `購入リンクを${list.length}件追加しました` : '購入リンクを追加しました');
  };
  // 「各店で探す」の検索結果ページを購入リンクとして付ける。前は押すと店のページに飛ぶだけだった。
  // 付けたリンクは下の一覧から押せば開いて確かめられる
  const searchOffer = (retailer: string, kw: string): Offer => {
    const r = retailerSearchUrls(kw).find((x) => x.retailer === retailer);
    return { ...buildOffer(r?.url ?? ''), label: '検索結果' };
  };
  const addSearchLink = (retailer: string) => {
    haptic.select();
    const o = searchOffer(retailer, searchKeyword(workName || workQuery, title));
    if (!o.url) return;
    setOffers((prev) => addOffer(prev, o));
    toast(`${retailer}の検索結果を追加しました`);
  };
  const setOfferLabel = (url: string, label: string) =>
    setOffers((prev) => prev.map((o) => (o.url === url ? { ...o, label: label || undefined } : o)));
  const addManualLink = async () => {
    const u = link.trim();
    if (!u) return;
    haptic.select();
    setLink('');
    // 貼ったURLの商品の値段をその場で取る（取れない店は入力欄の値段のまま）
    const o = await buildPinnedOffer(u, price ? Number(price) : undefined);
    setOffers((prev) => addOffer(prev, o));
    if (!price && o.price) setPrice(String(o.price));
    toast('購入リンクを追加しました');
  };
  const removeOffer = (url: string) => {
    const removed = offers.find((o) => o.url === url);
    setOffers((prev) => prev.filter((o) => o.url !== url));
    // 公式通販のシリーズから外した商品は、捨てずに1件の予定として一覧に戻す（＝「分ける」）。
    // 分ける操作を別に作ると階層が増えるので、今ある × をそのまま使う
    const src = appliedRef.current;
    const item = src?.items?.find((it) => it.url === url);
    if (!src || !item || !removed || offers.length < 2) return;
    const single: ParsedEvent = {
      ...src, title: item.title, kind: null, price: removed.price ?? null, imageUrl: item.image || src.imageUrl,
      offers: [{ ...removed, label: undefined }], items: [item],
    };
    setPendingParsed((prev) => [...prev, single]);
    toast('外した商品は、投稿後の一覧に1件として戻します');
  };

  // シリーズの一覧で選んだ行を1件にまとめる。リンクの名前は種類を付けて「お守り（ハチワレ）」にする
  // 一覧が公式通販のシリーズ（全部に商品リンクがそろっている）か。まとめるのはこのときだけ
  // （Xのポストから複数見つかった予定は日付も内容も別物なので、まとめる対象にしない）
  const seriesList = !!parsedList?.length && parsedList.every((p) => (p.offers?.length ?? 0) > 0);
  const mergeSelected = () => {
    if (!parsedList || mergePick.size < 2) return;
    haptic.select();
    const idx = [...mergePick].sort((a, b) => a - b);
    const picked = idx.map((i) => parsedList[i]);
    const titles = picked.map((p) => p.title ?? '');
    // タイトルは共通部分（「ちいかわ シーサーのおみやげやさん」）。短すぎれば先頭のタイトル
    let n = 0;
    while (titles.every((t) => t[n] !== undefined && t[n] === titles[0][n])) n++;
    // 語の途中で切れた短い切れ端（「… ラ」ンチョンマット／「… ラ」ーメン）だけ落とす。長い部分は残す
    const raw = titles[0].slice(0, n).trim();
    const cut = raw.replace(/[\s　・（(]+[^\s　・（(]*$/, '').trim();
    const common = titles.every((t) => /^[\s　]?$/.test(t[n] ?? '')) || raw.length - cut.length > 3 ? raw : cut;
    const itemTitle = (p: ParsedEvent, url: string) => p.items?.find((it) => it.url === url)?.title;
    const merged: ParsedEvent = {
      ...picked[0],
      title: common.length >= 4 ? common : titles[0],
      kind: null,
      price: Math.min(...picked.map((p) => p.price ?? Infinity).filter(Number.isFinite)),
      // 種別が違う行をまとめたら親の「グッズ」だけにする（空にするとイベント扱いになってしまう）
      category: picked.every((p) => p.category === picked[0].category) ? picked[0].category : 'グッズ',
      imageUrl: serializeImageUrls(picked.flatMap((p) => parseImageUrls(p.imageUrl ?? undefined))) ?? null,
      offers: picked.flatMap((p) => (p.offers ?? []).map((o) => ({
        ...o,
        label: o.label || itemTitle(p, o.url) || p.kind || undefined,
      }))),
      items: picked.flatMap((p) => p.items ?? []),
    };
    const next = parsedList.filter((_, i) => !mergePick.has(i));
    next.splice(idx[0], 0, merged);
    setParsedList(next); setMergePick(new Set());
  };

  // 一覧の候補をまとめて投稿する（本人要望・2026-09-27）。1件ずつ開いて投稿する手間を省く。
  // 店の一覧（全部に商品リンクがそろっている）のときだけ出す。Xのポストから見つかった複数の予定は中身を確かめてほしいので出さない
  const [bulkSaving, setBulkSaving] = useState(false);
  const bulkPost = async () => {
    if (!user || !parsedList?.length || bulkSaving) return;
    if (demo) { toast('体験ではまとめて投稿はできません'); return; }
    if (!(await confirm({ title: `${parsedList.length}件をまとめて投稿しますか？`, message: '1件ずつの確認はしません。あとから詳細ページで直せます', confirmLabel: '投稿する' }))) return;
    haptic.select();
    setBulkSaving(true);
    const works = new Map<string, string>();
    let posted = 0;
    const failed: ParsedEvent[] = [];
    // フォローしている作品か、今フォローできる作品だけ投稿する（canPostTo）。フォローできる数は投稿のたびに減る
    const follows = await listAllParticipatedWorks(user.id).catch(() => [] as Work[]);
    const willFollow = new Set<string>();
    let blocked = 0;
    let skipped = 0;
    for (const p of parsedList) {
      try {
        const name = (p.work || workName || workQuery).trim();
        if (!name || !p.title) { failed.push(p); continue; }
        const followed = follows.some((w) => sameWorkName(w.name, name)) || willFollow.has(name);
        if (!followed) {
          if (!canFollowMore(follows.length + willFollow.size, isPremiumCached())) { failed.push(p); blocked++; continue; }
          willFollow.add(name);
        }
        let wid = works.get(name) ?? (workId && sameWorkName(name, workName) ? workId : '');
        if (!wid) { wid = (await getOrCreateWork(name)).id; }
        works.set(name, wid);
        const offersP = p.offers ?? [];
        const prim = primaryOffer(offersP);
        // 同じ予定がもうあれば入れない（まとめて投稿は1件ずつの確認をしないので、ここで止める）
        const dup = await findDuplicateEvents(wid, p.title, null, p.category ?? null, {
          date: p.dateLabel ? null : (p.date || null), endDate: p.dateLabel ? null : (p.endDate || p.date || null), workName: name,
          buyUrls: offersP.map((o) => o.url),
          preorderStart: p.isOrderMade ? (p.preorderStart || null) : null, preorderEnd: p.isOrderMade ? (p.preorderEnd || null) : null,
        }).catch(() => null);
        if (dup?.strong.length) { skipped++; continue; }
        const ids = await createEvents(wid, [{
          title: p.title, type: 'goods',
          date: p.date || null, dateLabel: p.dateLabel || null,
          endDate: p.dateLabel ? undefined : (p.endDate || p.date || undefined),
          category: p.category ?? undefined,
          price: p.price ?? prim?.price ?? undefined,
          offers: offersP, link: prim?.url, affiliateUrl: prim?.affiliateUrl, hasAffiliate: prim?.hasAffiliate, retailer: prim?.retailer,
          isOrderMade: !!p.isOrderMade,
          preorderStart: p.isOrderMade ? (p.preorderStart || undefined) : undefined,
          preorderEnd: p.isOrderMade ? (p.preorderEnd || undefined) : undefined,
          preorderStartTime: p.isOrderMade ? (p.preorderStartTime || undefined) : undefined,
          preorderEndTime: p.isOrderMade ? (p.preorderEndTime || undefined) : undefined,
          memo: p.memo || undefined, imageUrl: p.imageUrl || undefined,
        }], user.id);
        if (addToCalendar && ids[0]) await toggleLike(ids[0], user.id, true).catch(() => {});
        posted++;
      } catch { failed.push(p); }
    }
    // 投稿した作品をフォロー（上の判定で、上限に空きのある分だけ）
    try {
      for (const wid of new Set(works.values())) {
        if (follows.some((w) => w.id === wid)) continue;
        await upsertParticipation(wid, user.id);
      }
    } catch { /* フォローできなくても投稿は成立している */ }
    setBulkSaving(false);
    setParsedList(failed); setMergePick(new Set());
    const already = skipped ? `。${skipped}件は同じ予定がもうあるので入れていません` : '';
    toast(blocked ? `${posted}件投稿しました。${blocked}件はフォローしていない作品のため投稿していません${already}`
      : failed.length ? `${posted}件投稿しました（${failed.length}件は投稿できませんでした）${already}` : `${posted}件投稿しました${already}`);
  };

  const linkInfo = link.trim() ? affiliatize(link.trim()) : null;
  const canSave = personal
    ? !!title.trim() && !!workId && !saving && loaded
    : !!title.trim() && (!!workId || !!workQuery.trim()) && !saving;

  // ── 自分用の予定 ──────────────────────────────────────────
  useEffect(() => {
    if (!personal || !user) return;
    listAllParticipatedWorks(user.id).then((ws) => {
      setMyWorks(ws);
      if (!editingPersonal && !workId && ws.length === 1) { setWorkId(ws[0].id); setWorkName(ws[0].name); }
    }).catch(() => {});
  }, [personal, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 直すときは今の中身をフォームに入れる。端末の控えを先に入れ、取り直した物は、まだ触っていない時だけ入れ替える
  const fillPersonal = (e: CalendarEvent) => {
    setLoaded(true);
    setType(e.type ?? 'event'); setWorkId(e.workId ?? null); setWorkName(e.workName ?? '');
    setTitle(e.title); setCats(new Set(parseCategories(e.category)));
    setDateTBD(!!e.dateLabel); setDateLabel(e.dateLabel ?? '');
    setDate(e.date ?? '');
    setEndDate(e.endDate || e.date || '');
    setAllDay(!e.time); setTime(e.time ?? ''); setEndTime(e.time ? e.endTime ?? '' : '');
    setPrice(e.price != null ? String(e.price) : '');
    setPrefecture(e.prefecture ?? ''); setLocationDetail(e.locationDetail ?? '');
    setIsOrder(!!e.isOrderMade); setPreEndTouched(true);
    setPreStart(e.preorderStart ?? ''); setPreEnd(e.preorderEnd ?? '');
    setPreAllDay(!(e.preorderStartTime || e.preorderEndTime)); setPreStartTime(e.preorderStartTime ?? ''); setPreEndTime(e.preorderEndTime ?? '');
    setLink(e.link ?? ''); setImageUrl(e.imageUrl ?? '');
    setShowExtra(!!e.memo); setMemo(e.memo ?? '');
  };
  useEffect(() => {
    if (!editingPersonal || !user) return;
    let on = true;
    setLoadFailed(false);
    const kept = loaded ? null : peekSaved(user.id)?.find((x) => x.id === personalId);
    if (kept) fillPersonal(kept);
    getPersonalEvent(personalId!).then((e) => {
      if (!on) return;
      if (!e) { toast('予定が見つかりませんでした', 'error'); goBack(); return; }
      if (!touched.current) fillPersonal(e);
    }).catch(() => { if (on) setLoadFailed(true); });
    return () => { on = false; };
  }, [personalId, user?.id, tries]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 自分でカテゴリを足す（決まった一覧に無いもの） */
  const addCustomCat = () => {
    const c = newCat.trim().slice(0, 20);
    if (!c) return;
    haptic.select();
    setCats((prev) => new Set(prev).add(c));
    setNewCat('');
  };

  const savePersonal = async () => {
    if (!user || !canSave || !workId) return;
    haptic.select();
    setSaving(true); setError('');
    const input = {
      workId, title, type,
      date: date || null,
      dateLabel: dateTBD ? (dateLabel || null) : null,
      endDate: dateTBD ? null : (endDate || date || null),
      time: allDay || dateTBD ? null : (time || null),
      endTime: allDay || dateTBD ? null : (endTime || null),
      category: cats.size ? serializeCategories([...cats]) ?? null : null,
      price: type === 'goods' && price ? Number(price) : null,
      prefecture: type === 'event' ? prefecture : null,
      locationDetail: type === 'event' ? locationDetail : null,
      isOrderMade: isOrder,
      preorderStart: isOrder ? (preStart || null) : null,
      preorderEnd: isOrder ? (preEnd || null) : null,
      preorderStartTime: isOrder && !preAllDay ? (preStartTime || null) : null,
      preorderEndTime: isOrder && !preAllDay ? (preEndTime || null) : null,
      memo, imageUrl: imageUrl || null, link,
    };
    try {
      if (editingPersonal) {
        await updatePersonalEvent(personalId!, input);
        toast('保存しました');
      } else {
        const ev = await createPersonalEvent(input);
        // カレンダーに戻ったとき、取り直しを待たずに出す
        updateSaved(user.id, (list) => [...list, ev]);
        toast('カレンダーに追加しました');
      }
      goBack();
    } catch {
      setError('保存できませんでした。時間をおいてお試しください。');
      setSaving(false);
    }
  };

  const removePersonal = async () => {
    if (!editingPersonal || !user) return;
    if (!(await confirm({ title: 'この予定を消しますか？', confirmLabel: '消す', destructive: true }))) return;
    haptic.select();
    try {
      await deletePersonalEvent(personalId!);
      updateSaved(user.id, (list) => list.filter((e) => e.id !== personalId));
      toast('消しました');
      goBack();
    } catch { toast('消せませんでした', 'error'); }
  };

  // 開始日を動かしたとき、終了日が**開始日と同じ＝単日**のままなら一緒に動かす。
  // 単日の予定で終了日まで直すのが面倒だという話（案A）。すでに期間を指定している人は
  // 終了日が開始日と違うので、ここでは触らない。
  const changeStartDate = (next: string) => {
    if (endDate === date || !endDate) setEndDate(next);
    setDate(next);
  };

  // 受付開始も同じ扱い。受付終了は既定で発売日に追従しているので普通はここに入らないが、
  // 「開始も終了も同じ日」に直した人はそのまま単日として動かせる。
  const changePreStart = (next: string) => {
    if (preEnd === preStart || !preEnd) { setPreEnd(next); setPreEndTouched(true); }
    setPreStart(next);
  };

  // 投稿できるのはフォローしている作品か、今フォローできる作品だけ（柴野の判断・2026-09-27）。
  // フォローしていない作品に投稿できると、投稿した予定が「探す」に出ず、フォローの意味も薄れるため。
  // フォローできる（上限に空きがある）なら、投稿と一緒にフォローする（下の onSubmit・bulkPost）
  const FOLLOW_TO_POST = `フォロー中の作品にだけ投稿できます。ほかの作品のフォローを外すか、プレミアムにしてください（無料は${freeFollowLimit()}作品まで）`;
  const canPostTo = (follows: Work[], id: string | null, name: string) =>
    follows.some((w) => (id ? w.id === id : sameWorkName(w.name, name))) || canFollowMore(follows.length, isPremiumCached());

  const onSubmit = async () => {
    if (personal) { void savePersonal(); return; }
    if (!user || !canSave) return;
    // オンボーディングの体験。ここまでの手順を見せるのが目的なので**保存しない**。
    // 例のポストを本当に登録すると、他の人の「探す」に実在しない予定が流れる。
    if (demo) {
      haptic.select();
      try { localStorage.setItem(ONBOARDING_DEMO_KEY, '1'); } catch { /* ignore */ }
      clearDraft();
      navigate('/', { replace: true });
      return;
    }
    setSaving(true); setError('');
    try {
      // Xのポストから読んだ日付・タイトルを書き換えていたら、書き換えた値がポストと合うかをAIに照らし合わせる（2026-09-29）。
      // 運営の確認には回さない。ポストに別の値がはっきり書いてあるときだけ止める（書いていないだけなら通す）
      const read = appliedRef.current;
      const srcUrl = aiLogRef.current?.sourceUrl;
      if (read && srcUrl && /(^|\/\/)(www\.)?(x|twitter)\.com\//.test(srcUrl)) {
        const changed = {
          title: !!read.title && title.trim() !== read.title.trim(),
          date: (read.date ?? '') !== (date || '') || (!dateTBD && (read.endDate || read.date || '') !== (endDate || date || '')),
          preorderStart: isOrder && (read.preorderStart ?? '') !== (preStart || ''),
          preorderEnd: isOrder && (read.preorderEnd ?? '') !== (preEnd || ''),
        };
        if (changed.title || changed.date || changed.preorderStart || changed.preorderEnd) {
          const v = await verifyAgainstPost(srcUrl, {
            title: changed.title ? title.trim() : undefined,
            date: changed.date ? (date || null) : undefined,
            endDate: changed.date && !dateTBD ? (endDate || null) : undefined,
            preorderStart: changed.preorderStart ? (preStart || null) : undefined,
            preorderEnd: changed.preorderEnd ? (preEnd || null) : undefined,
          });
          if (v.verdict === 'contradicted') {
            setError(`Xのポストの内容と合わないため投稿できません${v.reason ? `（${v.reason}）` : ''}。ポストを確かめて直してください。`);
            setSaving(false);
            return;
          }
        }
      }
      const myFollows = await listAllParticipatedWorks(user.id).catch(() => null);
      if (myFollows && !canPostTo(myFollows, workId, workName || workQuery.trim())) {
        setError(FOLLOW_TO_POST);
        setSaving(false);
        return;
      }
      let wid = workId;
      if (!wid) { const w = await getOrCreateWork(workQuery.trim()); wid = w.id; }

      // グッズは投稿時に自動で販路を検索・添付（「販売先を探す」を押さなくても収益リンクが付く）。
      // 既にアフィ販路がある（手動で探した/AIが拾った）なら二重検索しない。高信頼(公式店/高一致度)のみ自動添付。
      let autoOffers = offers;
      let autoImage: string | undefined;
      if (type === 'goods' && title.trim() && !searchedTitles.current.has(title.trim()) && !autoOffers.some((o) => isAffiliateUrl(offerUrl(o)))) {
        const kw = searchKeyword(workName || workQuery, title);
        try {
          const picks = highConfidenceCandidates(title.trim(), await searchProductCandidates(kw), workName || workQuery);
          const now = new Date().toISOString();
          for (const c of picks) autoOffers = addOffer(autoOffers, offerFromCandidate(c, now));
          if (!imageUrl && picks[0]?.image) autoImage = picks[0].image;
        } catch { /* 検索失敗時はそのまま通常保存 */ }
      }

      // 販路: 追加済み offers ＋ 入力欄に残ったURL。代表販路を旧フィールドにも要約保存（後方互換）
      const allOffers = link.trim() ? addOffer(autoOffers, await buildPinnedOffer(link.trim(), price ? Number(price) : undefined)) : autoOffers;
      const prim = primaryOffer(allOffers);
      // 同じ名前で場所が違う予定があれば、タイトルに都道府県を付けて区別する（既存側にも付ける）
      const finalTitle = type === 'event'
        ? await distinguishSameNameByPlace(wid, title, prefecture, cats.size ? serializeCategories([...cats]) ?? null : null, user.id).catch(() => title.trim())
        : title.trim();
      const eventPayload = {
        title: finalTitle,
        type,
        // 曖昧日付は代表日(並び替え用)＋dateLabel(表示用)を保存。具体日のときは dateLabel=null
        date: date || null,
        endDate: dateTBD ? undefined : (endDate || date || undefined),
        dateLabel: dateTBD ? (dateLabel || null) : null,
        time: allDay || dateTBD ? undefined : (time || undefined),
        endTime: allDay || dateTBD ? undefined : (endTime || undefined),
        category: cats.size ? serializeCategories([...cats]) : undefined,
        price: type === 'goods' ? (price ? Number(price) : (prim?.price ?? undefined)) : undefined,
        offers: allOffers,
        link: prim?.url,
        affiliateUrl: prim?.affiliateUrl,
        hasAffiliate: prim?.hasAffiliate,
        retailer: prim?.retailer,
        isOrderMade: isOrder,
        preorderStart: isOrder ? (preStart || undefined) : undefined,
        preorderEnd: isOrder ? (preEnd || undefined) : undefined,
        preorderStartTime: isOrder && !preAllDay ? (preStartTime || undefined) : undefined,
        preorderEndTime: isOrder && !preAllDay ? (preEndTime || undefined) : undefined,
        stockNote: stockNote.trim() || undefined,
        memo: memo.trim() || undefined,
        imageUrl: imageUrl || autoImage || undefined,
        prefecture: type === 'event' ? (prefecture.trim() || undefined) : undefined,
        locationDetail: type === 'event' ? (locationDetail.trim() || undefined) : undefined,
        // 読み取ったポスト。確認中の予定を、ボットがこのポストと照らし合わせる（api/_submissions.ts の checkPending）
        sourceUrl: appliedRef.current?.sourceUrl ?? undefined,
      };
      // 投稿の直前にもう一度確かめる。入力中の検知は0.5秒待ってから動くので、その前に押すと素通りしていた。
      // 同じ予定と言い切れるものがあれば投稿しない（「違う予定として投稿」で閉じていても）
      const finalDup = await findDuplicateEvents(wid, finalTitle, null, cats.size ? serializeCategories([...cats]) ?? null : null, dupOpts(allOffers)).catch(() => null);
      if (finalDup?.strong.length) {
        setDupMatches(finalDup.strong.map((m) => ({ id: m.id, title: m.title })));
        setDupStrong(true); setDupDismissed(false);
        setError('同じ予定がもう投稿されています。足りない情報は、その予定に追加してください。');
        setSaving(false);
        return;
      }
      // 運営以外の投稿は「確認中」で作る。本人のカレンダーにはすぐ入り、ボットが確かめてからみんなに公開する（2026-12-16）
      const createdIds = await createEvents(wid, [eventPayload], user.id, { pending: !isStaff });
      // AI が読み取った複数の回も一緒に入れる。入らなくても投稿は成立している
      let schedules: EventSchedule[] = [];
      if (createdIds[0] && parsedSchedules.length) {
        schedules = await addEventSchedules(createdIds[0], parsedSchedules.map((s) => ({ ...s, end: s.end ?? undefined, time: s.time ?? undefined, endTime: s.endTime ?? undefined }))).catch(() => []);
      }
      // カレンダーに登録＝保存（いいね）。外してあれば登録しない。
      // 下のフォローと互いに待たないので、並べて走らせる（前は1つずつ待っていた）
      // 入れられなくても投稿は成立している。♡ で通知も ON になる人は、sendLike が通知も入れる
      const created: CalendarEvent = { ...eventPayload, id: createdIds[0] ?? '', workId: wid, workName: workName || workQuery.trim(), schedules, likes: 0, likedByMe: false, createdAt: new Date().toISOString() };
      const liked = addToCalendar && createdIds[0]
        ? sendLike(created, true, false, (want) => toggleLike(created.id, user.id, want))
        : Promise.resolve(false);

      // AI入力を使った投稿なら教師データを記録（fire-and-forget）
      if (aiLogRef.current) {
        logAiExtraction({
          userId: user.id,
          sourceUrl: aiLogRef.current.sourceUrl,
          sourceText: aiLogRef.current.sourceText,
          sourceKind: aiLogRef.current.sourceKind,
          aiOutput: aiLogRef.current.output,
          finalSaved: { ...eventPayload, work: workName || workQuery.trim() },
        });
        aiLogRef.current = null;
      }

      // 投稿で自動フォロー。ただし無料プランの上限は超えない。
      // ここだけ上限を見ていないと、投稿を繰り返すだけで無制限にフォローできてしまう。
      // **投稿そのものは必ず通す**（フォローできないことを理由に投稿を止めない）。
      let followSkipped = false;
      const followed = (async () => {
        try {
          const follows = await listAllParticipatedWorks(user.id);
          const already = follows.some((w) => w.id === wid);
          if (already || canFollowMore(follows.length, isPremiumCached())) {
            await upsertParticipation(wid, user.id);
          } else {
            followSkipped = true;
          }
        } catch { /* フォローに失敗しても投稿は成立している */ }
      })();
      const [inCalendar] = await Promise.all([liked, followed]);
      // 確かめるカードから投稿したときは、案内と同じ締めくくりを見せてから次へ進む（本当に保存できた後）
      if (review) {
        // 「通知ON」は、本当に通知が入った時だけ
        const notify = inCalendar && isNotifyActive(created.id, isPremiumCached()) && upcomingNotices(created).length > 0
          && (await notificationPermission()) === 'granted';
        setPosted({ calendar: inCalendar, notify });
        await new Promise((r) => setTimeout(r, 2000));
        if (!alive.current) { clearDraft(); forgetShare(); return; }
        setPosted(null);
      } else haptic.select();
      // 解析で複数見つかった残りがあれば、戻らずに残りの一覧を出して続けて投稿できるようにする
      if (pendingParsed.length || listMeta?.nextPage) {
        const rest = pendingParsed;
        const meta = listMeta;
        const stacked = !!fromList;
        resetForm();
        // 複数の予定が書いてあるポスト: 次の予定のカードへ続ける（一覧に戻して選び直させない）
        const next = review && !meta ? rest.findIndex(readable) : -1;
        if (next >= 0) {
          setPendingParsed(rest.filter((_, j) => j !== next));
          setFromList({ p: rest[next], index: next });
          applyParsed(rest[next]);
          setReview(true);
          window.scrollTo(0, 0);
          setFollowUp(true);
          setSaving(false);
          return;
        }
        setParsedList(rest);
        setListMeta(meta); // 「次のページを読む」を残す
        // 候補を選んだときに積んだ履歴を戻す（fromList は消したので一覧はそのまま）
        if (stacked) navigate(-1);
        window.scrollTo(0, 0);
        toast(rest.length ? `投稿しました。残り${rest.length}件` : '投稿しました');
        setSaving(false);
        return;
      }
      draftDone.current = true;
      clearDraft();
      forgetShare();
      // 黙って増えないと「なぜフォローされていないのか」が分からないので、そのときだけ伝える
      if (followSkipped) toast(`投稿しました。作品はフォローしていません（無料プランは${freeFollowLimit()}作品まで）`);
      else if (!review) toast('投稿しました');
      setSaving(false);
      // 組み上がった予定が、そのまま本物の詳細ページになる（戻ると、投稿の前にいた画面）
      if (review && createdIds[0] && !fromList) { navigate(`/item/${createdIds[0]}`, { replace: true }); return; }
      // 一覧から選んだ候補を投稿したときは、積んだ履歴の分も戻る
      const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
      if (fromList && idx >= 2) navigate(-2);
      // 共有で開いたときは投稿画面が履歴の先頭で、1つ戻った先も投稿画面。そのままだと、投稿し終えた予定が一覧に戻って出ていた
      else if (fromList && idx === 1) { leaveHome.current = true; navigate(-1); }
      else goBack();
    } catch (e) {
      const timedOut = e instanceof DOMException && e.name === 'AbortError';
      setError(timedOut
        ? '通信が途切れました。投稿できているか、ホームで確かめてください。'
        : '投稿に失敗しました。時間をおいて再度お試しください。');
      setSaving(false);
    }
  };

  // 重複検知バナー（フォームと、確かめるカードの両方に出す）
  const dupBanner = !personal && dupMatches.length > 0 && !dupDismissed && (
            <div className="mt-3 rounded-[12px] p-3" style={{ border: '1px solid var(--color-warning)', backgroundColor: 'var(--bg-secondary)' }}>
              <div className="text-[13px] font-bold mb-1.5">{dupStrong ? '同じ予定がもう投稿されています' : '似た投稿があります'}</div>
              {dupMatches.map((m) => (
                <div key={m.id} className="text-[13px] py-0.5">「{m.title}」</div>
              ))}
              <div className="flex gap-2 mt-2">
                <button onClick={() => navigate(`/item/${dupMatches[0].id}`)} className="pressable flex-1 py-2 rounded-[8px] text-[13px] font-bold" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>投稿を確認</button>
                {/* 同じ予定と言い切れるときは閉じさせない（閉じて投稿すると同じ予定が2つになる） */}
                {!dupStrong && (
                  <button onClick={() => setDupDismissed(true)} className="pressable flex-1 py-2 rounded-[8px] text-[13px]" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>違う予定として投稿</button>
                )}
              </div>
            </div>
          );

  // 確かめるカードに出す、フォームの今の値
  const reviewEvent = {
    title: title || undefined, work: workName || workQuery || undefined, category: [...cats].find((c) => c !== 'グッズ' && c !== 'イベント') ?? [...cats][0],
    date: date || undefined, dateLabel: dateTBD ? (dateLabel || undefined) : undefined, endDate: dateTBD ? undefined : (endDate || undefined),
    time: allDay || dateTBD ? undefined : (time || undefined),
    price: price ? Number(price) : undefined,
    prefecture: type === 'event' ? (prefecture || undefined) : undefined, locationDetail: type === 'event' ? (locationDetail || undefined) : undefined,
    isOrderMade: isOrder, preorderStart: isOrder ? (preStart || undefined) : undefined, preorderEnd: isOrder ? (preEnd || undefined) : undefined,
    memo: memo || undefined,
  };

  return (
    <div ref={rootRef} className="min-h-screen" style={{ backgroundColor: 'var(--bg-primary)' }}>
      <div className="mx-auto w-full max-w-app">
        {/* ヘッダー */}
        <div className="sticky top-0 z-20 flex items-center justify-between px-3 py-2.5 material-bar scroll-edge" style={{ paddingTop: 'calc(var(--sat) + 10px)' }}>
          {/* 閉じるのは指を離したとき（onClick）。触れた瞬間に閉じると、指を離した分のタップが戻った先の画面に届き、
              ホームの一番上（課金の案内）が開いていた（2026-09-30）。入力中の1回目のタップがキーボードに取られないよう、
              触れた瞬間はフォーカスを外さない（preventDefault）だけにする */}
          <div className="flex items-center gap-1 min-w-0">
            <button onPointerDown={(e) => e.preventDefault()} onClick={onClose} aria-label="閉じる" className="pressable tap-44 p-1"><X size={22} /></button>
            <span className="font-bold truncate">{personal ? (editingPersonal ? '自分の予定を直す' : '自分の予定を追加') : demo ? '投稿（例）' : '投稿'}</span>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {/* カレンダーに登録するか。前は自分の投稿が必ず入っていた（外せなかった）。自分用の予定は必ず入る */}
            {!personal && <button onClick={() => {
                haptic.select();
                const next = !addToCalendar;
                setAddToCalendar(next);
                try { localStorage.setItem('fan_post_add_calendar', next ? '1' : '0'); } catch { /* 覚えられなくても動く */ }
              }}
              aria-pressed={addToCalendar} aria-label="カレンダーに登録"
              className="pressable flex items-center gap-1 px-2.5 h-8 rounded-full text-[13px] font-bold"
              style={addToCalendar
                ? { backgroundColor: 'var(--label-primary)', border: '1px solid transparent', color: 'var(--bg-primary)' }
                : { backgroundColor: 'var(--fill-tertiary)', border: '1px solid transparent', color: 'var(--label-tertiary)' }}>
              <CalendarPlus size={15} />カレンダー
            </button>}
            {/* 確かめるカードの間は、下の大きい「投稿する」だけにする（同じボタンが2つ並んでいた） */}
            {(personal || (formOpen && !review && !build)) && <button onClick={onSubmit} disabled={!canSave}
              className="pressable px-3 py-1.5 rounded-full text-[13px] font-bold"
              style={canSave ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
              {personal ? (saving ? '保存中…' : '保存') : saving ? '投稿中…' : '投稿'}
            </button>}
          </div>
        </div>

        <div className="px-4 pb-24" onInputCapture={() => { if (loaded) touched.current = true; }} onClickCapture={() => { if (loaded) touched.current = true; }}>
          {!loaded && (loadFailed || lost ? <LoadFailed onRetry={retry} /> : <div className="py-16 flex justify-center"><LineLoader /></div>)}
          {/* オンボーディングの体験中であることを常に見せる（本当に投稿されると思わせない） */}
          {demo && (
            <div className="mt-3 rounded-[12px] px-3 py-2.5" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
              <p className="text-[13px] leading-relaxed">
                今は投稿を押しても登録はされません。
              </p>
            </div>
          )}
          {personal && loaded && (
            <p className="text-[13px] text-label-tertiary mt-3 flex items-center gap-1">
              <Lock size={12} /> 自分だけに表示されます
            </p>
          )}
          {/* AI が読んでいる間は、予定の詳細ページが組み上がっていく。読み終えたら、そのまま確かめて投稿するだけ。
              同じ部品を置いたままにする（読み終えた瞬間に作り直すと、出ていた所がもう一度動く）。
              画像が複数あるポストは、読んでいる間の画像も配列で届く（1枚目を出す。そのまま img に渡すと壊れた画像になる） */}
          {!personal && (build || review) && (
            <div className="mt-3">
              {followUp && review && fromList && <p className="text-[13px] font-bold text-label-secondary mb-2">同じポストの、次の予定です</p>}
              <PostBuildDetail key={fromList && !build ? `${fromList.p.title}` : 'first'} image={parseImageUrls((build ? build.image : imageUrl) ?? undefined)[0] ?? null} event={build ? (build.events[0] ?? {}) : reviewEvent}
                phase={build ? build.stage : 'done'} goods={build ? undefined : type === 'goods'} posted={posted} />
              {build && build.events.length > 1 && <p className="text-[13px] text-label-secondary mt-2 text-center">ほかに{build.events.length - 1}件</p>}
            </div>
          )}
          {!personal && review && !build && !posted && (
            // 小さい画面でも「投稿する」が必ず見えるように、下に貼り付ける
            <div className="sticky bottom-0 z-10 -mx-4 px-4 pb-3" style={{ backgroundColor: 'var(--bg-primary)', paddingBottom: 'max(12px, var(--sab))' }}>
              {dupBanner}
              {error && <div className="text-[13px] mt-3" style={{ color: 'var(--color-destructive)' }}>{error}</div>}
              <button onClick={onSubmit} disabled={!canSave}
                className="pressable w-full mt-4 py-3.5 rounded-full text-[17px] font-bold flex items-center justify-center gap-2"
                style={canSave ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
                <Check size={18} /> {saving ? '投稿中…' : '投稿する'}
              </button>
              <button onClick={() => { haptic.select(); setReview(false); window.scrollTo(0, 0); }}
                className="pressable w-full mt-2 py-2.5 rounded-full text-[15px] font-bold" style={{ color: 'var(--accent-text)' }}>
                内容を直す
              </button>
              {fromList && pendingParsed.length > 0 && (
                <button onClick={() => { haptic.select(); navigate(-1); }} disabled={saving}
                  className="pressable w-full py-2.5 rounded-full text-[15px] font-bold text-label-secondary">
                  このポストのほかの予定 {pendingParsed.length}件
                </button>
              )}
              <p className="text-[11px] text-label-tertiary mt-2 text-center leading-relaxed">
                {!demo && <>投稿すると<SiteLink path="/terms.html" style={{ color: 'var(--accent-text)' }}>利用規約</SiteLink>に同意したものとみなされます。</>}
              </p>
            </div>
          )}
          {/* AI入力（ヒーロー）。自分用の予定には出さない */}
          {!personal && !review && !build && <div className="mt-4">
            {!parsedList && fromList && (
              // 一覧から選んだ候補が気に入らなかったとき用（閉じる・スマホの戻るでも同じ）
              <button onClick={() => { haptic.select(); navigate(-1); }}
                className="pressable w-full mb-2 py-2 rounded-[12px] text-[13px] font-bold flex items-center justify-center gap-1"
                style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--accent-text)' }}>
                <ChevronLeft size={16} /> 一覧に戻る
              </button>
            )}
            {!parsedList ? (
              <>
                {/* 一番速い経路（Xアプリから共有）を先に、大きく出す。リンクを貼る欄を上に置くと
                    「毎回コピーしてくるもの」と読まれて、共有ひとつで済むことが伝わらない（2026-09-30 柴野: こちらをおすすめに） */}
                {/* 共有先に FanHive が出るのはアプリだけ。ブラウザの人には、リンクを貼る欄だけを見せる */}
                {canShareToApp() ? (<>
                <div className="rounded-[12px] px-3 py-3" style={{ backgroundColor: 'color-mix(in srgb, var(--accent-color) 12%, transparent)' }}>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold px-1.5 py-[1px] rounded-full" style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>おすすめ</span>
                    <span className="text-[15px] font-bold">Xのアプリから共有するだけ</span>
                  </div>
                  {/* 手順は縦に番号で（横に並べると小さい画面で細切れに折り返す） */}
                  <ol className="mt-2 flex flex-col gap-1.5 text-[13px]">
                    {[
                      <><Share2 size={14} style={{ color: 'var(--accent-text)' }} />ポストの共有ボタンを押す</>,
                      <><img src="/icon-512.png" alt="" className="w-4 h-4 rounded-[4px]" />共有先から FanHive を選ぶ</>,
                      <><Sparkles size={14} style={{ color: 'var(--accent-text)' }} />予定になります</>,
                    ].map((step, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                          style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>{i + 1}</span>
                        <span className="flex items-center gap-1.5">{step}</span>
                      </li>
                    ))}
                  </ol>
                  {isStaff && <p className="text-[13px] text-label-secondary mt-2">公式通販の商品一覧のリンクを貼ると、シリーズごとの予定にまとめます。</p>}
                </div>
                <p className="text-[13px] text-label-secondary mt-3">またはリンクを貼る</p>
                </>) : (<>
                <p className="text-[17px] font-extrabold">Xのリンクを貼るだけ</p>
                {isStaff && <p className="text-[13px] text-label-secondary mt-1">公式通販の商品一覧のリンクを貼ると、シリーズごとの予定にまとめます。</p>}
                </>)}
                <div className="flex gap-2 mt-1.5">
                  <div className="flex-1 relative">
                    <Link2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-label-tertiary pointer-events-none" />
                    <input value={aiText} onChange={(e) => setAiText(e.target.value)} placeholder={isStaff ? 'Xのポスト・公式通販の一覧のリンク' : 'Xのポストのリンク'}
                      onKeyDown={(e) => e.key === 'Enter' && onAnalyzeText()}
                      className="w-full rounded-[12px] pl-8 pr-3 py-2.5 text-[13px] outline-none" style={inputStyle} />
                  </div>
                  <button onClick={onAnalyzeText} disabled={aiLoading || !aiText.trim()}
                    className="pressable px-3 rounded-[12px] text-[13px] font-bold flex items-center"
                    style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                    読み取る
                  </button>
                </div>
                {aiLoading && <div className="mt-3 py-1"><LineLoader label="読み取っています…" /></div>}
                {aiError && <p className="text-[13px] mt-2" style={{ color: 'var(--color-destructive)' }}>{aiError}</p>}
              </>
            ) : (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] text-label-secondary">
                    {parsedList.length ? `${parsedList.length}件見つかりました` : 'この一覧の商品はすべて登録済みです'}
                    {listMeta && listMeta.excluded > 0 && <><br />登録済みの{listMeta.excluded}商品は除いています</>}
                  </p>
                  {/* 公式通販のシリーズだけ、チェックした行を1件にまとめられる */}
                  {seriesList && (
                    <button onClick={mergeSelected} disabled={mergePick.size < 2}
                      className="pressable flex-shrink-0 px-3 py-1.5 rounded-full text-[13px] font-bold"
                      style={mergePick.size >= 2 ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
                      まとめる
                    </button>
                  )}
                </div>
                {parsedList.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                  {seriesList && (
                    <button onClick={() => { haptic.select(); setMergePick((prev) => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n; }); }}
                      aria-pressed={mergePick.has(i)} aria-label="まとめる対象に選ぶ"
                      className="pressable tap-44 flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center"
                      style={mergePick.has(i) ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { border: '1.5px solid var(--label-tertiary)' }}>
                      {mergePick.has(i) && <Check size={14} strokeWidth={3} />}
                    </button>
                  )}
                  <button onClick={() => pickFromList(i)} className="pressable flex-1 min-w-0 text-left px-3 py-2 rounded-[12px] text-[13px]" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                    <div className="font-normal truncate">{p.title ?? '（タイトルなし）'}</div>
                    {(p.date || p.prefecture || p.offers?.length) && <div className="text-[11px] text-label-tertiary">{[p.date?.slice(5).replace('-', '/'), p.prefecture, p.offers && p.offers.length > 1 ? `${p.offers.length}商品` : ''].filter(Boolean).join(' ')}</div>}
                  </button>
                  <button onClick={() => dismissFromList(i)} aria-label="この候補を使わない"
                    className="pressable tap-44 flex-shrink-0 text-label-tertiary"><Trash2 size={16} /></button>
                  </div>
                ))}
                {listMeta?.nextPage && (
                  <button onClick={loadMore} disabled={loadingMore}
                    className="pressable mt-1 py-2 rounded-[12px] text-[13px] font-bold flex items-center justify-center gap-1.5"
                    style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--accent-text)' }}>
                    {loadingMore ? <><Loader2 size={15} className="animate-spin" /> 読んでいます…</> : '次のページを読む'}
                  </button>
                )}
                {seriesList && parsedList.length > 1 && (
                  <button onClick={bulkPost} disabled={bulkSaving}
                    className="pressable mt-1 py-2.5 rounded-[12px] text-[13px] font-bold flex items-center justify-center gap-1.5"
                    style={{ backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' }}>
                    {bulkSaving ? <><Loader2 size={15} className="animate-spin" /> 投稿しています…</> : `${parsedList.length}件をまとめて投稿`}
                  </button>
                )}
                <button onClick={() => { setParsedList(null); setMergePick(new Set()); setListMeta(null); }} className="text-[13px] text-label-tertiary mt-1 pressable">キャンセル</button>
              </div>
            )}
          </div>}

          {/* フォームは解析してから開く（Xのポストから追加）。自分用の予定・共有から来たときは最初から */}
          {(personal ? loaded : formOpen) && !review && !build && !(parsedList && share.url) && (<>

          {/* 画像プレビュー（AIが自動取得・全枚数） */}
          {imageUrl && (
            <div className="mt-3 flex gap-2 overflow-x-auto no-scrollbar">
              {parseImageUrls(imageUrl).map((src, i) => (
                <div key={i} className="relative w-24 h-24 flex-shrink-0 rounded-[12px] overflow-hidden">
                  <img src={src} alt="" className="w-full h-full object-cover" />
                  <button
                    onClick={() => setImageUrl(serializeImageUrls(parseImageUrls(imageUrl).filter((_, j) => j !== i)) ?? '')}
                    aria-label="画像を削除" className="absolute top-1 right-1 rounded-full p-0.5" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
                    <X size={14} color="#fff" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 重複検知バナー（ライブ） */}
          {dupBanner}

          {!personal && otherPlaces.length > 0 && prefecture.trim() && !title.includes(prefecture.trim().replace(/[都府県]$/, '')) && (
            <div className="mt-3 rounded-[12px] p-3 text-[13px] text-label-secondary" style={{ backgroundColor: 'var(--bg-secondary)' }}>
              同じ名前の予定が{otherPlaces.join('・')}にもあります。タイトルの後ろに「{prefecture.trim().replace(/[都府県]$/, '')}」を付けて投稿します
            </div>
          )}

          {/* 種別 */}
          <div className="flex gap-2 mt-4">
            <Chip active={type === 'goods'} onClick={() => { haptic.select(); setType('goods'); setCats(new Set()); }}>グッズ</Chip>
            <Chip active={type === 'event'} onClick={() => { haptic.select(); setType('event'); setCats(new Set()); }}>イベント</Chip>
          </div>

          {/* 作品。自分用の予定はフォロー中の作品から選ぶだけ */}
          {personal ? (
            <>
              <div className={labelCls}>作品 <span style={{ color: 'var(--color-destructive)' }}>*</span></div>
              {myWorks?.length === 0 ? (
                <p className="text-[13px] text-label-secondary">フォロー中の作品がありません。先に作品をフォローしてください。</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {(myWorks ?? (workId ? [{ id: workId, name: workName }] : [])).map((w) => <Chip key={w.id} active={workId === w.id} onClick={() => { haptic.select(); setWorkId(w.id); setWorkName(w.name); }}>{w.name}</Chip>)}
                </div>
              )}
            </>
          ) : (<>
          <div className="flex items-end justify-between">
            <div className={labelCls}>作品 <span style={{ color: 'var(--color-destructive)' }}>*</span></div>
            <button onClick={() => { haptic.select(); setWorkSheetOpen(true); }}
              className="pressable flex items-center gap-0.5 text-[13px] font-normal mb-1" style={{ color: 'var(--accent-text)' }}>
              <Search size={13} /> フォロー中から選ぶ
            </button>
          </div>
          {workId ? (
            <div className="flex items-center justify-between rounded-[12px] px-3 py-2.5" style={inputStyle}>
              <span className="text-[15px]">{workName}</span>
              <button onClick={() => { setWorkId(null); setWorkName(''); setWorkQuery(''); }} className="pressable text-[13px] text-label-secondary">変更</button>
            </div>
          ) : (
            <div className="relative">
              <input value={workQuery} onChange={(e) => setWorkQuery(e.target.value)} placeholder="作品名を入力" className={inputCls} style={inputStyle} />
              {/* 候補は重ねずに下へ押し出す。AIが入れた作品名が未確定のまま残ると、重ねた一覧がタイトル欄を隠していた */}
              {(workResults.length > 0 || masterNames.length > 0 || workQuery.trim()) && (
                <div className="mt-1 rounded-[12px] border border-subtle overflow-hidden" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                  {workResults.map((w) => (
                    <button key={w.id} onClick={() => { haptic.select(); if (workQuery.trim() && w.name !== workQuery.trim()) { logSearch('post_work', workQuery, workResults.length, user?.id, w.name); maybeAddWorkAlias(w, workQuery); } setWorkId(w.id); setWorkName(w.name); setWorkResults([]); }}
                      className="pressable w-full text-left px-3 py-2.5 text-[15px] border-b border-subtle">{w.name}</button>
                  ))}
                  {(workResults.some((w) => sameWorkName(w.name, workQuery)) ? [] : masterNames)
                    .filter((n) => !workResults.some((w) => sameWorkName(w.name, n)))
                    .map((n) => (
                    <button key={n} onClick={() => pickWorkName(n)}
                      className="pressable w-full text-left px-3 py-2.5 text-[15px] border-b border-subtle flex items-center justify-between gap-2">
                      <span className="truncate">{n}</span>
                      <span className="text-[11px] text-label-tertiary flex-shrink-0">正式名</span>
                    </button>
                  ))}
                  {workQuery.trim() && !workResults.some((w) => w.name === workQuery.trim()) && (
                    <button onClick={() => { haptic.select(); setWorkName(workQuery.trim()); setWorkId(null); setWorkResults([]); }}
                      className="pressable w-full text-left px-3 py-2.5 text-[15px] flex items-center gap-2" style={{ color: 'var(--accent-text)' }}>
                      <Plus size={16} /> 「{workQuery.trim()}」を新規作成
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          </>)}

          {/* タイトル */}
          <div className={labelCls}>タイトル <span style={{ color: 'var(--color-destructive)' }}>*</span></div>
          <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={personal ? undefined : onTitleBlur} className={inputCls} style={inputStyle} />

          {/* カテゴリ */}
          <div className={labelCls}>カテゴリ</div>
          <div className="flex flex-wrap gap-1.5">
            {catList.map((c) => <Chip key={c} active={cats.has(c)} onClick={() => toggleCat(c)}>{c}</Chip>)}
            {/* 自分で足したカテゴリ（自分用の予定だけ） */}
            {personal && [...cats].filter((c) => !catList.includes(c)).map((c) => <Chip key={c} active onClick={() => toggleCat(c)}>{c}</Chip>)}
          </div>
          {personal && (
            <div className="flex gap-2 mt-2">
              <input value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCustomCat()}
                placeholder="カテゴリを自分で追加" className={inputCls} style={inputStyle} />
              <button onClick={addCustomCat} disabled={!newCat.trim()}
                className="pressable px-3 rounded-[12px] text-[13px] font-bold flex-shrink-0" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>追加</button>
            </div>
          )}

          {/* 価格（グッズ） */}
          {type === 'goods' && (
            <>
              <div className={labelCls}>価格（任意）</div>
              <input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="例: 1320" className={inputCls} style={inputStyle} />
            </>
          )}

          {/* 日程 */}
          <div className={labelCls}>{type === 'goods' ? '発売日' : '開催日'}</div>
          <div className="flex gap-2 mb-2">
            {!dateTBD && <Chip active={allDay} onClick={() => { haptic.select(); setAllDay((v) => !v); }}>終日</Chip>}
            <Chip active={dateTBD} onClick={() => {
              haptic.select();
              if (dateTBD) { setDateTBD(false); setDateLabel(''); }
              else {
                // 日付未定ON: 既定で「中旬」。代表日も当月15日にしておく
                const ym = (date || today).slice(0, 7);
                setDateTBD(true); setDateLabel('中旬'); setDate(`${ym}-15`);
              }
            }}>日付未定</Chip>
          </div>
          {!dateTBD ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <input type="date" value={date} onChange={(e) => changeStartDate(e.target.value)} className={dateCls} style={inputStyle} />
                {!allDay && <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={timeCls} style={inputStyle} />}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-label-secondary">〜</span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={dateCls} style={inputStyle} />
                {!allDay && <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={timeCls} style={inputStyle} />}
              </div>
            </div>
          ) : (
            /* 曖昧日付UI（年 / 月 / 区分）。上旬・中旬・下旬・月のみ・春頃… */
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <select value={date ? date.slice(0, 4) : String(new Date().getFullYear())}
                  onChange={(e) => setDate(ambiguousDate(e.target.value, date.slice(5, 7) || '01', dateLabel))}
                  className={dateCls} style={inputStyle}>
                  {[0, 1, 2].map((o) => { const y = new Date().getFullYear() + o; return <option key={y} value={y}>{y}年</option>; })}
                </select>
                {!SEASON_LABELS.includes(dateLabel) && (
                  <select value={date ? date.slice(5, 7) : '01'}
                    onChange={(e) => setDate(ambiguousDate(date.slice(0, 4) || String(new Date().getFullYear()), e.target.value, dateLabel))}
                    className={dateCls} style={inputStyle}>
                    {Array.from({ length: 12 }, (_, i) => { const m = String(i + 1).padStart(2, '0'); return <option key={m} value={m}>{i + 1}月</option>; })}
                  </select>
                )}
              </div>
              <select value={dateLabel}
                onChange={(e) => {
                  const val = e.target.value;
                  const year = date ? date.slice(0, 4) : String(new Date().getFullYear());
                  const month = date ? date.slice(5, 7) : String(new Date().getMonth() + 1).padStart(2, '0');
                  setDateLabel(val); setDate(ambiguousDate(year, month, val));
                }}
                className={inputCls} style={inputStyle}>
                {DATE_LABEL_OPTIONS.map(([label, val]) => <option key={val} value={val}>{label}</option>)}
              </select>
            </div>
          )}

          {/* 受注・予約 */}
          <div className="flex items-center justify-between mt-4">
            <span className="text-[15px]">予約・受注</span>
            <button onClick={() => { haptic.select(); setIsOrder((v) => !v); }} aria-label="予約・受注"
              className="pressable w-12 h-7 rounded-full relative transition-colors"
              style={{ backgroundColor: isOrder ? 'var(--accent-color)' : 'var(--fill-tertiary)' }}>
              <span className="absolute top-0.5 w-6 h-6 rounded-full bg-white transition-all" style={{ left: isOrder ? 22 : 2 }} />
            </button>
          </div>
          {isOrder && (
            <div className="mt-2">
              <div className="flex gap-2 mb-2">
                <Chip active={preAllDay} onClick={() => { haptic.select(); setPreAllDay((v) => !v); }}>終日</Chip>
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <input type="date" value={preStart} onChange={(e) => changePreStart(e.target.value)} className={dateCls} style={inputStyle} />
                  {!preAllDay && <input type="time" value={preStartTime} onChange={(e) => setPreStartTime(e.target.value)} className={timeCls} style={inputStyle} />}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] text-label-secondary">〜</span>
                  <input type="date" value={preEnd} onChange={(e) => { setPreEnd(e.target.value); setPreEndTouched(true); }} className={dateCls} style={inputStyle} />
                  {!preAllDay && <input type="time" value={preEndTime} onChange={(e) => setPreEndTime(e.target.value)} className={timeCls} style={inputStyle} />}
                </div>
              </div>
            </div>
          )}

          {/* 会場・地域（イベント） */}
          {type === 'event' && (
            <>
              <div className={labelCls}>会場・地域（任意）</div>
              <div className="flex flex-col gap-2">
                <input value={prefecture} onChange={(e) => setPrefecture(e.target.value)} placeholder="都道府県" className={inputCls} style={inputStyle} />
                <input value={locationDetail} onChange={(e) => setLocationDetail(e.target.value)} placeholder="会場名" className={inputCls} style={inputStyle} />
              </div>
            </>
          )}


          {/* AI が見つけた複数の回。投稿すると予定の中の日程になる */}
          {parsedSchedules.length > 0 && !personal && (
            <>
              <div className={labelCls}>日程（{parsedSchedules.length}件）</div>
              <div className="flex flex-col gap-1">
                {parsedSchedules.map((s, i) => (
                  <div key={i} className="flex items-center gap-2 text-[13px]">
                    <span className="font-bold truncate">{s.label}</span>
                    <span className="text-label-secondary flex-shrink-0">{s.end && s.end !== s.start ? `${s.start.slice(5).replace('-', '/')}〜${s.end.slice(5).replace('-', '/')}` : s.start.slice(5).replace('-', '/')}</span>
                    <button type="button" onClick={() => { haptic.select(); setParsedSchedules((prev) => prev.filter((_, k) => k !== i)); }} aria-label={`${s.label}を外す`} className="pressable ml-auto text-label-tertiary"><X size={15} /></button>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* 自分用の予定はリンクを1つ持てるだけ（販売先を探す・購入リンクの一覧は出さない） */}
          {personal ? (
            <>
              <div className={labelCls}>リンク</div>
              <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" inputMode="url" className={inputCls} style={inputStyle} />
            </>
          ) : (<>
          {/* 購入リンク（複数可。発売に向けて随時追加できる） */}
          <div className={labelCls}>購入リンク</div>
          <div className="flex gap-2">
            <input value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addManualLink()}
              placeholder="購入・予約ページのURL" inputMode="url" className={inputCls} style={inputStyle} />
            <button onClick={addManualLink} disabled={!link.trim()}
              className="pressable px-3 rounded-[12px] text-[13px] font-bold flex-shrink-0" style={{ backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-primary)' }}>追加</button>
          </div>

          {/* 追加済みの販路 */}
          {offers.length > 0 && (
            <div className="mt-2 flex flex-col gap-1.5">
              {offers.map((o) => (
                <div key={o.url} className="flex items-center gap-2 rounded-[12px] px-3 py-2" style={{ backgroundColor: 'var(--fill-tertiary)' }}>
                  <div className="flex-1 min-w-0">
                    {/* 押すと開いて確かめられる（投稿画面を離れても下書きは残る） */}
                    <button onClick={() => { haptic.select(); void openExternal(o.url); }} className="pressable block w-full text-left">
                      <div className="text-[13px] truncate">{o.retailer || o.url}{o.shop ? `（${o.shop}）` : ''} <span style={{ color: 'var(--accent-text)' }}>↗</span></div>
                      <div className="text-[11px] text-label-tertiary">
                        {o.price ? `¥${o.price.toLocaleString()}` : ''}{import.meta.env.DEV && o.hasAffiliate ? ' ・アフィ対応' : ''}
                      </div>
                    </button>
                    {/* 種類の名前（キャラ名など）。自動で付いたものも直せる */}
                    <input value={o.label ?? ''} onChange={(e) => setOfferLabel(o.url, e.target.value)} placeholder="名前（キャラ名など・任意）"
                      className="w-full mt-1 rounded-[8px] px-2 py-1 text-[13px] outline-none" style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--input-text)' }} />
                  </div>
                  <button onClick={() => removeOffer(o.url)} aria-label="削除" className="pressable tap-44 text-label-secondary"><X size={16} /></button>
                </div>
              ))}
            </div>
          )}

          {/* 販売先を探す（候補→販路に追加・価格/画像も補完） */}
          <button onClick={onSearchProduct} disabled={searchingProduct || !title.trim()}
            className="pressable mt-2 flex items-center gap-1.5 text-[13px]" style={{ color: 'var(--accent-text)' }}>
            {searchingProduct ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />} 販売先を探す
          </button>
          {title.trim() && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              <span className="text-label-tertiary">検索結果を追加:</span>
              {retailerSearchUrls(searchKeyword(workName || workQuery, title)).map((r) => {
                const added = offers.some((o) => o.url === r.url);
                return (
                  <button key={r.retailer} onClick={() => addSearchLink(r.retailer)} disabled={added} className="pressable"
                    style={{ color: added ? 'var(--label-tertiary)' : 'var(--accent-text)' }}>{added ? `${r.retailer} ✓` : `＋${r.retailer}`}</button>
                );
              })}
            </div>
          )}
          {candidates && (
            candidates.length === 0 ? (
              <p className="text-[13px] text-label-tertiary mt-1">候補が見つかりませんでした</p>
            ) : (
              <div className="mt-2 flex flex-col gap-1.5 rounded-[12px] border border-subtle p-2" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <p className="text-[11px] text-label-tertiary">同じ商品を選んでください（複数選択可）</p>
                {candidates.map((c, i) => {
                  // 一致度は自動添付(highConfidenceCandidates)と揃えてタイトル基準で見る
                  const ok = titleMatchScore(title, c.title) >= 0.5;
                  // 種類違い（vol/弾/①②）と売切れは、自動添付では弾いている。手動では選べるが理由を出す
                  const variantNg = variantMismatch(title, c.title);
                  const soldOut = c.inStock === false;
                  return (
                    // 不一致でも選べる（ショップ側の商品名が崩れているだけのことが多い）。薄くして注意だけ出す
                    <button key={i} onClick={() => togglePick(i)} aria-pressed={picked.has(i)}
                      className={`pressable flex items-center gap-2 text-left p-1 rounded-[8px] ${ok || picked.has(i) ? '' : 'opacity-60'}`}
                      style={picked.has(i) ? { outline: '2px solid var(--accent-color)' } : undefined}>
                      <span className="w-5 h-5 flex-shrink-0 rounded-full flex items-center justify-center"
                        style={picked.has(i) ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { border: '1.5px solid var(--label-tertiary)' }}>
                        {picked.has(i) && <Check size={13} strokeWidth={3} />}
                      </span>
                      <div className="w-12 h-12 flex-shrink-0 rounded-[8px] overflow-hidden bg-fill-3">
                        {c.image && <img src={c.image} alt="" className="w-full h-full object-cover" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] line-clamp-2 leading-snug">{c.title}</div>
                        <div className="text-[13px] font-bold" style={{ color: 'var(--accent-text)' }}>
                          ¥{c.price?.toLocaleString()} <span className="font-normal text-label-tertiary">{c.retailer}{c.shop ? `（${c.shop}）` : ''}</span>
                          {c.official && <span className="font-normal" style={{ color: 'var(--color-success)' }}>・公式店</span>}
                          {!ok && <span className="font-normal text-label-tertiary">・タイトル不一致</span>}
                          {variantNg && <span className="font-normal" style={{ color: 'var(--color-warning)' }}>・種類違い</span>}
                          {soldOut && <span className="font-normal" style={{ color: 'var(--color-destructive)' }}>・売切れ</span>}
                          {!soldOut && c.stockLabel && <span className="font-normal text-label-tertiary">・{c.stockLabel}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })}
                <button onClick={addPicked} disabled={!picked.size}
                  className="pressable mt-1 py-2 rounded-[8px] text-[13px] font-bold"
                  style={picked.size ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
                  {picked.size ? `選んだ${picked.size}件を追加` : '追加する商品を選んでください'}
                </button>
              </div>
            )
          )}
          {import.meta.env.DEV && linkInfo && (
            <div className="text-[13px] mt-1" style={{ color: linkInfo.hasAffiliate ? 'var(--color-success)' : 'var(--label-secondary)' }}>
              {linkInfo.hasAffiliate ? `✓ ${linkInfo.retailer}（アフィ対応）` : `${linkInfo.retailer || 'リンク'}（アフィ非対応・B2B送客）`}
            </div>
          )}
          </>)}

          {/* 在庫メモ・メモ（＋で展開） */}
          {!showExtra ? (
            <button onClick={() => setShowExtra(true)} className="pressable flex items-center gap-1 text-[13px] mt-4" style={{ color: 'var(--accent-text)' }}>
              <Plus size={16} /> {personal ? 'メモを追加' : '在庫メモ・メモを追加'}
            </button>
          ) : (
            <>
              {!personal && <>
                <div className={labelCls}>在庫メモ</div>
                <input value={stockNote} onChange={(e) => setStockNote(e.target.value)} placeholder="例: 池袋本店 残りわずか" className={inputCls} style={inputStyle} />
              </>}
              <div className={labelCls}>メモ</div>
              <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={3} placeholder="補足情報" className={`${inputCls} resize-none`} style={inputStyle} />
            </>
          )}

          {error && <div className="text-[13px] mt-4" style={{ color: 'var(--color-destructive)' }}>{error}</div>}

          {/* 投稿ボタン（下部にも） */}
          <button onClick={onSubmit} disabled={!canSave}
            className="pressable w-full mt-6 py-3 rounded-[12px] font-bold flex items-center justify-center gap-2"
            style={canSave ? { backgroundColor: 'var(--accent-color)', color: 'var(--accent-on)' } : { backgroundColor: 'var(--fill-tertiary)', color: 'var(--label-tertiary)' }}>
            <Check size={18} /> {personal ? (saving ? '保存中…' : '保存する') : saving ? '投稿中…' : '投稿する'}
          </button>
          {/* UGCの同意点。審査(1.2)で「規約に同意する場所」を見られる。自分用の予定はほかの人に見えないので出さない */}
          {!personal && (
            <p className="text-[11px] text-label-tertiary mt-3 text-center leading-relaxed">
              投稿すると<SiteLink path="/terms.html" style={{ color: 'var(--accent-text)' }}>利用規約</SiteLink>に同意したものとみなされます。
              <br />不適切な投稿は削除され、繰り返した場合は利用を停止します。
            </p>
          )}
          {editingPersonal && (
            <button onClick={removePersonal} className="pressable mt-8 flex items-center gap-1.5 text-[15px]" style={{ color: 'var(--color-destructive)' }}>
              <Trash2 size={16} /> この予定を消す
            </button>
          )}
          </>)}
        </div>
      </div>

      <WorkFollowSheet open={workSheetOpen} onClose={() => setWorkSheetOpen(false)}
        onPick={(w) => { setWorkId(w.id); setWorkName(w.name); setWorkQuery(''); setWorkResults([]); }} />
    </div>
  );
}
