package jp.llp.fanhive.widget;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collection;
import java.util.Collections;
import java.util.GregorianCalendar;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 予定の読み取りと、「今から見て何を出すか」の計算（iOS の FanWidgetPlan.swift と同じ決まり）。
 * 日付だけを小さく試せるように、Android の部品は使わない。日は 1970-01-01 からの通し日で持つ
 * （java.time は minSdk 24 では使えない）。
 */
public final class WidgetPlan {

    static final long HOUR = 3_600_000L;

    enum Kind {
        DEADLINE("締切"), START("受付開始"), RELEASE("発売"), EVENT("開催"),
        /** キャラの誕生日。title が「ミオの誕生日」の形で来るので、種類の言葉は付けない */
        BIRTHDAY(""),
        /** この版がまだ知らない種類。言葉なしで出す */
        OTHER("");

        final String word;

        Kind(String word) { this.word = word; }

        static Kind of(String name) {
            for (Kind k : values()) if (k.name().toLowerCase(Locale.ROOT).equals(name)) return k;
            return name == null || name.isEmpty() ? null : OTHER;
        }
    }

    static final class Item {
        final String id;
        final String title;
        final String color;
        final Kind kind;
        final int day;
        /** 0時からの分。時刻が無ければ -1 */
        final int minutes;

        Item(String id, String title, String color, Kind kind, int day, int minutes) {
            this.id = id;
            this.title = title;
            this.color = color;
            this.kind = kind;
            this.day = day;
            this.minutes = minutes;
        }

        boolean hasTime() { return minutes >= 0; }

        String timeLabel() { return String.format(Locale.ROOT, "%d:%02d", minutes / 60, minutes % 60); }
    }

    final List<Item> items;
    final Collection<String> done;
    final long now;
    final TimeZone zone;
    final int today;

    WidgetPlan(List<Item> items, Collection<String> done, long now, TimeZone zone) {
        // 日 → 時刻のある物が先 → 時刻 → 締切・受付開始・発売・開催・誕生日。同じなら渡された順のまま
        List<Item> sorted = new ArrayList<>(items);
        Collections.sort(sorted, (a, b) -> {
            if (a.day != b.day) return Integer.compare(a.day, b.day);
            if (a.minutes != b.minutes) {
                return Integer.compare(a.hasTime() ? a.minutes : Integer.MAX_VALUE, b.hasTime() ? b.minutes : Integer.MAX_VALUE);
            }
            return a.kind.compareTo(b.kind);
        });
        this.items = sorted;
        this.done = done;
        this.now = now;
        this.zone = zone;
        this.today = dayOf(now, zone);
    }

    /** 読めないデータは「予定なし」と同じ */
    static WidgetPlan parse(String json, Collection<String> done, long now, TimeZone zone) {
        List<Item> items = new ArrayList<>();
        try {
            if (json != null) {
                JSONObject root = new JSONObject(json);
                JSONArray list = root.optJSONArray("items");
                for (int i = 0; list != null && i < list.length(); i++) {
                    Item item = item(list.optJSONObject(i));
                    if (item != null) items.add(item);
                }
            }
        } catch (JSONException e) {
            items.clear();
        }
        return new WidgetPlan(items, done, now, zone);
    }

    /** 足りない物がある予定は捨てる（1件のせいで全部が出なくならないように） */
    private static Item item(JSONObject o) {
        if (o == null) return null;
        String id = text(o, "id");
        String title = text(o, "title");
        Kind kind = Kind.of(text(o, "kind"));
        Integer day = parseDay(text(o, "date"));
        if (id == null || id.isEmpty() || title == null || kind == null || day == null) return null;
        return new Item(id, title.replaceAll("\\s*[\\r\\n]+\\s*", " ").trim(), text(o, "color"), kind, day, parseTime(text(o, "time")));
    }

    private static String text(JSONObject o, String key) {
        return o.isNull(key) ? null : o.optString(key, null);
    }

    // ── 日付 ──

    /** "2026-12-20"（後ろに時刻が付いていても日付だけ読む）。読めなければ null */
    static Integer parseDay(String text) {
        if (text == null || !text.matches("\\d{4}-\\d{2}-\\d{2}.*")) return null;
        int y = Integer.parseInt(text.substring(0, 4));
        int m = Integer.parseInt(text.substring(5, 7));
        int d = Integer.parseInt(text.substring(8, 10));
        return m < 1 || m > 12 || d < 1 || d > 31 ? null : dayOf(y, m, d);
    }

    /** "23:59" → 0時からの分。24:00 も読む。読めなければ -1 */
    static int parseTime(String text) {
        if (text == null || !text.matches("\\d{1,2}:\\d{2}.*")) return -1;
        int colon = text.indexOf(':');
        int h = Integer.parseInt(text.substring(0, colon));
        int m = Integer.parseInt(text.substring(colon + 1, colon + 3));
        return m > 59 || h * 60 + m > 24 * 60 ? -1 : h * 60 + m;
    }

    private static GregorianCalendar utc() {
        // 和暦・仏暦などに設定している端末でも西暦で数える
        GregorianCalendar c = new GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT);
        c.clear();
        return c;
    }

    static int dayOf(int year, int month, int day) {
        GregorianCalendar c = utc();
        c.set(year, month - 1, day);
        return (int) Math.floorDiv(c.getTimeInMillis(), 24 * HOUR);
    }

    /** その瞬間の、その時間帯での暦の日 */
    static int dayOf(long millis, TimeZone zone) {
        return (int) Math.floorDiv(millis + zone.getOffset(millis), 24 * HOUR);
    }

    private static GregorianCalendar civil(int day) {
        GregorianCalendar c = utc();
        c.setTimeInMillis(day * 24 * HOUR);
        return c;
    }

    static String dateLabel(int day) {
        GregorianCalendar c = civil(day);
        return (c.get(Calendar.MONTH) + 1) + "/" + c.get(Calendar.DAY_OF_MONTH);
    }

    static String dayOfMonth(int day) { return String.valueOf(civil(day).get(Calendar.DAY_OF_MONTH)); }

    static String weekday(int day) {
        return String.valueOf("日月火水木金土".charAt(civil(day).get(Calendar.DAY_OF_WEEK) - 1));
    }

    /** 通し日と分 → その時間帯での時刻（夏時間の切り替わりの日でも、時計の表示どおり） */
    long millis(int day, int minutes) {
        GregorianCalendar d = civil(day);
        GregorianCalendar c = new GregorianCalendar(zone, Locale.ROOT);
        c.clear();
        c.set(d.get(Calendar.YEAR), d.get(Calendar.MONTH), d.get(Calendar.DAY_OF_MONTH), minutes / 60, minutes % 60);
        return c.getTimeInMillis();
    }

    int daysTo(Item item) { return item.day - today; }

    /** 前の日の予定と、今日でも時刻が来た予定は「過ぎた」 */
    boolean isPast(Item item) {
        return item.hasTime() ? millis(item.day, item.minutes) <= now : item.day < today;
    }

    // ── 何を出すか ──

    boolean isDone(Item item) { return item.kind == Kind.DEADLINE && done.contains(item.id); }

    /** まだ来ていない予定（済にした締切も入る） */
    List<Item> upcoming() {
        List<Item> out = new ArrayList<>();
        for (Item i : items) if (!isPast(i)) out.add(i);
        return out;
    }

    /** 済にした締切も除いた、これからの予定（A と「次の締切」） */
    List<Item> open() {
        List<Item> out = new ArrayList<>();
        for (Item i : upcoming()) if (!isDone(i)) out.add(i);
        return out;
    }

    Item nextDeadline() {
        for (Item i : open()) if (i.kind == Kind.DEADLINE) return i;
        return null;
    }

    /** 今日が締切（済も入る） */
    List<Item> todayDeadlines() {
        List<Item> out = new ArrayList<>();
        for (Item i : upcoming()) if (i.kind == Kind.DEADLINE && i.day == today) out.add(i);
        return out;
    }

    /** 今日が締切で、まだ済にしていない物 */
    List<Item> todayOpen() {
        List<Item> out = new ArrayList<>();
        for (Item i : todayDeadlines()) if (!isDone(i)) out.add(i);
        return out;
    }

    /** 今日より後の締切 */
    List<Item> laterDeadlines() {
        List<Item> out = new ArrayList<>();
        for (Item i : open()) if (i.kind == Kind.DEADLINE && i.day > today) out.add(i);
        return out;
    }

    /**
     * 今日が締切の一覧に出す max 件。上から済にしていくと次の予定が繰り上がる。
     * 最後に済にした1件は残す（押し間違いを戻せるように）
     */
    List<Item> todayRows(int max) {
        List<Item> all = todayDeadlines();
        if (all.size() <= max) return all;
        int firstOpen = 0;
        while (firstOpen < all.size() && isDone(all.get(firstOpen))) firstOpen++;
        int from = Math.min(Math.max(firstOpen - 1, 0), all.size() - max);
        return all.subList(from, from + max);
    }

    /** 今日から7日の予定（済にした締切も、薄くして出す） */
    List<Item> week() {
        List<Item> out = new ArrayList<>();
        for (Item i : upcoming()) if (i.day <= today + 6) out.add(i);
        return out;
    }

    /** 1時間前から0分までは秒読み。残りのミリ秒を返す。秒読みでなければ 0 */
    long countdown(Item item) {
        if (!item.hasTime()) return 0;
        long left = millis(item.day, item.minutes) - now;
        return left > 0 && left <= HOUR ? left : 0;
    }

    /** 次に表示が変わる時刻。0時と、予定の時刻と、その1時間前 */
    long nextChange() {
        long next = millis(today + 1, 0);
        for (Item i : items) {
            if (!i.hasTime()) continue;
            long at = millis(i.day, i.minutes);
            for (long t : Arrays.asList(at - HOUR, at)) if (t > now && t < next) next = t;
        }
        return next;
    }
}
