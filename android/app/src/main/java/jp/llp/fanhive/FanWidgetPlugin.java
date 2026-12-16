package jp.llp.fanhive;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import jp.llp.fanhive.widget.WidgetKind;
import jp.llp.fanhive.widget.WidgetStore;
import jp.llp.fanhive.widget.WidgetUpdater;
import org.json.JSONException;

/**
 * ホーム画面ウィジェットに、♡した予定を渡す（JS 側の名前は FanWidget。iOS と同じ口）。
 * 受け取った物は端末の中だけに置き、置かれているウィジェットをその場で描き直す。
 */
@CapacitorPlugin(name = "FanWidget")
public class FanWidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("data is required");
            return;
        }
        try {
            new WidgetStore(getContext()).writeData(data);
        } catch (JSONException | IOException e) {
            call.reject("bad data: " + e.getMessage());
            return;
        }
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        WidgetStore store = new WidgetStore(getContext());
        JSArray installed = new JSArray();
        for (WidgetKind kind : WidgetKind.values()) {
            if (WidgetUpdater.ids(getContext(), kind).length > 0) installed.put(kind.id);
        }
        JSObject ret = new JSObject();
        // ウィジェットを置けない端末（Android Go の一部など）では false
        ret.put("supported", AppWidgetManager.getInstance(getContext()) != null);
        ret.put("installed", installed);
        ret.put("canPin", canPin(getContext()));
        ret.put("done", new JSArray(store.readDone()));
        call.resolve(ret);
    }

    /** ホームに置くかを聞く端末の窓を出す。置いたかどうかは分からない（getState の installed で見る） */
    @PluginMethod
    public void pin(PluginCall call) {
        WidgetKind kind = WidgetKind.of(call.getString("kind", ""));
        if (kind == null) {
            call.reject("unknown kind");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !canPin(getContext())
            || !AppWidgetManager.getInstance(getContext()).requestPinAppWidget(new ComponentName(getContext(), kind.provider), null, null)) {
            call.reject("unavailable");
            return;
        }
        call.resolve();
    }

    private static boolean canPin(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        return manager != null && manager.isRequestPinAppWidgetSupported();
    }
}
