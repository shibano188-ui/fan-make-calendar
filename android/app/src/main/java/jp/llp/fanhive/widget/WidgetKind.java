package jp.llp.fanhive.widget;

/** ウィジェットの種類。id はアプリの画面側とやり取りする名前（src 側と同じ） */
public enum WidgetKind {
    NEXT("next", NextWidget.class, 170, 170),
    DEADLINE("deadline", DeadlineWidget.class, 364, 170),
    CALENDAR("calendar", CalendarWidget.class, 364, 170),
    MONEY("money", MoneyWidget.class, 170, 170),
    BOARD("board", BoardWidget.class, 364, 170);

    public final String id;
    public final Class<?> provider;
    /** 大きさがまだ分からないとき（置いた直後）の、とりあえずの大きさ（dp） */
    final int width;
    final int height;

    WidgetKind(String id, Class<?> provider, int width, int height) {
        this.id = id;
        this.provider = provider;
        this.width = width;
        this.height = height;
    }

    public static WidgetKind of(String id) {
        for (WidgetKind k : values()) if (k.id.equals(id)) return k;
        return null;
    }
}
