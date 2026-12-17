package jp.llp.fanhive.widget;

import android.content.Context;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** アプリから受け取った予定と済の印。端末の中だけに置く（クラウドのバックアップにも入れない） */
public final class WidgetStore {

    /** 終わった予定の id が溜まり続けないように、新しい 200 件だけ覚える */
    private static final int DONE_MAX = 200;
    private static final Object LOCK = new Object();

    private final File dir;

    public WidgetStore(Context context) { dir = new File(context.getNoBackupFilesDir(), "widget"); }

    // ── 予定 ──

    public void writeData(String json) throws JSONException, IOException {
        new JSONObject(json); // 読めない物は入れない（前の予定のまま）
        write("data.json", json.getBytes(StandardCharsets.UTF_8));
    }

    String readData() { return read("data.json"); }

    // ── 済 ──

    public List<String> readDone() {
        List<String> out = new ArrayList<>();
        String json = read("done.json");
        try {
            JSONArray a = new JSONArray(json == null ? "[]" : json);
            for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        } catch (JSONException e) { /* 読めなければ、済なしから始める */ }
        return out;
    }

    public void toggleDone(String id) throws IOException {
        synchronized (LOCK) {
            List<String> done = readDone();
            if (!done.remove(id)) done.add(id);
            List<String> kept = done.subList(Math.max(0, done.size() - DONE_MAX), done.size());
            write("done.json", new JSONArray(kept).toString().getBytes(StandardCharsets.UTF_8));
        }
    }

    // ── ファイル ──

    private void write(String name, byte[] bytes) throws IOException {
        synchronized (LOCK) {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdirs");
            AtomicFile file = new AtomicFile(new File(dir, name));
            FileOutputStream out = file.startWrite();
            try {
                out.write(bytes);
                file.finishWrite(out);
            } catch (IOException e) {
                file.failWrite(out);
                throw e;
            }
        }
    }

    private String read(String name) {
        synchronized (LOCK) {
            try {
                return new String(new AtomicFile(new File(dir, name)).readFully(), StandardCharsets.UTF_8);
            } catch (IOException e) {
                return null;
            }
        }
    }
}
