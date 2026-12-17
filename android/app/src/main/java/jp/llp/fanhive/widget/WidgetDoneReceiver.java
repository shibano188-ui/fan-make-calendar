package jp.llp.fanhive.widget;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import java.io.IOException;

/** 締切の丸を押したとき。アプリを開かずに「済」を切り替える */
public class WidgetDoneReceiver extends BroadcastReceiver {

    static PendingIntent intent(Context context, String id) {
        // data が違えば別の PendingIntent になる（行ごとに分けるため）
        Intent intent = new Intent(context, WidgetDoneReceiver.class).setData(Uri.fromParts("fanwidget-done", id, null));
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getData() == null ? null : intent.getData().getSchemeSpecificPart();
        if (id == null) return;
        try {
            new WidgetStore(context).toggleDone(id);
        } catch (IOException e) {
            Log.w("FanWidget", "done", e);
        }
        WidgetUpdater.updateAll(context);
    }
}
