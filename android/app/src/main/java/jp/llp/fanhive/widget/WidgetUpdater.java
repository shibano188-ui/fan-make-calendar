package jp.llp.fanhive.widget;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.util.SizeF;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 置かれているウィジェットを描き直す */
public final class WidgetUpdater {

    private static final String TAG = "FanWidget";

    private WidgetUpdater() { }

    public static int[] ids(Context context, WidgetKind kind) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        // ウィジェットの無い端末では null
        return manager == null ? new int[0] : manager.getAppWidgetIds(new ComponentName(context, kind.provider));
    }

    public static boolean anyInstalled(Context context) {
        for (WidgetKind kind : WidgetKind.values()) if (ids(context, kind).length > 0) return true;
        return false;
    }

    /** 予定・済・日付が変わったとき。次に変わる時刻の目覚ましも掛け直す */
    public static void updateAll(Context context) {
        for (WidgetKind kind : WidgetKind.values()) update(context, kind, ids(context, kind));
        WidgetClock.schedule(context);
    }

    static void update(Context context, WidgetKind kind, int[] ids) {
        if (ids.length == 0) return;
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        WidgetRenderer renderer = WidgetRenderer.now(context);
        for (int id : ids) {
            try {
                manager.updateAppWidget(id, build(renderer, kind, manager.getAppWidgetOptions(id)));
            } catch (RuntimeException e) {
                // 1つが描けなくても、アプリもほかのウィジェットも止めない
                Log.w(TAG, "update failed: " + kind.id, e);
            }
        }
    }

    /** 端末が出しうる大きさ（縦向き・横向き・折りたたみ）ごとに作って渡す */
    private static RemoteViews build(WidgetRenderer renderer, WidgetKind kind, Bundle options) {
        if (Log.isLoggable(TAG, Log.DEBUG)) {
            StringBuilder s = new StringBuilder("options " + kind.id);
            for (String key : options.keySet()) s.append(' ').append(key.replace("appWidget", "")).append('=').append(options.get(key));
            Log.d(TAG, s.toString());
        }
        if (Build.VERSION.SDK_INT >= 31) {
            List<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                List<SizeF> distinct = new ArrayList<>();
                for (SizeF s : sizes) if (!distinct.contains(s) && s.getWidth() > 0 && s.getHeight() > 0) distinct.add(s);
                // RemoteViews が受け取れるのは16個まで。ふつうは2〜4個
                if (distinct.size() > 4) distinct = distinct.subList(0, 4);
                Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
                for (SizeF s : distinct) views.put(s, renderer.render(kind, s.getWidth(), s.getHeight(), distinct.size()));
                if (views.size() == 1) return views.values().iterator().next();
                if (!views.isEmpty()) return new RemoteViews(views);
            }
        }
        // 縦向きは 最小の幅×最大の高さ、横向きは 最大の幅×最小の高さ
        int minW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int maxW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH);
        int minH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
        int maxH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        if (minW <= 0 || maxH <= 0) return renderer.render(kind, kind.width, kind.height);
        boolean one = maxW <= 0 || minH <= 0 || (maxW == minW && minH == maxH);
        RemoteViews portrait = renderer.render(kind, minW, maxH, one ? 1 : 2);
        if (one) return portrait;
        return new RemoteViews(renderer.render(kind, maxW, minH, 2), portrait);
    }
}
