package jp.llp.fanhive.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;
import org.junit.Test;

public class WidgetPlanTest {

    private static final TimeZone TOKYO = TimeZone.getTimeZone("Asia/Tokyo");

    private static String item(String id, String kind, String date, String time) {
        return "{\"id\":\"" + id + "\",\"title\":\"" + id + "\",\"kind\":\"" + kind + "\",\"date\":\"" + date + "\",\"time\":" + (time == null ? "null" : "\"" + time + "\"") + "}";
    }

    private static WidgetPlan plan(String now, TimeZone zone, Collection<String> done, String... items) {
        WidgetPlan clock = new WidgetPlan(Collections.emptyList(), Collections.emptyList(), 0, zone);
        long at = clock.millis(WidgetPlan.parseDay(now), WidgetPlan.parseTime(now.substring(11)));
        return WidgetPlan.parse("{\"v\":1,\"items\":[" + String.join(",", items) + "]}", done, at, zone);
    }

    private static List<String> ids(List<WidgetPlan.Item> items) {
        List<String> out = new ArrayList<>();
        for (WidgetPlan.Item i : items) out.add(i.id);
        return out;
    }

    @Test
    public void 残り日数は端末の時間帯の暦の日で数える() {
        for (String now : new String[] { "2026-12-16 00:00", "2026-12-16 12:00", "2026-12-16 23:59" }) {
            WidgetPlan p = plan(now, TOKYO, Collections.emptyList(), item("a", "deadline", "2026-12-20", null));
            assertEquals(now, 4, p.daysTo(p.items.get(0)));
        }
        assertEquals(3, daysFrom("2026-12-17 00:00", TOKYO, "2026-12-20"));
        // 年・うるう年の2月をまたぐ
        assertEquals(1, daysFrom("2026-12-31 23:59", TOKYO, "2027-01-01"));
        assertEquals(2, daysFrom("2028-02-28 09:00", TOKYO, "2028-03-01"));
        assertEquals(-1, daysFrom("2026-12-17 09:00", TOKYO, "2026-12-16"));
    }

    @Test
    public void 夏時間の切り替わりをまたいでも日数はずれない() {
        TimeZone ny = TimeZone.getTimeZone("America/New_York");
        assertEquals(1, daysFrom("2026-03-07 23:30", ny, "2026-03-08")); // 23時間の日
        assertEquals(1, daysFrom("2026-03-08 00:10", ny, "2026-03-09"));
        assertEquals(1, daysFrom("2026-11-01 00:10", ny, "2026-11-02")); // 25時間の日
        assertEquals(0, daysFrom("2026-11-01 23:50", ny, "2026-11-01"));
    }

    private static int daysFrom(String now, TimeZone zone, String date) {
        WidgetPlan p = plan(now, zone, Collections.emptyList(), item("a", "release", date, null));
        return p.daysTo(p.items.get(0));
    }

    @Test
    public void 同じ日は時刻のある物が先で次に種類の順() {
        WidgetPlan p = plan("2026-12-16 09:00", TOKYO, Collections.emptyList(),
            item("event", "event", "2026-12-20", null), item("release", "release", "2026-12-20", null),
            item("start", "start", "2026-12-20", null), item("deadline", "deadline", "2026-12-20", null),
            item("late", "event", "2026-12-20", "23:59"), item("early", "event", "2026-12-20", "9:00"),
            item("today", "event", "2026-12-16", null));
        assertEquals(Arrays.asList("today", "early", "late", "deadline", "start", "release", "event"), ids(p.open()));
    }

    @Test
    public void 過ぎた予定と済にした締切は出さない() {
        WidgetPlan p = plan("2026-12-16 18:00", TOKYO, Collections.singletonList("done"),
            item("yesterday", "release", "2026-12-15", null), item("passed", "deadline", "2026-12-16", "18:00"),
            item("done", "deadline", "2026-12-16", "21:00"), item("done", "release", "2026-12-22", null), item("next", "deadline", "2026-12-16", "23:59"));
        // 同じ予定が締切と発売で入ることがある。済にするのは締切だけ
        assertEquals(Arrays.asList("next", "done"), ids(p.open()));
        assertEquals(Arrays.asList("done", "next"), ids(p.todayDeadlines()));
        assertEquals(1, p.todayOpen().size());
    }

    @Test
    public void 済にしていくと次の予定が繰り上がる() {
        String[] five = new String[5];
        for (int i = 0; i < 5; i++) five[i] = item("i" + i, "deadline", "2026-12-16", "2" + (i < 4 ? i : 3) + ":0" + i);
        assertEquals(Arrays.asList("i0", "i1", "i2"), ids(plan("2026-12-16 09:00", TOKYO, Collections.emptyList(), five).todayRows(3)));
        assertEquals(Arrays.asList("i1", "i2", "i3"), ids(plan("2026-12-16 09:00", TOKYO, Arrays.asList("i0", "i1"), five).todayRows(3)));
        assertEquals(Arrays.asList("i2", "i3", "i4"), ids(plan("2026-12-16 09:00", TOKYO, Arrays.asList("i0", "i1", "i2", "i3", "i4"), five).todayRows(3)));
    }

    @Test
    public void 次に変わる時刻() {
        WidgetPlan p = plan("2026-12-16 09:00", TOKYO, Collections.emptyList(), item("a", "start", "2026-12-16", "18:00"));
        assertEquals(8 * WidgetPlan.HOUR, p.nextChange() - p.now);
        assertEquals(0, p.countdown(p.items.get(0)));
        p = plan("2026-12-16 17:42", TOKYO, Collections.emptyList(), item("a", "start", "2026-12-16", "18:00"));
        assertEquals(18 * 60_000, p.nextChange() - p.now);
        assertEquals(18 * 60_000, p.countdown(p.items.get(0)));
        p = plan("2026-12-16 18:00", TOKYO, Collections.emptyList(), item("a", "start", "2026-12-16", "18:00"));
        assertEquals(6 * WidgetPlan.HOUR, p.nextChange() - p.now);
        // 24:00 は次の日の0時
        p = plan("2026-12-16 23:30", TOKYO, Collections.emptyList(), item("a", "deadline", "2026-12-16", "24:00"));
        assertEquals(30 * 60_000, p.countdown(p.items.get(0)));
    }

    @Test
    public void 読めない物があっても落ちない() {
        for (String json : new String[] { null, "", "x", "[]", "{}", "{\"items\":3}" }) {
            WidgetPlan p = WidgetPlan.parse(json, Collections.emptyList(), 0, TOKYO);
            assertTrue(p.items.isEmpty());
        }
        WidgetPlan p = plan("2026-12-16 09:00", TOKYO, Collections.emptyList(), "null", "{\"id\":\"a\"}",
            item("kind", "", "2026-12-20", null), item("date", "event", "2026-13-20", null), item("time", "event", "2026-12-20", "99:99"));
        assertEquals(Collections.singletonList("time"), ids(p.items));
        assertEquals(-1, p.items.get(0).minutes);
    }

    @Test
    public void 誕生日と知らない種類は言葉なしで出す() {
        WidgetPlan p = plan("2026-12-16 09:00", TOKYO, Collections.emptyList(),
            item("new", "anniversary", "2026-12-18", null), item("ミオの誕生日", "birthday", "2026-12-18", null), item("event", "event", "2026-12-18", null));
        assertEquals(Arrays.asList("event", "ミオの誕生日", "new"), ids(p.open()));
        assertEquals("", p.items.get(1).kind.word);
        assertEquals(WidgetPlan.Kind.OTHER, p.items.get(2).kind);
    }

    // ── カレンダーと今月の目安 ──

    private static WidgetPlan data(String now, String json) {
        WidgetPlan clock = new WidgetPlan(Collections.emptyList(), Collections.emptyList(), 0, TOKYO);
        long at = clock.millis(WidgetPlan.parseDay(now), WidgetPlan.parseTime(now.substring(11)));
        return WidgetPlan.parse(json, Collections.emptyList(), at, TOKYO);
    }

    /** アプリが 2026-12 に渡す形（今月から3か月） */
    private static final String DECEMBER = "{\"v\":1,\"items\":[],"
        + "\"marks\":{\"2026-12-01\":[0,2],\"2026-12-24\":[1,0],\"2027-01-01\":[2,1],\"2027-02-28\":[0,1]},"
        + "\"money\":[{\"ym\":\"2026-12\",\"yen\":12400,\"open\":true,\"count\":6,\"unpriced\":2,\"sum\":[8000,4400,0]},"
        + "{\"ym\":\"2027-02\",\"yen\":1234567,\"open\":false,\"count\":1,\"unpriced\":0,\"sum\":[0,0,1234567]}]}";

    @Test
    public void 月の表は日曜始まり() {
        WidgetPlan.Month dec = new WidgetPlan.Month(2026, 12);
        assertEquals(2, dec.lead); // 2026-12-01 は火曜
        assertEquals(31, dec.days);
        assertEquals(5, dec.weeks());
        assertEquals(-1, dec.dayAt(1));
        assertEquals((int) WidgetPlan.parseDay("2026-12-01"), dec.dayAt(2));
        assertEquals((int) WidgetPlan.parseDay("2026-12-31"), dec.dayAt(32));
        assertEquals(-1, dec.dayAt(33));
        // 1日が土曜で31日 → 6週
        WidgetPlan.Month aug = new WidgetPlan.Month(2026, 8);
        assertEquals(6, aug.lead);
        assertEquals(6, aug.weeks());
        // 1日が日曜で28日 → 4週
        WidgetPlan.Month feb = new WidgetPlan.Month(2026, 2);
        assertEquals(0, feb.lead);
        assertEquals(28, feb.days);
        assertEquals(4, feb.weeks());
        // うるう年
        WidgetPlan.Month leap = new WidgetPlan.Month(2028, 2);
        assertEquals(29, leap.days);
        assertEquals(2, leap.lead);
        assertEquals(5, leap.weeks());
        assertEquals(28, new WidgetPlan.Month(2100, 2).days);
        assertEquals(29, new WidgetPlan.Month(2000, 2).days);
    }

    @Test
    public void 月は今日の暦の月で年をまたぐ() {
        WidgetPlan p = data("2026-12-31 23:59", DECEMBER);
        assertEquals(2026, p.month().year);
        assertEquals(12, p.month().month);
        // 0時に描き直す。そこで次の月になる
        assertEquals(60_000, p.nextChange() - p.now);
        WidgetPlan q = data("2027-01-01 00:00", DECEMBER);
        assertEquals(2027, q.month().year);
        assertEquals(1, q.month().month);
        assertEquals(5, q.month().lead); // 2027-01-01 は金曜
        assertEquals(2, q.marksOn(WidgetPlan.parseDay("2027-01-01"))[0]);
        assertEquals(1, q.marksOn(WidgetPlan.parseDay("2027-01-01"))[1]);
    }

    @Test
    public void 点は渡された3か月ぶんだけで先は空() {
        WidgetPlan p = data("2026-12-17 09:00", DECEMBER);
        assertEquals(2, p.marksOn(WidgetPlan.parseDay("2026-12-01"))[1]);
        assertEquals(1, p.marksOn(WidgetPlan.parseDay("2026-12-24"))[0]);
        assertEquals(0, p.marksOn(WidgetPlan.parseDay("2026-12-25"))[0]);
        // 3か月目の最後の日まではある。4か月目（アプリを開いていない）は点なし
        assertEquals(1, data("2027-02-10 09:00", DECEMBER).marksOn(WidgetPlan.parseDay("2027-02-28"))[1]);
        WidgetPlan march = data("2027-03-01 00:00", DECEMBER);
        assertEquals(3, march.month().month);
        for (int d = march.month().first; d < march.month().first + march.month().days; d++) {
            assertEquals(0, march.marksOn(d)[0] + march.marksOn(d)[1]);
        }
    }

    @Test
    public void 目安は今の月の行を選ぶ() {
        WidgetPlan.Money dec = data("2026-12-17 09:00", DECEMBER).moneyNow();
        assertEquals(12400, dec.yen);
        assertTrue(dec.open);
        assertEquals(6, dec.count);
        assertEquals(2, dec.unpriced);
        assertEquals(4400, dec.sum[1]);
        // 1月の行は無い（値段のある予定が無い月）
        assertEquals(null, data("2027-01-05 09:00", DECEMBER).moneyNow());
        WidgetPlan.Money feb = data("2027-02-01 00:00", DECEMBER).moneyNow();
        assertEquals(1234567, feb.yen);
        assertEquals(1234567, feb.sum[2]);
        assertEquals(null, data("2027-03-01 00:00", DECEMBER).moneyNow());
        assertEquals(null, data("2027-12-17 09:00", DECEMBER).moneyNow()); // 1年後の同じ月は別
    }

    @Test
    public void 円の書き方() {
        assertEquals("¥0", WidgetPlan.yen(0, false));
        assertEquals("¥12,400〜", WidgetPlan.yen(12400, true));
        assertEquals("¥1,234,567", WidgetPlan.yen(1234567, false));
    }

    @Test
    public void 点と目安が無い_読めない物でも落ちない() {
        // 前の版のアプリが渡した形（items だけ）
        WidgetPlan old = data("2026-12-17 09:00", "{\"v\":1,\"items\":[]}");
        assertEquals(0, old.marksOn(old.today)[0]);
        assertEquals(null, old.moneyNow());
        assertEquals(12, old.month().month);
        for (String json : new String[] { null, "", "x", "{\"marks\":3,\"money\":{}}", "{\"marks\":{\"x\":[1,1],\"2026-12-17\":\"a\"},\"money\":[null,3,{\"ym\":\"2026-13\"},{\"ym\":\"x\"}]}" }) {
            WidgetPlan p = data("2026-12-17 09:00", json);
            assertTrue(p.marks.isEmpty());
            assertTrue(p.money.isEmpty());
        }
        // 足りない数は0、負の数も0
        WidgetPlan p = data("2026-12-17 09:00", "{\"marks\":{\"2026-12-17\":[-1]},\"money\":[{\"ym\":\"2026-12\",\"yen\":-5,\"sum\":[100]}]}");
        assertEquals(0, p.marksOn(p.today)[0]);
        assertEquals(0, p.marksOn(p.today)[1]);
        assertEquals(0, p.moneyNow().yen);
        assertEquals(100, p.moneyNow().sum[0]);
        assertEquals(0, p.moneyNow().sum[2]);
    }

    @Test
    public void 写真を敷く種類() {
        assertEquals(new java.util.HashSet<>(Arrays.asList("next", "calendar")),
            data("2026-12-17 09:00", "{\"items\":[],\"photo\":[\"next\",\"calendar\"]}").photo);
        assertTrue(data("2026-12-17 09:00", "{\"items\":[]}").photo.isEmpty());
        assertTrue(data("2026-12-17 09:00", "{\"items\":[],\"photo\":\"next\"}").photo.isEmpty());
    }

    @Test
    public void ボードは無いか知らない値なら予定を大きく() {
        assertTrue(data("2026-12-17 09:00", "{\"items\":[],\"board\":{\"mode\":\"stk\"}}").boardStickers);
        for (String json : new String[] { "{\"items\":[]}", "{\"board\":{\"mode\":\"plan\"}}", "{\"board\":{}}", "{\"board\":\"stk\"}",
            "{\"board\":{\"mode\":\"STK\"}}", "{\"board\":{\"mode\":1}}", null, "x" }) {
            assertFalse(json, data("2026-12-17 09:00", json).boardStickers);
        }
    }

    @Test
    public void ボードの絵は枠の縦横比に近い物() {
        WidgetPlan.Board S = WidgetPlan.Board.S, M = WidgetPlan.Board.M, L = WidgetPlan.Board.L;
        // 見本の大きさ（2×2・4×2・4×4）
        assertEquals(S, WidgetPlan.Board.fit(170, 170, 250));
        assertEquals(M, WidgetPlan.Board.fit(364, 170, 250));
        assertEquals(L, WidgetPlan.Board.fit(364, 382, 250));
        // ホームアプリによって違う形
        assertEquals(S, WidgetPlan.Board.fit(110, 110, 250));
        assertEquals(S, WidgetPlan.Board.fit(170, 382, 250));
        assertEquals(M, WidgetPlan.Board.fit(364, 110, 250));
        assertEquals(M, WidgetPlan.Board.fit(200, 100, 250));
        assertEquals(L, WidgetPlan.Board.fit(300, 300, 250));
        assertEquals(L, WidgetPlan.Board.fit(400, 300, 250));
        assertEquals(M, WidgetPlan.Board.fit(400, 220, 250));
    }
}
