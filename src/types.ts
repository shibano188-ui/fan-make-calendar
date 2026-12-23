/** 予定の中の日程（sql/2026-10-31-event-schedules.sql）。session＝昼の部など開催の回、preorder＝二次受付など受付の回 */
export type EventSchedule = {
  id: string;
  kind: 'session' | 'preorder';
  label: string;
  start: string;   // 'YYYY-MM-DD'。受付の回は受付開始
  end?: string;    // 'YYYY-MM-DD'。受付の回は締切
  time?: string;   // 'HH:mm'
  endTime?: string;
};

export type CalendarEvent = {
  id: string;
  title: string;
  date: string | null;       // 'YYYY-MM-DD' or null（日付未定）
  dateLabel?: string | null; // 表示用: '上旬'|'中旬'|'下旬'|'中'
  time?: string;      // 'HH:mm'
  category?: string;
  link?: string;
  memo?: string;
  prefecture?: string;
  locationDetail?: string;
  locationMapLink?: string;
  authorId?: string;
  /** 確認中（情報を送った本人にだけ出ている。ボットが確かめたらみんなに公開される） */
  pending?: boolean;
  authorName?: string;
  endDate?: string;    // 'YYYY-MM-DD'
  endTime?: string;    // 'HH:mm'
  likes: number;
  likedByMe: boolean;
  createdAt: string;
  /** 再入荷した日時（ちいかわマーケットの再入荷の一覧に出たとき。ボットが入れる）。14日以内のときだけ入る。
   *  そのあいだ createdAt はこの日時に置きかわり、新着に「再入荷」で出る（src/lib/api.ts の restockFields） */
  restockedAt?: string;
  workId?: string;
  workName?: string;
  imageUrl?: string;
  sourceUrl?: string;
  isOrderMade?: boolean;
  preorderStart?: string; // 'YYYY-MM-DD' 予約開始日
  preorderEnd?: string;   // 'YYYY-MM-DD' 予約締切日
  preorderStartTime?: string; // 'HH:mm' 予約開始時間（任意）
  preorderEndTime?: string;   // 'HH:mm' 予約締切時間（任意）

  // ─ ピボット拡張（既存行は未設定=event扱いで動く）─
  type?: 'event' | 'goods'; // 既定は event（DBは default 'event'）
  price?: number;           // グッズ価格（円）
  priceEdited?: boolean;    // ＋αで値段が直された（実効値だけに付く。販路の値段より優先して出す）
  priceMax?: number | null; // ＋αで値段を幅で入れたときの上限（price が下限）。種類で値段が分かれるもの（2026-11-07）。DB の列は無く、修正の記録（event_edits）にだけある
  stockNote?: string;       // 在庫コメント（最新の追記ログ要約など）
  retailer?: string;        // 販路名（animate / あみあみ / プレバン 等）※offers[0]の要約
  affiliateUrl?: string;    // アフィリンク化後のURL ※offers[0]の要約
  hasAffiliate?: boolean;   // アフィ対応販路か（false=B2B送客対象）※offers[0]の要約
  offers?: Offer[];         // 販路リスト（買えるところ。発売に向けて随時増える）
  relatedEventId?: string;  // 紐付く親イベントのid（イベントで販売されるグッズが持つ）
  /** ＋αで人が選んだ発売状況（確かめてから反映したもの）。日付から出す状態より優先する（deriveStatus） */
  saleStatus?: 'preorder_soon' | 'preorder' | 'preorder_ended' | 'sale_soon' | 'onsale' | 'ended';
  /** 自分用の予定（personal_events）。本人のカレンダーにだけ出る。♡・詳細ページは無く、押すと編集する */
  personal?: boolean;

  // ─ 個人の「行く日」（本人のみ・保存カレンダーの表示絞り込み用。共有データではない）─
  visits?: EventVisit[];
  /** 予定の中の日程。読み込んだ画面でだけ入る（カレンダー・通知・詳細） */
  schedules?: EventSchedule[];
};

// 個人の来店予定（1件1来店。単日は start=end）
export type EventVisit = { id: string; start: string; end: string };

// 販路（どこで・いくらで買えるか）。1商品に複数ぶら下げる。
export type Offer = {
  retailer: string;        // 販路名（楽天 / アニメイト / あみあみ 等。不明はホスト名）
  shop?: string;           // 具体的なショップ名（楽天市場の出店者など。リスト表示用）
  url: string;             // 元URL
  affiliateUrl?: string;   // アフィリンク化後（無ければ url を使う）
  hasAffiliate?: boolean;  // アフィ対応か
  price?: number;          // 価格（円）
  fetchedAt?: string;      // 価格を検索APIから取得した時刻(ISO)。鮮度表示「M/D時点」＋Cron更新に使う
  official?: boolean;      // 公式出店店舗（あみあみ/駿河屋/アニメイト等）か。代表販路選びで優先する
  isSet?: boolean;         // セット/BOX/コンプ品か。「セット」表示で価格の誤解を防ぐ
  inStock?: boolean;       // false=売切れ。Cronで更新し、詳細ページで「在庫なし」と出す
  stockLabel?: string;     // 販路の生の在庫表記（アニメイトの「予約受付中」等）
  label?: string;          // 種類の名前（キャラ名・「おちょこ」など）。1つの予定に種類違いのリンクが並ぶときの見分け用
  pinned?: boolean;        // 人が貼った・差し替えたリンク。Cronは商品名検索で別商品に付け替えず、このURLの価格だけ取り直す
};
