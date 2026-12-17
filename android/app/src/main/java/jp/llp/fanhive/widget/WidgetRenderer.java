package jp.llp.fanhive.widget;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.res.ResourcesCompat;
import java.text.BreakIterator;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import jp.llp.fanhive.MainActivity;
import jp.llp.fanhive.R;
import jp.llp.fanhive.widget.WidgetPlan.Item;
import jp.llp.fanhive.widget.WidgetPlan.Kind;

/**
 * ウィジェット1枚ぶんの RemoteViews を作る。
 * ・大きな数字は Outfit だが、RemoteViews の TextView には自前の書体が当たらない（ホーム側は制限つきの Context で
 *   レイアウトを開くので、res/font を読まない）。数字だけ画像に描き、色は layout の android:tint で付ける
 *   （暗い表示への切り替えがそのまま効く）。
 * ・寸法は見本（170×170・364×170・364×382）の数字。置かれた大きさに合わせて、数字の大きさと行の数を決める。
 */
public final class WidgetRenderer {

    /** 中サイズにする幅（dp）。2マスは 110〜220、3マスからは中 */
    private static final float WIDE = 250;

    private final Context context;
    private final WidgetPlan plan;
    private final DisplayMetrics metrics;

    public WidgetRenderer(Context context, WidgetPlan plan) {
        this.context = context;
        this.plan = plan;
        this.metrics = context.getResources().getDisplayMetrics();
    }

    static WidgetRenderer now(Context context) { return at(context, System.currentTimeMillis()); }

    /** now の時刻に見たときの中身（試すときは、ここで日付を変えられる） */
    public static WidgetRenderer at(Context context, long now) {
        WidgetStore store = new WidgetStore(context);
        return new WidgetRenderer(context, WidgetPlan.parse(store.readData(), store.readDone(), now, TimeZone.getDefault()));
    }

    long nextChange() { return plan.nextChange(); }

    /** w・h は dp */
    public RemoteViews render(WidgetKind kind, float w, float h) {
        // 見たことの無い小ささを言ってくるホームアプリでも落ちないように
        w = Math.max(w, 60);
        h = Math.max(h, 60);
        return kind == WidgetKind.NEXT ? next(w, h) : deadline(w, h);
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
        int slots = slots(h - 26 - 4 - Math.max(20, sp(12) * 1.17f + 6), Math.max(31, sp(13.5f) * 1.17f + 8), 3);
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
            number(r, R.id.widget_number, when(item), "", 18, 700, -0.02f, 60);
            r.setTextViewText(R.id.widget_name, breakable(item.title));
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
        int slots = slots(h - 25 - 12 - sp(13) * 1.17f - 53 - sp(11) * 1.17f, 38, 6);
        v.removeAllViews(R.id.widget_rows);
        for (int i = 0; i < slots; i++) {
            if (i >= rows.size()) {
                v.addView(R.id.widget_rows, views(R.layout.widget_list_space));
                continue;
            }
            Item item = rows.get(i);
            RemoteViews r = views(plan.isDone(item) ? R.layout.widget_week_row_done : R.layout.widget_week_row);
            number(r, R.id.widget_number, when(item), "", 20, 800, -0.02f, 60);
            r.setTextViewText(R.id.widget_name, breakable(item.title));
            boolean red = item.kind == Kind.DEADLINE;
            int label = red ? R.id.widget_label_red : R.id.widget_label_sub;
            show(r, label, !item.kind.word.isEmpty());
            r.setTextViewText(label, red && item.day == plan.today ? "今日が締切" : item.kind.word);
            open(r, R.id.widget_row, item);
            v.addView(R.id.widget_rows, r);
        }
        open(v, android.R.id.background, rows.get(0));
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
        if (lines > 0) {
            v.setTextViewText(name, lines == 1 ? breakable(c.name) : c.name);
            v.setInt(name, "setMaxLines", lines);
        }

        show(v, R.id.widget_foot, foot);
        if (!foot) return;
        if (c.foot != null) open(v, R.id.widget_foot, c.foot);
        text(v, R.id.widget_foot_label, c.footLabel);
        text(v, R.id.widget_foot_name, c.footName);
        text(v, R.id.widget_foot_name_bold, c.footNameBold);
        text(v, R.id.widget_foot_kind, c.footKind);
        show(v, R.id.widget_foot_number, c.footNumber != null);
        if (c.footNumber != null) number(v, R.id.widget_foot_number, c.footNumber, "", 14, 700, -0.02f, 60);
    }

    /** 数字（と後ろの「日」「件」）を1枚の画像にする。白で描き、色は layout の tint が付ける */
    private void number(RemoteViews v, int id, String text, String unit, float size, int weight, float spacing, float maxWidth) {
        boolean digits = text.charAt(0) < 0x80;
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
    private void open(RemoteViews v, int viewId, Item item) {
        String path = item == null ? "/saved" : "/item/" + Uri.encode(item.id);
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("fanhive://open?path=" + path), context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(viewId, PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private RemoteViews views(int layout) { return new RemoteViews(context.getPackageName(), layout); }

    private static void show(RemoteViews v, int id, boolean visible) { v.setViewVisibility(id, visible ? View.VISIBLE : View.GONE); }

    private static void text(RemoteViews v, int id, String text) {
        boolean visible = text != null && !text.isEmpty();
        show(v, id, visible);
        if (visible) v.setTextViewText(id, breakable(text));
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
