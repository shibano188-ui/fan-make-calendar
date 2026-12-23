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
    private static final String STICKERS = "stickers";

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
    public void writePhoto(byte[] jpeg) throws IOException { writePhoto(jpeg, null); }

    /** kind があれば、その種類だけの写真（photo-<kind>.jpg）。無ければ、種類ごとの写真が無い物に敷く1枚（photo.jpg） */
    public void writePhoto(byte[] jpeg, String kind) throws IOException {
        check(jpeg);
        write(photoName(kind), jpeg);
    }

    /** kind が無ければ全部外す（前からの口） */
    public void clearPhoto() {
        synchronized (LOCK) {
            new AtomicFile(new File(dir, PHOTO)).delete();
            for (WidgetKind k : WidgetKind.values()) new AtomicFile(new File(dir, photoName(k.id))).delete();
        }
    }

    public void clearPhoto(String kind) {
        synchronized (LOCK) { new AtomicFile(new File(dir, photoName(kind))).delete(); }
    }

    public boolean hasPhoto() {
        if (new File(dir, PHOTO).isFile()) return true;
        return !photoKinds().isEmpty();
    }

    /** 自分だけの写真がある種類 */
    public List<String> photoKinds() {
        List<String> out = new ArrayList<>();
        for (WidgetKind k : WidgetKind.values()) if (new File(dir, photoName(k.id)).isFile()) out.add(k.id);
        return out;
    }

    /** 共通の1枚 */
    File photo() { return new File(dir, PHOTO); }

    /** その種類に敷く写真。自分だけの写真が無ければ共通の1枚 */
    File photo(String kind) {
        File own = new File(dir, photoName(kind));
        return own.isFile() ? own : photo();
    }

    private static String photoName(String kind) {
        return kind == null || kind.isEmpty() ? PHOTO : "photo-" + kind.replaceAll("[^a-z]", "") + ".jpg";
    }

    /** 読める画像か（長い辺 4096px まで）。読めなければ IOException */
    static void check(byte[] image) throws IOException {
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
            delete(new File(dir, STICKERS));
        }
    }

    // ── ステッカーそのもの（2026-12-20 から。ウィジェットが置かれた大きさに合わせて自分で並べる） ──

    /**
     * conf は { ids: 貼る順, seed, top, bottom（地の色 #rrggbb） }。add は新しく渡すステッカー（id → PNG）。
     * ids に無いファイルは消す。1枚でも読めなければ何も変えない
     */
    public void writeStickers(JSONObject conf, java.util.Map<String, byte[]> add) throws IOException, JSONException {
        JSONArray ids = conf.getJSONArray("ids");
        for (byte[] png : add.values()) check(png);
        synchronized (LOCK) {
            File d = new File(dir, STICKERS);
            if (!d.isDirectory() && !d.mkdirs()) throw new IOException("mkdirs");
            for (java.util.Map.Entry<String, byte[]> e : add.entrySet()) {
                try (FileOutputStream out = new FileOutputStream(new File(d, safe(e.getKey()) + ".png"))) {
                    out.write(e.getValue());
                    out.getFD().sync();
                }
            }
            java.util.Set<String> keep = new java.util.HashSet<>();
            for (int i = 0; i < ids.length(); i++) keep.add(safe(ids.getString(i)) + ".png");
            File[] files = d.listFiles();
            if (files != null) for (File f : files) if (f.getName().endsWith(".png") && !keep.contains(f.getName())) f.delete();
            AtomicFile file = new AtomicFile(new File(d, "conf.json"));
            FileOutputStream out = file.startWrite();
            try {
                out.write(conf.toString().getBytes(StandardCharsets.UTF_8));
                file.finishWrite(out);
            } catch (IOException e) {
                file.failWrite(out);
                throw e;
            }
        }
    }

    /** 持っているステッカーの id（アプリは無い物だけを渡す） */
    public List<String> stickerIds() {
        List<String> out = new ArrayList<>();
        File[] files = new File(dir, STICKERS).listFiles();
        if (files != null) for (File f : files) if (f.getName().endsWith(".png")) out.add(f.getName().substring(0, f.getName().length() - 4));
        return out;
    }

    /** ステッカーの置き場（conf.json があれば。無ければ null） */
    File stickers() {
        File d = new File(dir, STICKERS);
        return new File(d, "conf.json").isFile() ? d : null;
    }

    private static String safe(String id) { return id.replaceAll("[^A-Za-z0-9_-]", ""); }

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
