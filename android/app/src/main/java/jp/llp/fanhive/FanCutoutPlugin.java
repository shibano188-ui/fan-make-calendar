package jp.llp.fanhive;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import jp.llp.fanhive.cutout.Cutout;

/**
 * 写真からステッカーを切り抜く（JS 側の名前は FanCutout。iOS と同じ口）。端末の中だけで処理し、写真は外に出さない。
 *   available(): { ok }
 *   cut({ base64, x?, y? }): { base64, width, height } … 背景を透明にした PNG（data: は付けない）
 *   見つからなければ code NO_SUBJECT、使えない端末・部品の準備中は code UNAVAILABLE で reject
 * プラグインの無い古いアプリでは、JS 側の呼び出しが「未実装」で失敗する。
 */
@CapacitorPlugin(name = "FanCutout")
public class FanCutoutPlugin extends Plugin {

    /** 切り抜きは重いので、1つずつ裏で行う */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Cutout cutout;

    @Override
    public void load() { cutout = new Cutout(getContext()); }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
        cutout.close();
    }

    @PluginMethod
    public void available(PluginCall call) {
        worker.execute(() -> {
            JSObject ret = new JSObject();
            ret.put("ok", cutout.available());
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void cut(PluginCall call) {
        String base64 = call.getString("base64");
        if (base64 == null || base64.isEmpty()) {
            call.reject("base64 is required");
            return;
        }
        Float x = call.getFloat("x");
        Float y = call.getFloat("y");
        worker.execute(() -> {
            try {
                // data:image/jpeg;base64, が付いていても読む
                int comma = base64.startsWith("data:") ? base64.indexOf(',') : -1;
                Cutout.Result r = cutout.cut(Base64.decode(base64.substring(comma + 1), Base64.DEFAULT), x, y);
                JSObject ret = new JSObject();
                ret.put("base64", r.base64);
                ret.put("width", r.width);
                ret.put("height", r.height);
                call.resolve(ret);
            } catch (Cutout.Unavailable e) {
                call.reject("cutout is not ready on this device", "UNAVAILABLE");
            } catch (Cutout.NoSubject e) {
                call.reject("no subject", "NO_SUBJECT");
            } catch (IllegalArgumentException | IOException e) {
                call.reject("bad image");
            } catch (OutOfMemoryError e) {
                call.reject("image too large");
            } catch (RuntimeException e) {
                call.reject("cutout failed", e);
            }
        });
    }
}
