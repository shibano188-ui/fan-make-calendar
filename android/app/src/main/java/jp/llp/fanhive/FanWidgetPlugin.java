package jp.llp.fanhive;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.util.Base64;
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

    /**
     * 背景の写真。アプリが縦横比を保って長辺1200px までの JPEG に縮めて、base64 で渡す（iOS と同じ口）。
     * kind があればその種類だけの写真（2026-12-20 から。getState の photos がある版だけ）
     */
    @PluginMethod
    public void setPhoto(PluginCall call) {
        String base64 = call.getString("base64");
        if (base64 == null || base64.isEmpty()) {
            call.reject("base64 is required");
            return;
        }
        try {
            new WidgetStore(getContext()).writePhoto(decode(base64), kindOf(call));
        } catch (IllegalArgumentException | IOException | OutOfMemoryError e) {
            // 壊れた画像は入れない（前の写真のまま）
            call.reject("bad image");
            return;
        }
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clearPhoto(PluginCall call) {
        String kind = kindOf(call);
        if (kind == null) new WidgetStore(getContext()).clearPhoto();
        else new WidgetStore(getContext()).clearPhoto(kind);
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    /**
     * ステッカーのボードの絵。アプリが大きさごと（S 480×480・M 1014×474・L 1014×1062）に焼いた JPEG の base64 を3枚まとめて渡す。
     * 1枚でも足りない・壊れていれば reject して、前の3枚のまま（iOS と同じ口）
     */
    @PluginMethod
    public void setBoard(PluginCall call) {
        String s = call.getString("S");
        String m = call.getString("M");
        String l = call.getString("L");
        if (s == null || s.isEmpty() || m == null || m.isEmpty() || l == null || l.isEmpty()) {
            call.reject("S, M and L are required");
            return;
        }
        try {
            new WidgetStore(getContext()).writeBoard(decode(s), decode(m), decode(l));
        } catch (IllegalArgumentException | IOException | OutOfMemoryError e) {
            call.reject("bad image");
            return;
        }
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clearBoard(PluginCall call) {
        new WidgetStore(getContext()).clearBoard();
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    /**
     * ステッカーそのもの（2026-12-20 から。getState の stickers がある版だけ）。ウィジェットが置かれた大きさに合わせて自分で並べる。
     * { ids: 貼る順, seed, top, bottom（地の色）, add: [{ id, base64（PNG） }] }。add は getState の stickers に無い物だけでよい
     */
    @PluginMethod
    public void setStickers(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) {
            call.reject("ids is required");
            return;
        }
        try {
            org.json.JSONObject conf = new org.json.JSONObject();
            conf.put("ids", ids);
            conf.put("seed", call.getInt("seed", 1));
            conf.put("top", call.getString("top", "#d9dbe0"));
            conf.put("bottom", call.getString("bottom", "#bfc3ca"));
            java.util.Map<String, byte[]> add = new java.util.HashMap<>();
            JSArray list = call.getArray("add", new JSArray());
            for (int i = 0; i < list.length(); i++) {
                org.json.JSONObject o = list.getJSONObject(i);
                add.put(o.getString("id"), decode(o.getString("base64")));
            }
            new WidgetStore(getContext()).writeStickers(conf, add);
        } catch (IllegalArgumentException | IOException | JSONException | OutOfMemoryError e) {
            call.reject("bad stickers");
            return;
        }
        WidgetUpdater.updateAll(getContext());
        call.resolve();
    }

    private static String kindOf(PluginCall call) {
        WidgetKind kind = WidgetKind.of(call.getString("kind", ""));
        return kind == null ? null : kind.id;
    }

    /** data:image/jpeg;base64, が付いていても読む */
    private static byte[] decode(String base64) {
        int comma = base64.startsWith("data:") ? base64.indexOf(',') : -1;
        return Base64.decode(base64.substring(comma + 1), Base64.DEFAULT);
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
        ret.put("hasPhoto", store.hasPhoto());
        ret.put("hasBoard", store.hasBoard());
        // 2026-12-20 から: 自分だけの写真がある種類・持っているステッカー（あることで、新しい口が使える版だと分かる）
        ret.put("photos", new JSArray(store.photoKinds()));
        ret.put("stickers", new JSArray(store.stickerIds()));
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
