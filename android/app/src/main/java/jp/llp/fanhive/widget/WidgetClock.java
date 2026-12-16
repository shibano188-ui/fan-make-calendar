package jp.llp.fanhive.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 0時すぎ・予定の時刻・その1時間前に描き直す。
 * 正確な目覚ましの許可は使わない（setWindow で、遅くとも10分以内。端末が深く眠っている間は、起きたとき）。
 * 端末の時計や時間帯を変えたときも、ここで受けて描き直す。
 */
public class WidgetClock extends BroadcastReceiver {

    private static final String ACTION_TICK = "jp.llp.fanhive.widget.TICK";
    /** Android 12 以降で許される、いちばん狭い幅 */
    private static final long WINDOW = 10 * 60_000L;

    @Override
    public void onReceive(Context context, Intent intent) { WidgetUpdater.updateAll(context); }

    static void schedule(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent tick = PendingIntent.getBroadcast(context, 0, new Intent(context, WidgetClock.class).setAction(ACTION_TICK),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (!WidgetUpdater.anyInstalled(context)) {
            alarms.cancel(tick);
            return;
        }
        alarms.setWindow(AlarmManager.RTC_WAKEUP, WidgetRenderer.now(context).nextChange(), WINDOW, tick);
    }
}
