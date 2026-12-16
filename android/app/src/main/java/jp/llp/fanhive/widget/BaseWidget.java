package jp.llp.fanhive.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/** ウィジェットの受け口。中身は WidgetUpdater と WidgetRenderer */
abstract class BaseWidget extends AppWidgetProvider {

    private final WidgetKind kind;

    BaseWidget(WidgetKind kind) { this.kind = kind; }

    /** 置いたとき・端末を起動したとき・アプリを更新したとき・updatePeriodMillis ごと */
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        WidgetUpdater.update(context, kind, ids);
        WidgetClock.schedule(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        WidgetUpdater.update(context, kind, new int[] { id });
    }

    /** 最後の1つを外したとき */
    @Override
    public void onDisabled(Context context) { WidgetClock.schedule(context); }
}
