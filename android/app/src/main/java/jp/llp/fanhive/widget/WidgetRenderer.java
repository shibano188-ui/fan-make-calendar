package jp.llp.fanhive.widget;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.SystemClock;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.util.DisplayMetrics;
import android.util.SparseIntArray;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.res.ResourcesCompat;
import java.io.File;
import java.text.BreakIterator;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import jp.llp.fanhive.MainActivity;
import jp.llp.fanhive.R;
import jp.llp.fanhive.widget.WidgetPlan.Board;
import jp.llp.fanhive.widget.WidgetPlan.Item;
import jp.llp.fanhive.widget.WidgetPlan.Kind;
import jp.llp.fanhive.widget.WidgetPlan.Money;
import jp.llp.fanhive.widget.WidgetPlan.Month;

/**
 * ウィジェット1枚ぶんの RemoteViews を作る。
 * ・大きな数字は Outfit だが、RemoteViews の TextView には自前の書体が当たらない（ホーム側は制限つきの Context で
 *   レイアウトを開くので、res/font を読まない）。数字だけ画像に描き、色は layout の android:tint で付ける
 *   （暗い表示への切り替えがそのまま効く）。
 * ・寸法は見本（170×170・364×170・364×382）の数字。置かれた大きさに合わせて、数字の大きさと行の数を決める。
 * ・背景に写真を敷く種類は、写真の画像（widget_photo_frame）の上に、字を白にした widget_photo_* の layout で描く
 *   （widget_photo_* は build.gradle がビルドのたびに widget_* から作る）。
 * ・ステッカーのボードは、アプリが焼いた絵（widget_board）の上に白い札を1枚貼る。札は明暗どちらでも白い紙に黒い字。
 * ・予定の名前は、入らなければ字を 8割まで縮め、それでも入らなければ末尾を「…」にする（name）。高さに余裕のある所は2行まで。
 *   幅は置かれた大きさと layout の寸法から見積もる（RemoteViews の autoSize は API 26 から、高さが中身なりの TextView では当てにならない）。
 */
public final class WidgetRenderer {

    /** 中サイズにする幅（dp）。2マスは 110〜220、3マスからは中 */
    private static final float WIDE = 250;
    /** カレンダーの下に予定を並べる高さ（dp）。4マスの高さから */
    private static final float TALL = 280;

    private final Context context;
    private final WidgetPlan plan;
    private final DisplayMetrics metrics;
    /** 種類ごとの背景の写真のファイル（無い種類は null） */
    private final java.util.Map<String, File> photoFiles = new java.util.HashMap<>();
    private final java.util.Map<File, Bitmap> photoSources = new java.util.HashMap<>();
    /** 写真の上に描いている間は、layout を widget_photo_* に替える */
    private boolean onPhoto;
    /** ステッカーのボードの絵の置き場（S.jpg・M.jpg・L.jpg。無ければ null）。ステッカーそのものが無い前の版の物 */
    private final File boardDir;
    /** ステッカーそのものの置き場（無ければ null）。あればこちらで、置かれた大きさに合わせて並べる */
    private final File stickersDir;
    private StickerBoard stickerBoard;
    private boolean stickersRead;

    public WidgetRenderer(Context context, WidgetPlan plan, File photo) { this(context, plan, photo, null); }

    /** 写真はどの種類も同じ1枚（試す画面から） */
    public WidgetRenderer(Context context, WidgetPlan plan, File photo, File board) { this(context, plan, photo, board, null); }

    public WidgetRenderer(Context context, WidgetPlan plan, File photo, File board, File stickers) {
        this.context = context;
        this.plan = plan;
        this.metrics = context.getResources().getDisplayMetrics();
        this.boardDir = board;
        this.stickersDir = stickers;
        for (WidgetKind k : WidgetKind.values()) photoFiles.put(k.id, photo);
    }

    static WidgetRenderer now(Context context) { return at(context, System.currentTimeMillis()); }

    /** now の時刻に見たときの中身（試すときは、ここで日付を変えられる） */
    public static WidgetRenderer at(Context context, long now) {
        WidgetStore store = new WidgetStore(context);
        WidgetRenderer r = new WidgetRenderer(context, WidgetPlan.parse(store.readData(), store.readDone(), now, TimeZone.getDefault()), null, store.board(),
            store.stickers());
        for (WidgetKind k : WidgetKind.values()) r.photoFiles.put(k.id, store.photo(k.id));
        return r;
    }

    long nextChange() { return plan.nextChange(); }

    /** w・h は dp */
    public RemoteViews render(WidgetKind kind, float w, float h) { return render(kind, w, h, 1); }

    /** shares は、一度に渡す大きさの数（写真の画像の大きさを、その数で分け合う） */
    public RemoteViews render(WidgetKind kind, float w, float h, int shares) {
        // 見たことの無い小ささを言ってくるホームアプリでも落ちないように
        w = Math.max(w, 60);
        h = Math.max(h, 60);
        if (kind == WidgetKind.BOARD) return board(w, h, shares);
        Bitmap photo = plan.photo.contains(kind.id) ? photo(kind, w, h, shares) : null;
        onPhoto = photo != null;
        try {
            RemoteViews content;
            switch (kind) {
                case NEXT: content = next(w, h); break;
                case CALENDAR: content = calendar(w, h); break;
                case MONEY: content = money(w, h); break;
                default: content = deadline(w, h); break;
            }
            if (photo == null) return content;
            RemoteViews frame = new RemoteViews(context.getPackageName(), R.layout.widget_photo_frame);
            frame.setImageViewBitmap(R.id.widget_photo, photo);
            // 大きさを変えたとき、ホームは前の枠を使い回して足すだけなので、先に空にする（しないと前の中身と重なる）
            frame.removeAllViews(R.id.widget_photo_content);
            frame.addView(R.id.widget_photo_content, content);
            return frame;
        } finally {
            onPhoto = false;
        }
    }

    // ── 背景の写真 ──

    /**
     * 写真を枠の大きさに中央で切り、角を丸め、字が読めるだけ暗くした画像。読めなければ null（いつもの白い面で描く）。
     * RemoteViews の画像は合計で「画面の 1.5 枚ぶん」までしか渡せない（超えると描かれない）。数字の画像のぶんと、
     * 端末の中で何度も受け渡される重さを考えて、写真は大きさの数で分けて、合計で画面の 1/4 の画素までに縮める
     */
    private Bitmap photo(WidgetKind kind, float w, float h, int shares) {
        Bitmap src = photoSource(photoFiles.get(kind.id));
        if (src == null) return null;
        float scale = imageScale(w, h, shares);
        Bitmap out = cover(src, w, h, scale);
        int bw = out.getWidth();
        int bh = out.getHeight();
        Canvas canvas = new Canvas(out);
        RectF box = new RectF(0, 0, bw, bh);
        float radius = context.getResources().getDimension(R.dimen.widget_radius) / metrics.density * scale;

        // 暗がり。写真の明るい所（上から3%）でも白い字が読める濃さにする（細かい絵柄の白い所も見る）。
        // 字の多い締切・カレンダーは全体に、次の予定・目安は字のある上と下を濃く、真ん中は少し薄く
        float light = lightness(out);
        Paint dim = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (kind == WidgetKind.DEADLINE || kind == WidgetKind.CALENDAR) {
            dim.setColor(black(0.4f + 0.27f * light));
        } else {
            dim.setShader(new LinearGradient(0, 0, 0, bh, new int[] { black(0.4f + 0.25f * light), black(0.22f + 0.25f * light), black(0.42f + 0.25f * light) },
                new float[] { 0, 0.55f, 1 }, Shader.TileMode.CLAMP));
        }
        canvas.drawRoundRect(box, radius, radius, dim);
        return out;
    }

    /** 背景の画像の1dpあたりの画素。画面の密度のまま、ただし大きさの数で分けて合計で画面の 1/4 の画素まで */
    private float imageScale(float w, float h, int shares) {
        float scale = metrics.density;
        float budget = (float) metrics.widthPixels * metrics.heightPixels / 4 / Math.max(1, shares);
        float pixels = w * h * scale * scale;
        if (pixels > budget) scale *= (float) Math.sqrt(budget / pixels);
        return scale;
    }

    /** src を w×h（dp）の枠に、中央を基準に枠を埋めて切り、角を丸めた画像 */
    private Bitmap cover(Bitmap src, float w, float h, float scale) {
        int bw = Math.max(1, Math.round(w * scale));
        int bh = Math.max(1, Math.round(h * scale));
        Bitmap out = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
        float radius = context.getResources().getDimension(R.dimen.widget_radius) / metrics.density * scale;
        float s = Math.max((float) bw / src.getWidth(), (float) bh / src.getHeight());
        Matrix m = new Matrix();
        m.setScale(s, s);
        m.postTranslate((bw - src.getWidth() * s) / 2, (bh - src.getHeight() * s) / 2);
        BitmapShader shader = new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        shader.setLocalMatrix(m);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        p.setShader(shader);
        new Canvas(out).drawRoundRect(new RectF(0, 0, bw, bh), radius, radius, p);
        return out;
    }

    private Bitmap photoSource(File file) {
        if (file == null) return null;
        if (!photoSources.containsKey(file)) {
            Bitmap b = null;
            try {
                if (file.isFile()) b = BitmapFactory.decodeFile(file.getPath());
            } catch (RuntimeException | OutOfMemoryError e) {
                b = null;
            }
            photoSources.put(file, b);
        }
        return photoSources.get(file);
    }

    /** 写真の明るい所の明るさ（0〜1）。16×16 に縮めて、明るいほうから3%の所（夜空の月のような小さな明るい物も拾う） */
    private static float lightness(Bitmap b) {
        Bitmap small = Bitmap.createScaledBitmap(b, 16, 16, true);
        float[] l = new float[256];
        int n = 0;
        for (int y = 0; y < 16; y++) {
            for (int x = 0; x < 16; x++) {
                int c = small.getPixel(x, y);
                if (Color.alpha(c) < 128) continue;
                l[n++] = (0.2126f * Color.red(c) + 0.7152f * Color.green(c) + 0.0722f * Color.blue(c)) / 255;
            }
        }
        small.recycle();
        if (n == 0) return 0.5f;
        Arrays.sort(l, 0, n);
        return l[Math.min(n - 1, (int) (n * 0.97f))];
    }

    private static int black(float alpha) { return Color.argb(Math.round(clamp(alpha, 0, 1) * 255), 0, 0, 0); }

    // ── ステッカーのボード ──

    private static final int INK = 0xFF111111;
    private static final int SUB = 0xFF77767D;
    /** 締切の赤。札はいつも白い紙なので、明るい表示の next と同じ赤 */
    private static final int RED = 0xFFE5352B;

    /**
     * アプリが焼いた絵（枠の縦横比に近い S・M・L）を敷き、白い札を1枚貼る。札の形は Board と、予定・ステッカーのどちらを大きく見せるかで決まる。
     * 絵がまだ無ければ薄い灰色の地に札を貼り、押すとステッカーを作る画面へ
     */
    private RemoteViews board(float w, float h, int shares) {
        Board size = Board.fit(w, h, WIDE);
        Bitmap picture = stickerPicture(size, w, h, shares);
        if (picture == null) picture = boardPicture(size, w, h, shares);
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_board);
        show(v, R.id.widget_board_picture, picture != null);
        if (picture != null) v.setImageViewBitmap(R.id.widget_board_picture, picture);
        v.removeAllViews(R.id.widget_board_plate);
        List<Item> open = plan.open();
        String say;
        if (open.isEmpty()) {
            // 小の「ステッカーを大きく」は札を出さない
            if (!(plan.boardStickers && size == Board.S)) v.addView(R.id.widget_board_plate, boardMessage());
            say = context.getString(R.string.widget_board_empty);
        } else if (plan.boardStickers) {
            v.addView(R.id.widget_board_plate, boardTag(open.get(0), size));
            say = when(open.get(0)) + " " + open.get(0).kind.word + " " + open.get(0).title;
        } else if (size == Board.S) {
            v.addView(R.id.widget_board_plate, boardOne(open.get(0), w));
            say = boardLabel(open.get(0)) + " " + when(open.get(0)) + " " + open.get(0).title;
        } else {
            v.addView(R.id.widget_board_plate, boardList(open, size, w, h));
            say = context.getString(R.string.widget_board_upcoming);
        }
        openPath(v, android.R.id.background, picture == null ? "/stickers" : "/saved");
        v.setContentDescription(android.R.id.background, context.getString(R.string.widget_board_name) + " " + say);
        return v;
    }

    /**
     * ステッカーそのものを持っていれば、w×h の枠に札をよけて並べて描く（角を丸めた画像）。無い・描けなければ null。
     * 札の場所は layout の寸法（widget_board_*）と同じ見積もり
     */
    private Bitmap stickerPicture(Board size, float w, float h, int shares) {
        if (!stickersRead) {
            stickersRead = true;
            stickerBoard = StickerBoard.read(stickersDir);
        }
        if (stickerBoard == null) return null;
        try {
            RectF plate = plateRect(size, w, h);
            boolean planMode = !plan.open().isEmpty() && !plan.boardStickers;
            List<StickerBoard.Placed> placed = stickerBoard.layout(w, h, plate, size, planMode);
            float scale = imageScale(w, h, shares);
            Bitmap flat = stickerBoard.draw(placed, w, h, scale);
            Bitmap out = cover(flat, w, h, scale);
            flat.recycle();
            return out;
        } catch (RuntimeException | OutOfMemoryError e) {
            return null;
        }
    }

    /** 札の場所（dp）。札を出さないときは null */
    private RectF plateRect(Board size, float w, float h) {
        if (plan.open().isEmpty()) {
            if (plan.boardStickers && size == Board.S) return null;
            return new RectF(8, h - 8 - 34, Math.min(w - 8, 8 + 140), h - 8);
        }
        if (plan.boardStickers) {
            float pw = size == Board.S ? 74 : size == Board.M ? 120 : 132, ph = size == Board.S ? 38 : 60;
            return new RectF(8, h - 8 - ph, Math.min(w - 8, 8 + pw), h - 8);
        }
        if (size == Board.S) return new RectF(8, h - 8 - 74, w - 8, h - 8);
        if (size == Board.M) return new RectF(8, 8, 8 + (w - 16) * 0.66f, h - 8);
        return new RectF(8, 8 + (h - 16) * 0.43f, w - 8, h - 8);
    }

    /** 絵を枠に合わせて切った画像。読めなければ null。画素は写真と同じ上限まで、絵より細かくはしない */
    private Bitmap boardPicture(Board size, float w, float h, int shares) {
        if (boardDir == null) return null;
        Bitmap src;
        try {
            src = BitmapFactory.decodeFile(new File(boardDir, size.name() + ".jpg").getPath());
        } catch (RuntimeException | OutOfMemoryError e) {
            return null;
        }
        if (src == null) return null;
        try {
            float scale = imageScale(w, h, shares);
            float fill = Math.max(w * scale / src.getWidth(), h * scale / src.getHeight());
            if (fill > 1) scale /= fill;
            return cover(src, w, h, scale);
        } catch (RuntimeException | OutOfMemoryError e) {
            return null;
        } finally {
            src.recycle();
        }
    }

    /** 札の見出し。今日の締切は「今日が締切」、ほかは種類の言葉 */
    private String boardLabel(Item item) {
        return item.kind == Kind.DEADLINE && item.day == plan.today ? "今日が締切" : item.kind.word;
    }

    /** 小の「予定を大きく」。下に幅いっぱい（今日が締切／23:59／名前） */
    private RemoteViews boardOne(Item item, float w) {
        RemoteViews r = new RemoteViews(context.getPackageName(), R.layout.widget_board_one);
        boolean red = item.kind == Kind.DEADLINE;
        text(r, R.id.widget_label, boardLabel(item));
        r.setTextColor(R.id.widget_label, red ? RED : SUB);
        number(r, R.id.widget_number, when(item), "", 27, 700, -0.03f, w - 16 - 22);
        r.setInt(R.id.widget_number, "setColorFilter", red ? RED : INK);
        // 札を高くすると絵が隠れるので1行
        name(r, R.id.widget_name, item.title, 11, true, w - 16 - 22, 0, 1);
        open(r, R.id.widget_board_paper, item);
        return r;
    }

    /** 「ステッカーを大きく」の左下の小さな札。小は時刻か日付だけ、中・大は「23:59 締切／名前」 */
    private RemoteViews boardTag(Item item, Board size) {
        RemoteViews r = new RemoteViews(context.getPackageName(), R.layout.widget_board_tag);
        boolean red = item.kind == Kind.DEADLINE;
        boolean small = size == Board.S;
        number(r, R.id.widget_number, when(item), "", small ? 20 : 21, 700, -0.03f, 100);
        r.setInt(R.id.widget_number, "setColorFilter", red ? RED : INK);
        text(r, R.id.widget_label, small ? null : item.kind.word);
        r.setTextColor(R.id.widget_label, red ? RED : SUB);
        show(r, R.id.widget_name, !small);
        if (!small) {
            // 札の幅を中 約120・大 約132 にそろえる（左右の余白 22 を引いた分）。幅が狭いので2行まで
            float width = size == Board.M ? 98 : 110;
            name(r, R.id.widget_name, item.title, 11, true, width, Float.MAX_VALUE, 2);
            r.setInt(R.id.widget_name, "setWidth", px(width));
        }
        r.setContentDescription(R.id.widget_board_paper, when(item) + " " + item.kind.word + " " + item.title);
        open(r, R.id.widget_board_paper, item);
        return r;
    }

    /** 予定が無いときの1行だけの札 */
    private RemoteViews boardMessage() {
        RemoteViews r = new RemoteViews(context.getPackageName(), R.layout.widget_board_tag);
        show(r, R.id.widget_board_head, false);
        show(r, R.id.widget_name, false);
        show(r, R.id.widget_message, true);
        return r;
    }

    /** 中・大の「予定を大きく」。「これから」と、中は3行（日付か時刻・名前）、大は4行（＋種類）。入らなければ行を減らす */
    private RemoteViews boardList(List<Item> items, Board size, float w, float h) {
        boolean large = size == Board.L;
        RemoteViews r = new RemoteViews(context.getPackageName(), large ? R.layout.widget_board_bottom : R.layout.widget_board_side);
        show(r, R.id.widget_date, large);
        if (large) r.setTextViewText(R.id.widget_date, "今日 " + WidgetPlan.dateLabel(plan.today));
        // 札の高さ（layout の割合と同じ）から、見出しと余白を引いた所に行を並べる
        float plate = large ? (h - 16) * 0.57f : h - 16;
        float rows = plate - 17 - Math.max(12, sp(12)) * 1.17f - 4;
        int slots = slots(rows, Math.max(25, sp(12) * 1.17f + 10), large ? 4 : 3);
        float rowHeight = rows / slots;
        float width = large ? w - 16 - 24 : (w - 16) * 0.66f - 24;
        r.removeAllViews(R.id.widget_rows);
        for (int i = 0; i < slots; i++) {
            if (i >= items.size()) {
                r.addView(R.id.widget_rows, new RemoteViews(context.getPackageName(), R.layout.widget_list_space));
                continue;
            }
            Item item = items.get(i);
            boolean red = item.kind == Kind.DEADLINE;
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_board_row);
            float number = number(row, R.id.widget_number, when(item), "", 17, 700, -0.02f, Math.min(60, width / 3));
            row.setInt(R.id.widget_number, "setColorFilter", red ? RED : INK);
            float nameWidth = width - Math.max(47, number + 8);
            if (large) {
                String label = boardLabel(item);
                text(row, R.id.widget_label, label);
                row.setTextColor(R.id.widget_label, red ? RED : SUB);
                if (!label.isEmpty()) nameWidth -= 6 + textWidth(label, 11, true);
            }
            name(row, R.id.widget_name, item.title, 12, true, nameWidth, rowHeight - 1 - 8, 2);
            row.setContentDescription(R.id.widget_row, when(item) + " " + item.kind.word + " " + item.title);
            open(row, R.id.widget_row, item);
            r.addView(R.id.widget_rows, row);
        }
        return r;
    }

    // ── A 次の予定 ──

    private RemoteViews next(float w, float h) {
        List<Item> open = plan.open();
        if (open.isEmpty()) return message(R.string.widget_empty, w);
        Item item = open.get(0);
        long countdown = plan.countdown(item);
        int days = plan.daysTo(item);
        String big = days > 0 ? String.valueOf(days) : item.hasTime() ? item.timeLabel() : "今日";
        String unit = days > 0 ? "日" : "";
        RemoteViews v = views(R.layout.widget_card);
        Card c = new Card();
        c.width = w - 32;
        c.height = h;
        // 誕生日など種類の言葉が無い物は「あと」「今日」だけ
        c.label = countdown > 0 || days > 0 ? (item.kind.word.isEmpty() ? "あと" : item.kind.word + "まで")
            : item.kind == Kind.DEADLINE ? "今日が締切"
            : !item.kind.word.isEmpty() ? "今日 " + item.kind.word : item.hasTime() ? "今日" : "";
        c.color = item.kind == Kind.DEADLINE ? Label.RED : Label.SUB;
        c.big = big;
        c.unit = unit;
        c.countdown = countdown;
        c.name = item.title;
        c.small = w < WIDE;
        c.size = days > 0 ? (c.small ? 64 : 46) : item.hasTime() ? (c.small ? 44 : 46) : 30;
        if (!c.small && open.size() > 1) {
            Item after = open.get(1);
            c.foot = after;
            c.footNumber = when(after);
            c.footName = after.title;
            c.footKind = after.kind.word;
        }
        card(v, c);
        v.setContentDescription(android.R.id.background, item.title + " " + (days > 0
            ? (item.kind.word.isEmpty() ? "" : item.kind.word + "まで") + "あと" + days + "日"
            : item.kind.word + " 今日" + (item.hasTime() ? item.timeLabel() : "")));
        open(v, android.R.id.background, item);
        return v;
    }

    // ── C 締切 ──

    private RemoteViews deadline(float w, float h) {
        if (plan.upcoming().isEmpty()) return message(R.string.widget_empty, w);
        if (w < WIDE) return deadlineSmall(w, h);
        if (h >= 290) return deadlineWeek(w, h);
        return deadlineList(w, h);
    }

    private RemoteViews deadlineSmall(float w, float h) {
        List<Item> today = plan.todayOpen();
        Item first = today.isEmpty() ? plan.nextDeadline() : today.get(0);
        if (first == null) return message(R.string.widget_no_deadline, w);
        RemoteViews v = views(R.layout.widget_card);
        Card c = new Card();
        c.width = w - 32;
        c.height = h;
        c.small = true;
        if (!today.isEmpty()) {
            c.label = "今日が締切";
            c.color = Label.INK;
            c.big = String.valueOf(today.size());
            c.unit = "件";
            c.size = 64;
            c.footNumber = when(first);
            c.footNameBold = first.title;
        } else {
            c.label = "次の締切";
            c.color = Label.RED;
            c.big = WidgetPlan.dateLabel(first.day);
            c.size = 44;
            c.top = 10;
            c.name = first.title;
        }
        card(v, c);
        v.setContentDescription(android.R.id.background, c.label + " " + c.big + c.unit + " " + first.title);
        open(v, android.R.id.background, first);
        return v;
    }

    private RemoteViews deadlineList(float w, float h) {
        RemoteViews v = views(R.layout.widget_list);
        float rowsHeight = h - 26 - 4 - Math.max(20, sp(12) * 1.17f + 6);
        int slots = slots(rowsHeight, Math.max(31, sp(13.5f) * 1.17f + 8), 3);
        boolean today = !plan.todayDeadlines().isEmpty();
        List<Item> rows = today ? plan.todayRows(slots) : plan.laterDeadlines();
        if (rows.isEmpty()) return message(R.string.widget_no_deadline, w);
        if (rows.size() > slots) rows = rows.subList(0, slots);
        show(v, R.id.widget_title, today);
        show(v, R.id.widget_title_red, !today);
        int left = plan.todayOpen().size();
        show(v, R.id.widget_count, left > 0);
        v.setTextViewText(R.id.widget_count, "あと" + left + "件");
        v.removeAllViews(R.id.widget_rows);
        for (int i = 0; i < slots; i++) {
            if (i >= rows.size()) {
                v.addView(R.id.widget_rows, views(R.layout.widget_list_space));
                continue;
            }
            Item item = rows.get(i);
            boolean done = plan.isDone(item);
            RemoteViews r = views(done ? R.layout.widget_list_row_done : R.layout.widget_list_row);
            if (i == 0) r.setViewVisibility(R.id.widget_row_line, View.INVISIBLE);
            float number = number(r, R.id.widget_number, when(item), "", 18, 700, -0.02f, 60);
            // 左右の余白 16・8、日付の欄、済の丸の 48 を除いた幅。行の高さに入れば2行
            name(r, R.id.widget_name, item.title, 13.5f, true, w - 24 - Math.max(64, number + 8) - (today ? 48 : 0), rowsHeight / slots - 1 - 8, 2);
            show(r, R.id.widget_check, today);
            if (today) {
                r.setContentDescription(R.id.widget_check, context.getString(done ? R.string.widget_undone : R.string.widget_done) + " " + item.title);
                r.setOnClickPendingIntent(R.id.widget_check, WidgetDoneReceiver.intent(context, item.id));
            }
            open(r, R.id.widget_row, item);
            v.addView(R.id.widget_rows, r);
        }
        open(v, android.R.id.background, rows.get(0));
        return v;
    }

    private RemoteViews deadlineWeek(float w, float h) {
        RemoteViews v = views(R.layout.widget_week);
        List<Item> week = plan.week();
        // 7日のうちに無ければ、その先のいちばん近い1件
        List<Item> rows = week.isEmpty() ? plan.upcoming().subList(0, 1) : week;
        v.removeAllViews(R.id.widget_days);
        for (int i = 0; i < 7; i++) {
            int day = plan.today + i;
            RemoteViews d = views(i == 0 ? R.layout.widget_day_today : R.layout.widget_day);
            d.setTextViewText(R.id.widget_label, WidgetPlan.weekday(day));
            number(d, R.id.widget_number, WidgetPlan.dayOfMonth(day), "", 17, 700, -0.02f, 30);
            d.removeAllViews(R.id.widget_dots);
            int dots = 0;
            for (Item item : week) {
                if (item.day != day || dots++ >= 4) continue;
                d.addView(R.id.widget_dots, views(item.kind == Kind.DEADLINE ? R.layout.widget_dot_deadline : R.layout.widget_dot_other));
            }
            v.addView(R.id.widget_days, d);
        }
        float rowsHeight = h - 25 - 12 - sp(13) * 1.17f - 53 - sp(11) * 1.17f;
        int slots = slots(rowsHeight, 38, 6);
        v.removeAllViews(R.id.widget_rows);
        for (int i = 0; i < slots; i++) {
            if (i >= rows.size()) {
                v.addView(R.id.widget_rows, views(R.layout.widget_list_space));
                continue;
            }
            Item item = rows.get(i);
            RemoteViews r = views(plan.isDone(item) ? R.layout.widget_week_row_done : R.layout.widget_week_row);
            float number = number(r, R.id.widget_number, when(item), "", 20, 800, -0.02f, 60);
            boolean red = item.kind == Kind.DEADLINE;
            int label = red ? R.id.widget_label_red : R.id.widget_label_sub;
            String word = red && item.day == plan.today ? "今日が締切" : item.kind.word;
            show(r, label, !item.kind.word.isEmpty());
            r.setTextViewText(label, word);
            // 種類の言葉は削らず、残りの幅に名前を入れる
            float nameWidth = w - 32 - Math.max(60, number + 6) - (item.kind.word.isEmpty() ? 0 : 10 + textWidth(word, 11, true));
            name(r, R.id.widget_name, item.title, 14, true, nameWidth, rowsHeight / slots - 1 - 8, 2);
            open(r, R.id.widget_row, item);
            v.addView(R.id.widget_rows, r);
        }
        open(v, android.R.id.background, rows.get(0));
        return v;
    }

    // ── カレンダー ──

    private static final int[] DAY_NUMBER = { R.id.widget_n0, R.id.widget_n1, R.id.widget_n2, R.id.widget_n3, R.id.widget_n4, R.id.widget_n5, R.id.widget_n6 };
    private static final int[] DAY_TODAY = { R.id.widget_t0, R.id.widget_t1, R.id.widget_t2, R.id.widget_t3, R.id.widget_t4, R.id.widget_t5, R.id.widget_t6 };
    private static final int[] DAY_RED = { R.id.widget_r0, R.id.widget_r1, R.id.widget_r2, R.id.widget_r3, R.id.widget_r4, R.id.widget_r5, R.id.widget_r6 };
    private static final int[] DAY_GRAY = { R.id.widget_g0, R.id.widget_g1, R.id.widget_g2, R.id.widget_g3, R.id.widget_g4, R.id.widget_g5, R.id.widget_g6 };
    private static final int[] WEEKDAY = { R.id.widget_w0, R.id.widget_w1, R.id.widget_w2, R.id.widget_w3, R.id.widget_w4, R.id.widget_w5, R.id.widget_w6 };

    /** 今月の表。小さい枠は表だけ、横長は右に、縦長は下にこれからの予定 */
    private RemoteViews calendar(float w, float h) {
        RemoteViews v = views(R.layout.widget_calendar);
        Month month = plan.month();
        List<Item> open = plan.open();
        boolean bottom = h >= TALL;
        boolean side = !bottom && w >= WIDE;

        // 表の外の高さ。字を大きくした設定でも表が潰れないように、見出しの字は上限を決める
        float title = Math.min(sp(13), 16);
        float head = Math.min(sp(10), 12.5f);
        float rowHeight = Math.max(34, sp(13) * 1.17f + 12) + 1;
        int bottomRows = bottom ? (h >= 360 ? 3 : 2) : 0;
        float table = h - 20 - title * 1.17f - 4 - head * 1.17f - (bottom ? 6 + rowHeight * bottomRows : 0);
        float tableWidth = side ? (w - 24 - 23) / 2 : w - 24;
        // 今日の丸の直径。行の高さから点の分を引いた所に収める
        // （字の高さは見積もりなので、点の 5dp に 2dp の余裕を足す）
        float circle = clamp(Math.min(table / month.weeks() - 7, tableWidth / 7 - 2), 12, 26);
        float number = Math.min(sp(12), circle / 1.3f);

        v.setTextViewText(R.id.widget_title, month.month + "月");
        v.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_DIP, title);
        for (int id : WEEKDAY) v.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, head);

        v.removeAllViews(R.id.widget_weeks);
        int size = px(circle);
        for (int week = 0; week < month.weeks(); week++) {
            RemoteViews r = views(R.layout.widget_cal_week);
            for (int i = 0; i < 7; i++) {
                int day = month.dayAt(week * 7 + i);
                boolean today = day == plan.today;
                int n = today ? DAY_TODAY[i] : DAY_NUMBER[i];
                show(r, DAY_NUMBER[i], !today);
                show(r, DAY_TODAY[i], today);
                r.setTextViewText(n, day < 0 ? "" : WidgetPlan.dayOfMonth(day));
                r.setTextViewTextSize(n, TypedValue.COMPLEX_UNIT_DIP, number);
                r.setInt(n, "setHeight", size);
                if (today) r.setInt(n, "setWidth", size);
                else if (day >= 0 && day < plan.today) r.setFloat(n, "setAlpha", 0.4f);
                int[] marks = day < 0 ? new int[] { 0, 0 } : plan.marksOn(day);
                show(r, DAY_RED[i], marks[0] > 0);
                show(r, DAY_GRAY[i], marks[1] > 0);
            }
            v.addView(R.id.widget_weeks, r);
        }

        show(v, R.id.widget_side_line, side);
        show(v, R.id.widget_side, side);
        show(v, R.id.widget_bottom, bottom);
        if (side) {
            int slots = Math.min(3, slots(h - 24, rowHeight, 3));
            rows(v, R.id.widget_side, R.layout.widget_cal_row, open, slots, true, (w - 47) / 2, (h - 24) / slots);
        }
        // 下の行は高さが中身なりで、2行にすると表が潰れるので1行
        if (bottom) rows(v, R.id.widget_bottom, R.layout.widget_cal_row_wrap, open, bottomRows, false, w - 24 - 8, 0);
        open(v, android.R.id.background, null);
        v.setContentDescription(android.R.id.background, month.month + "月のカレンダー");
        return v;
    }

    /** カレンダーの横・下の予定。日付は締切なら赤。width は行の幅、rowHeight は行の高さ（0 なら1行だけ） */
    private void rows(RemoteViews v, int container, int layout, List<Item> items, int slots, boolean fill, float width, float rowHeight) {
        v.removeAllViews(container);
        if (items.isEmpty()) {
            v.addView(container, views(R.layout.widget_cal_empty));
            return;
        }
        for (int i = 0; i < slots; i++) {
            if (i >= items.size()) {
                if (fill) v.addView(container, views(R.layout.widget_list_space));
                continue;
            }
            Item item = items.get(i);
            RemoteViews r = views(layout);
            if (i == 0) r.setViewVisibility(R.id.widget_row_line, View.INVISIBLE);
            boolean red = item.kind == Kind.DEADLINE;
            show(r, R.id.widget_number, !red);
            show(r, R.id.widget_number_red, red);
            float number = number(r, red ? R.id.widget_number_red : R.id.widget_number, when(item), "", 15, 700, -0.02f, 50);
            name(r, R.id.widget_name, item.title, 13, true, width - Math.max(46, number + 8), rowHeight - 1 - 8, 2);
            r.setContentDescription(R.id.widget_row, when(item) + " " + item.kind.word + " " + item.title);
            open(r, R.id.widget_row, item);
            v.addView(container, r);
        }
    }

    // ── 今月の目安 ──

    private static final int[] SUM_ROW = { R.id.widget_sum0, R.id.widget_sum1, R.id.widget_sum2 };
    private static final int[] SUM_LINE = { R.id.widget_sum0_line, R.id.widget_sum1_line, R.id.widget_sum2_line };
    private static final int[] SUM_NUMBER = { R.id.widget_sum0_number, R.id.widget_sum1_number, R.id.widget_sum2_number };
    private static final String[] SUM_WORD = { "締切", "発売", "開催" };

    private RemoteViews money(float w, float h) {
        RemoteViews v = views(R.layout.widget_money);
        Money m = plan.moneyNow();
        String label = plan.month().month + "月の目安";
        v.setTextViewText(R.id.widget_label, label);
        open(v, android.R.id.background, null);
        boolean empty = m == null || (m.yen == 0 && m.count == 0);
        show(v, R.id.widget_number, !empty);
        show(v, R.id.widget_message, empty);
        show(v, R.id.widget_count, !empty);
        if (empty) {
            show(v, R.id.widget_unpriced, false);
            show(v, R.id.widget_side_line, false);
            show(v, R.id.widget_side, false);
            v.setContentDescription(android.R.id.background, label + " " + context.getString(R.string.widget_no_money));
            return v;
        }
        int sums = 0;
        for (long s : m.sum) if (s > 0) sums++;
        boolean side = w >= WIDE && sums > 0;
        float left = side ? (w - 32 - 29) / 2 : w - 32;

        // 高さが足りなければ、値段未定の行を先に外す
        boolean unpriced = m.unpriced > 0;
        float base = 34 * clamp(Math.min(h, left + 32) / 170, 0.85f, 1.3f);
        float size;
        while (true) {
            size = h - 29 - sp(12) * 1.17f - 6 - 8 - sp(14) * 1.17f - (unpriced ? 2 + sp(12) * 1.17f : 0);
            if (size >= 22 || !unpriced) break;
            unpriced = false;
        }
        String yen = WidgetPlan.yen(m.yen, m.open);
        number(v, R.id.widget_number, yen, "", clamp(size, 18, base), 800, -0.03f, left);
        v.setTextViewText(R.id.widget_count, m.count + "件");
        show(v, R.id.widget_unpriced, unpriced);
        v.setTextViewText(R.id.widget_unpriced, "値段未定 " + m.unpriced + "件");

        show(v, R.id.widget_side_line, side);
        show(v, R.id.widget_side, side);
        StringBuilder say = new StringBuilder(label + " " + yen + " " + m.count + "件");
        if (m.unpriced > 0) say.append(" 値段未定 ").append(m.unpriced).append("件");
        boolean first = true;
        for (int i = 0; i < 3; i++) {
            boolean visible = side && m.sum[i] > 0;
            show(v, SUM_ROW[i], visible);
            if (!visible) continue;
            v.setViewVisibility(SUM_LINE[i], first ? View.INVISIBLE : View.VISIBLE);
            first = false;
            String sum = WidgetPlan.yen(m.sum[i], false);
            number(v, SUM_NUMBER[i], sum, "", 16, 700, -0.02f, left - Math.max(30, sp(12) * 2.4f) - 6);
            say.append(" ").append(SUM_WORD[i]).append(" ").append(sum);
        }
        v.setContentDescription(android.R.id.background, say);
        return v;
    }

    /** 「12/23」。今日なら時刻、時刻も無ければ「今日」 */
    private String when(Item item) {
        return item.day != plan.today ? WidgetPlan.dateLabel(item.day) : item.hasTime() ? item.timeLabel() : "今日";
    }

    private static int slots(float height, float row, int max) { return Math.max(1, Math.min(max, (int) (height / row))); }

    // ── 部品 ──

    private enum Label { RED, INK, SUB }

    /** 見出し・大きな数字・名前・下の1行に入れる物 */
    private static final class Card {
        float width;
        float height;
        boolean small;
        String label;
        Label color;
        String big;
        String unit = "";
        long countdown;
        float size;
        float top = 3;
        String name;
        /** 下の1行を押したときに開く予定（無ければ全体と同じ） */
        Item foot;
        String footLabel;
        String footNumber;
        String footName;
        String footNameBold;
        String footKind;
    }

    private void card(RemoteViews v, Card c) {
        show(v, R.id.widget_label_red, c.color == Label.RED);
        show(v, R.id.widget_label, c.color == Label.INK);
        show(v, R.id.widget_label_sub, c.color == Label.SUB);
        v.setTextViewText(c.color == Label.RED ? R.id.widget_label_red : c.color == Label.INK ? R.id.widget_label : R.id.widget_label_sub, c.label);

        // 置かれた高さに入るように、下の1行・名前の2行目・数字の大きさの順に減らす
        float base = c.size * clamp(Math.min(c.height, c.small ? c.width + 32 : 1000) / 170, 1, 1.35f);
        float line = sp(14) * 1.17f;
        int lines = c.name == null ? 0 : nameLines(c.name, c.width);
        boolean foot = c.footNumber != null || c.footNameBold != null;
        float fixed = 29 + sp(12) * 1.17f + c.top;
        float footHeight = 9 + Math.max(14, sp(12) * 1.17f) + 4;
        float size;
        while (true) {
            size = c.height - fixed - (lines == 0 ? 0 : 5 + line * (lines == 2 ? 2.15f : 1)) - (foot ? footHeight : 0);
            if (size >= base * 0.85f) break;
            if (foot && c.footNameBold == null) foot = false;
            else if (lines == 2) lines = 1;
            else if (foot) foot = false;
            else break;
        }
        size = clamp(size, 22, base);

        boolean counting = c.countdown > 0;
        show(v, R.id.widget_number, !counting);
        show(v, R.id.widget_clock, counting);
        if (counting) clock(v, c.countdown, Math.min(size / 1.1f, c.width / 2.9f));
        else {
            number(v, R.id.widget_number, c.big, c.unit, size, 800, size > 50 ? -0.04f : -0.02f, c.width);
            v.setViewPadding(R.id.widget_number, 0, px(c.top - 3), 0, 0);
        }

        int name = c.small ? R.id.widget_name_bottom : R.id.widget_name;
        show(v, R.id.widget_name, lines > 0 && !c.small);
        show(v, R.id.widget_name_bottom, lines > 0 && c.small);
        if (lines > 0) name(v, name, c.name, 14, true, c.width, Float.MAX_VALUE, lines);

        show(v, R.id.widget_foot, foot);
        if (!foot) return;
        if (c.foot != null) open(v, R.id.widget_foot, c.foot);
        text(v, R.id.widget_foot_label, c.footLabel);
        text(v, R.id.widget_foot_kind, c.footKind);
        show(v, R.id.widget_foot_number, c.footNumber != null);
        // 名前は、見出し・日付・種類の言葉を除いた幅に入れる（種類の言葉は削らない）
        float width = c.width;
        if (c.footLabel != null && !c.footLabel.isEmpty()) width -= textWidth(c.footLabel, 12, true) + 7;
        if (c.footNumber != null) width -= number(v, R.id.widget_foot_number, c.footNumber, "", 14, 700, -0.02f, 60) + 7;
        if (c.footKind != null && !c.footKind.isEmpty()) width -= 3 + textWidth(c.footKind, 12, false);
        show(v, R.id.widget_foot_name, c.footName != null && !c.footName.isEmpty());
        show(v, R.id.widget_foot_name_bold, c.footNameBold != null && !c.footNameBold.isEmpty());
        if (c.footName != null && !c.footName.isEmpty()) name(v, R.id.widget_foot_name, c.footName, 12, false, width, 0, 1);
        if (c.footNameBold != null && !c.footNameBold.isEmpty()) name(v, R.id.widget_foot_name_bold, c.footNameBold, 12, true, width, 0, 1);
    }

    /** 数字（と後ろの「日」「件」）を1枚の画像にする。白で描き、色は layout の tint が付ける。返すのは画像の幅（dp） */
    private float number(RemoteViews v, int id, String text, String unit, float size, int weight, float spacing, float maxWidth) {
        // 円の「¥」「,」「〜」は Outfit に無いので、端末の書体で描かれる
        boolean digits = text.charAt(0) < 0x80 || text.charAt(0) == '¥';
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(Color.WHITE);
        Paint u = new Paint(p);
        u.setTypeface(Typeface.DEFAULT_BOLD);
        Typeface outfit = digits ? ResourcesCompat.getFont(context, weight == 800 ? R.font.outfit_800 : R.font.outfit_700) : null;
        p.setTypeface(outfit == null ? Typeface.DEFAULT_BOLD : outfit);
        p.setFontFeatureSettings("tnum");
        p.setLetterSpacing(digits ? spacing : 0);
        float width = 0;
        float gap = unit.isEmpty() ? 0 : 2;
        for (int i = 0; i < 2; i++) {
            p.setTextSize((digits || size > 24 ? size : size * 0.86f) * metrics.density);
            u.setTextSize(Math.max(12, Math.min(size * 0.33f, 18)) * metrics.density);
            width = (p.measureText(text) + u.measureText(unit)) / metrics.density + gap;
            if (width <= maxWidth) break;
            size *= maxWidth / width * 0.98f;
        }
        int w = Math.max(1, (int) Math.ceil(width * metrics.density) + 1);
        int h = Math.max(1, (int) Math.ceil(size * metrics.density));
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        b.setDensity(metrics.densityDpi);
        Canvas canvas = new Canvas(b);
        // 見本の行の箱（line-height 1）での、字の下の線の高さ
        float baseline = h * 0.87f;
        canvas.drawText(text, 0, baseline, p);
        if (!unit.isEmpty()) canvas.drawText(unit, p.measureText(text) + gap * metrics.density, baseline, u);
        v.setImageViewBitmap(id, b);
        v.setContentDescription(id, text + unit);
        return (float) w / metrics.density;
    }

    private void clock(RemoteViews v, long left, float size) {
        v.setTextViewTextSize(R.id.widget_clock, TypedValue.COMPLEX_UNIT_DIP, size);
        v.setChronometerCountDown(R.id.widget_clock, true);
        v.setChronometer(R.id.widget_clock, SystemClock.elapsedRealtime() + left, null, true);
    }

    private RemoteViews message(int text, float w) {
        RemoteViews v = views(R.layout.widget_message);
        v.setTextViewText(R.id.widget_message, w < WIDE ? context.getString(text) : context.getString(text).replace("\n", ""));
        open(v, android.R.id.background, null);
        return v;
    }

    /** 押したらアプリの中の予定を開く。共有ページのリンクと同じ口（@capacitor/app の appUrlOpen・getLaunchUrl）に届く */
    private void open(RemoteViews v, int viewId, Item item) { openPath(v, viewId, item == null ? "/saved" : "/item/" + Uri.encode(item.id)); }

    private void openPath(RemoteViews v, int viewId, String path) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("fanhive://open?path=" + path), context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(viewId, PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static final SparseIntArray PHOTO = new SparseIntArray();
    static {
        int[][] pairs = {
            { R.layout.widget_card, R.layout.widget_photo_card },
            { R.layout.widget_message, R.layout.widget_photo_message },
            { R.layout.widget_list, R.layout.widget_photo_list },
            { R.layout.widget_list_row, R.layout.widget_photo_list_row },
            { R.layout.widget_list_row_done, R.layout.widget_photo_list_row_done },
            { R.layout.widget_list_space, R.layout.widget_photo_list_space },
            { R.layout.widget_week, R.layout.widget_photo_week },
            { R.layout.widget_week_row, R.layout.widget_photo_week_row },
            { R.layout.widget_week_row_done, R.layout.widget_photo_week_row_done },
            { R.layout.widget_day, R.layout.widget_photo_day },
            { R.layout.widget_day_today, R.layout.widget_photo_day_today },
            { R.layout.widget_dot_deadline, R.layout.widget_photo_dot_deadline },
            { R.layout.widget_dot_other, R.layout.widget_photo_dot_other },
            { R.layout.widget_calendar, R.layout.widget_photo_calendar },
            { R.layout.widget_cal_week, R.layout.widget_photo_cal_week },
            { R.layout.widget_cal_row, R.layout.widget_photo_cal_row },
            { R.layout.widget_cal_row_wrap, R.layout.widget_photo_cal_row_wrap },
            { R.layout.widget_cal_empty, R.layout.widget_photo_cal_empty },
            { R.layout.widget_money, R.layout.widget_photo_money },
        };
        for (int[] p : pairs) PHOTO.put(p[0], p[1]);
    }

    private RemoteViews views(int layout) {
        return new RemoteViews(context.getPackageName(), onPhoto ? PHOTO.get(layout, layout) : layout);
    }

    private static void show(RemoteViews v, int id, boolean visible) { v.setViewVisibility(id, visible ? View.VISIBLE : View.GONE); }

    private static void text(RemoteViews v, int id, String text) {
        boolean visible = text != null && !text.isEmpty();
        show(v, id, visible);
        if (visible) v.setTextViewText(id, breakable(text));
    }

    /** 名前を縮める下限（ふだんの大きさに掛ける） */
    private static final float SHRINK = 0.8f;

    /**
     * 予定の名前を入れる。ふだんの大きさ（size sp）で入らなければ 0.5 ずつ 8割まで縮め、それでも入らなければ末尾が「…」になる
     * （layout の ellipsize）。width は字に使える幅、room は字に使える高さ（dp。行の中なら、仕切りの 1 と上下の余白 4 ずつを引く）。
     * 行は room に入る数まで、多くて lines 行。
     * 大きい字のまま2行に入るなら、縮めて1行にするより先にそうする
     */
    private void name(RemoteViews v, int id, String title, float size, boolean bold, float width, float room, int lines) {
        float min = size * SHRINK;
        float s = size;
        int use;
        while (true) {
            use = Math.max(1, Math.min(lines, (int) (room / (sp(s) * 1.17f))));
            if (s <= min || fits(title, s, bold, width, use)) break;
            s = Math.max(min, s - 0.5f);
        }
        v.setTextViewText(id, use == 1 ? breakable(title) : title);
        v.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, s);
        v.setInt(id, "setMaxLines", use);
    }

    /** text が size（sp）の字で、幅 width（dp）の lines 行に入るか */
    private boolean fits(String text, float size, boolean bold, float width, int lines) {
        TextPaint p = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        p.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        p.setTextSize(sp(size) * metrics.density);
        // 見積もりの幅は少しずれるので、2dp 余らせる
        int px = Math.max(1, (int) ((width - 2) * metrics.density));
        CharSequence shown = lines == 1 ? breakable(text) : text;
        StaticLayout layout = StaticLayout.Builder.obtain(shown, 0, shown.length(), p, px)
            .setIncludePad(false).setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY).build();
        return layout.getLineCount() <= lines;
    }

    /** 1行の字の幅（dp） */
    private float textWidth(String text, float size, boolean bold) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        p.setTextSize(sp(size) * metrics.density);
        return p.measureText(text) / metrics.density;
    }

    private int nameLines(String name, float width) {
        Paint p = new Paint();
        p.setTypeface(Typeface.DEFAULT_BOLD);
        p.setTextSize(sp(14) * metrics.density);
        return p.measureText(name) / metrics.density > width ? 2 : 1;
    }

    /**
     * 1行の字を、どの文字のあとでも切れるようにする（見えない切れ目を挟む）。
     * そのままだと、長い英数字や空白の所でまとめて次の行へ送られて、名前が短く消えてしまう
     */
    private static CharSequence breakable(String text) {
        BreakIterator it = BreakIterator.getCharacterInstance(Locale.JAPANESE);
        it.setText(text);
        StringBuilder out = new StringBuilder();
        for (int from = it.first(), to = it.next(); to != BreakIterator.DONE; from = to, to = it.next()) {
            String c = text.substring(from, to);
            out.append(c.equals(" ") ? " " : c).append('​');
        }
        return out;
    }

    private static float clamp(float v, float min, float max) { return Math.max(min, Math.min(max, v)); }

    private int px(float dp) { return Math.round(dp * metrics.density); }

    /** 字の大きさ（sp）を dp に直す。端末の「字の大きさ」の設定が掛かる */
    private float sp(float sp) { return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, metrics) / metrics.density; }
}
