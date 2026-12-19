package jp.llp.fanhive.widget;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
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

    private static final String PHOTO = "photo.jpg";
    /** ボードの絵の置き場。3枚をまとめて入れ替える（new に書いてから、名前を付け替える） */
    private static final String BOARD = "board";
    private static final String BOARD_NEW = "board.new";
    private static final String BOARD_OLD = "board.old";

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

    // ── 背景の写真 ──

    /** アプリが縮めて渡す JPEG（長辺1200px まで）。読めない画像は入れない（前の写真のまま） */
    public void writePhoto(byte[] jpeg) throws IOException {
        check(jpeg);
        write(PHOTO, jpeg);
    }

    public void clearPhoto() {
        synchronized (LOCK) { new AtomicFile(new File(dir, PHOTO)).delete(); }
    }

    public boolean hasPhoto() { return photo().isFile(); }

    File photo() { return new File(dir, PHOTO); }

    /** 読める画像か（長い辺 4096px まで）。読めなければ IOException */
    private static void check(byte[] image) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(image, 0, image.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth > 4096 || bounds.outHeight > 4096) throw new IOException("bad image");
        Bitmap test = BitmapFactory.decodeByteArray(image, 0, image.length);
        if (test == null) throw new IOException("bad image");
        test.recycle();
    }

    // ── ステッカーのボードの絵 ──

    /**
     * アプリが大きさごとに焼いた JPEG を3枚まとめて入れる。1枚でも読めなければ何も変えない（前の3枚のまま）。
     * 途中で止まっても、前の3枚か新しい3枚のどちらかが残る（board か board.old）
     */
    public void writeBoard(byte[] s, byte[] m, byte[] l) throws IOException {
        check(s);
        check(m);
        check(l);
        synchronized (LOCK) {
            File next = new File(dir, BOARD_NEW);
            File cur = new File(dir, BOARD);
            File old = new File(dir, BOARD_OLD);
            delete(next);
            if (!next.mkdirs()) throw new IOException("mkdirs");
            String[] names = { "S.jpg", "M.jpg", "L.jpg" };
            byte[][] images = { s, m, l };
            for (int i = 0; i < 3; i++) {
                try (FileOutputStream out = new FileOutputStream(new File(next, names[i]))) {
                    out.write(images[i]);
                    out.getFD().sync();
                }
            }
            if (cur.isDirectory()) {
                delete(old);
                if (!cur.renameTo(old)) throw new IOException("rename");
            }
            if (!next.renameTo(cur)) throw new IOException("rename");
            delete(old);
        }
    }

    public void clearBoard() {
        synchronized (LOCK) {
            delete(new File(dir, BOARD));
            delete(new File(dir, BOARD_OLD));
            delete(new File(dir, BOARD_NEW));
        }
    }

    public boolean hasBoard() { return board() != null; }

    /** 3枚がそろっている置き場（無ければ null） */
    File board() {
        synchronized (LOCK) {
            for (String name : new String[] { BOARD, BOARD_OLD }) {
                File d = new File(dir, name);
                if (new File(d, "S.jpg").isFile() && new File(d, "M.jpg").isFile() && new File(d, "L.jpg").isFile()) return d;
            }
            return null;
        }
    }

    private static void delete(File d) {
        File[] files = d.listFiles();
        if (files != null) for (File f : files) f.delete();
        d.delete();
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
