package jp.llp.fanhive.cutout;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import androidx.exifinterface.media.ExifInterface;
import android.util.Base64;
import com.google.android.gms.common.moduleinstall.ModuleInstall;
import com.google.android.gms.common.moduleinstall.ModuleInstallClient;
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.MlKitException;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.segmentation.subject.Subject;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentationResult;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenter;
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.FloatBuffer;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutionException;

/**
 * 写真から物を切り抜く（ML Kit の Subject Segmentation。端末の中だけで処理し、写真は外に出さない）。
 * 切り抜きの部品は Google Play 開発者サービスが後から入れる。入っていない間は Unavailable を投げ、入れる要求を出す。
 * 重い処理なので、メインスレッドでは呼ばない（Tasks.await を使う）。
 */
public final class Cutout {

    /** 切り抜きに渡す写真の長い辺（px）。これより大きい写真は縮める */
    private static final int MAX_INPUT = 2048;
    /** 返す画像の長い辺（px） */
    public static final int MAX_OUTPUT = 768;
    /** 押した場所の近くで物を探す幅（写真の長い辺に対して） */
    private static final float NEAR = 0.03f;

    /** 部品の準備中・使えない端末 */
    public static final class Unavailable extends Exception {
        Unavailable(String message) { super(message); }
    }

    /** 写真の中に物が見つからない */
    public static final class NoSubject extends Exception {
        NoSubject() { super("no subject"); }
    }

    public static final class Result {
        public final String base64;
        public final int width;
        public final int height;

        Result(String base64, int width, int height) {
            this.base64 = base64;
            this.width = width;
            this.height = height;
        }
    }

    private static boolean installRequested;

    private final Context context;
    /** 写っている物すべての重なり（x・y が無いとき） */
    private SubjectSegmenter all;
    /** 物ごとの形（x・y があるとき） */
    private SubjectSegmenter each;

    public Cutout(Context context) { this.context = context.getApplicationContext(); }

    // 2つの頼み方を1つの部品にまとめると、部品の中（GPU の処理）で落ちる（2026-12-20 Android 17 の実機で毎回。
    // どちらか一方だけなら落ちない）。だから部品を分けて、要る方だけ呼ぶ
    private synchronized SubjectSegmenter all() {
        if (all == null) all = SubjectSegmentation.getClient(new SubjectSegmenterOptions.Builder().enableForegroundConfidenceMask().build());
        return all;
    }

    private synchronized SubjectSegmenter each() {
        if (each == null) {
            each = SubjectSegmentation.getClient(new SubjectSegmenterOptions.Builder()
                .enableMultipleSubjects(new SubjectSegmenterOptions.SubjectResultOptions.Builder().enableConfidenceMask().build())
                .build());
        }
        return each;
    }

    public synchronized void close() {
        if (all != null) all.close();
        if (each != null) each.close();
        all = null;
        each = null;
    }

    /** 部品が入っていて使えるか。入っていなければ入れる要求を出して false。Play 開発者サービスの無い端末も false */
    public boolean available() {
        try {
            ModuleInstallClient client = ModuleInstall.getClient(context);
            if (Tasks.await(client.areModulesAvailable(each())).areModulesAvailable()) return true;
            requestInstall(client);
            return false;
        } catch (ExecutionException | InterruptedException | RuntimeException e) {
            return false;
        }
    }

    /** 部品を入れる要求（入れるのは Play 開発者サービス。アプリを開いている間に1回だけ出す） */
    private synchronized void requestInstall(ModuleInstallClient client) {
        if (installRequested) return;
        installRequested = true;
        client.installModules(ModuleInstallRequest.newBuilder().addApi(each()).build())
            .addOnFailureListener(e -> {
                synchronized (Cutout.this) { installRequested = false; }
            });
    }

    /**
     * 背景を透明にした PNG。中身ぎりぎりで切り、長い辺 MAX_OUTPUT まで。白いふちは付けない。
     * x・y（0〜1、左上が原点。向きを直した後の写真で）を渡せば、その場所にある物だけ。null なら写っている主な物すべて
     */
    public Result cut(byte[] image, Float x, Float y) throws IOException, Unavailable, NoSubject {
        if (!available()) throw new Unavailable("module not installed");
        Bitmap photo = decode(image);
        boolean one = x != null && y != null;
        try {
            SubjectSegmentationResult result;
            try {
                result = Tasks.await((one ? each() : all()).process(InputImage.fromBitmap(photo, 0)));
            } catch (ExecutionException e) {
                if (e.getCause() instanceof MlKitException && ((MlKitException) e.getCause()).getErrorCode() == MlKitException.UNAVAILABLE) {
                    requestInstall(ModuleInstall.getClient(context));
                    throw new Unavailable("module not ready");
                }
                throw new IOException("segmentation failed", e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("interrupted", e);
            }
            return png(one ? one(photo, result.getSubjects(), x, y) : all(photo, result.getForegroundConfidenceMask()));
        } finally {
            photo.recycle();
        }
    }

    private static Result png(Bitmap out) {
        ByteArrayOutputStream png = new ByteArrayOutputStream();
        out.compress(Bitmap.CompressFormat.PNG, 100, png);
        Result r = new Result(Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP), out.getWidth(), out.getHeight());
        out.recycle();
        return r;
    }

    /**
     * 試すとき用（debug の WidgetTestActivity）。切り抜きの部品の代わりに、写真の中央の楕円を「物」として、
     * 向きを直す・中身ぎりぎりで切る・縮める・PNG にするところを同じ道筋で通す
     */
    public static Result cutCenterForTest(byte[] image) throws IOException, NoSubject {
        Bitmap photo = decode(image);
        try {
            int w = photo.getWidth();
            int h = photo.getHeight();
            FloatBuffer mask = FloatBuffer.allocate(w * h);
            for (int y = 0; y < h; y++) {
                for (int x = 0; x < w; x++) {
                    float dx = (x - w * 0.5f) / (w * 0.3f);
                    float dy = (y - h * 0.45f) / (h * 0.4f);
                    mask.put(y * w + x, Math.max(0, Math.min(1, (1.1f - (float) Math.sqrt(dx * dx + dy * dy)) * 5)));
                }
            }
            return png(cut(photo, mask, 0, 0, w, h));
        } finally {
            photo.recycle();
        }
    }

    // ── 写真を読む ──

    /** 写真の向き（Exif）を直し、長い辺 MAX_INPUT までに縮める */
    static Bitmap decode(byte[] image) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(image, 0, image.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw new IOException("bad image");
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        // まず 2 の累乗で粗く縮めて読む（大きな写真でメモリを使い切らないように）
        options.inSampleSize = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / (options.inSampleSize * 2) >= MAX_INPUT) options.inSampleSize *= 2;
        Bitmap raw = BitmapFactory.decodeByteArray(image, 0, image.length, options);
        if (raw == null) throw new IOException("bad image");

        Matrix m = orientation(image);
        float scale = Math.min(1f, (float) MAX_INPUT / Math.max(raw.getWidth(), raw.getHeight()));
        m.postScale(scale, scale);
        Bitmap out = Bitmap.createBitmap(raw, 0, 0, raw.getWidth(), raw.getHeight(), m, true);
        if (out != raw) raw.recycle();
        if (out.getConfig() != Bitmap.Config.ARGB_8888) {
            Bitmap copy = out.copy(Bitmap.Config.ARGB_8888, false);
            out.recycle();
            out = copy;
        }
        return out;
    }

    private static Matrix orientation(byte[] image) {
        Matrix m = new Matrix();
        int o;
        try {
            o = new ExifInterface(new ByteArrayInputStream(image)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        } catch (IOException | RuntimeException e) {
            return m;
        }
        switch (o) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: m.setScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_180: m.setRotate(180); break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL: m.setScale(1, -1); break;
            case ExifInterface.ORIENTATION_TRANSPOSE: m.setRotate(90); m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_90: m.setRotate(90); break;
            case ExifInterface.ORIENTATION_TRANSVERSE: m.setRotate(-90); m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_270: m.setRotate(-90); break;
            default: break;
        }
        return m;
    }

    // ── 切り抜く ──

    /** 写っている主な物すべて */
    private static Bitmap all(Bitmap photo, FloatBuffer mask) throws NoSubject {
        if (mask == null) throw new NoSubject();
        return cut(photo, mask, 0, 0, photo.getWidth(), photo.getHeight());
    }

    /** x・y の場所（無ければその近く）にある物だけ。いちばん確かな物を選ぶ */
    private static Bitmap one(Bitmap photo, List<Subject> subjects, float x, float y) throws NoSubject {
        int w = photo.getWidth();
        int h = photo.getHeight();
        int px = Math.round(clamp(x) * (w - 1));
        int py = Math.round(clamp(y) * (h - 1));
        int near = Math.max(2, Math.round(Math.max(w, h) * NEAR));
        Subject best = null;
        float bestScore = 0.5f;
        for (Subject s : subjects == null ? Collections.<Subject>emptyList() : subjects) {
            FloatBuffer mask = s.getConfidenceMask();
            if (mask == null) continue;
            int sx = s.getStartX();
            int sy = s.getStartY();
            int sw = s.getWidth();
            int sh = s.getHeight();
            // 押した所そのものを先に見て、外れていれば近く（near の中を 2px おき）を見る
            float score = at(mask, sw, sh, px - sx, py - sy);
            if (score < 0.5f) {
                for (int dy = -near; dy <= near; dy += 2) {
                    for (int dx = -near; dx <= near; dx += 2) {
                        if (dx * dx + dy * dy > near * near) continue;
                        score = Math.max(score, at(mask, sw, sh, px + dx - sx, py + dy - sy) * 0.95f);
                    }
                }
            }
            if (score >= bestScore) {
                bestScore = score;
                best = s;
            }
        }
        if (best == null) throw new NoSubject();
        return cut(photo, best.getConfidenceMask(), best.getStartX(), best.getStartY(), best.getWidth(), best.getHeight());
    }

    private static float at(FloatBuffer mask, int w, int h, int x, int y) {
        return x < 0 || y < 0 || x >= w || y >= h ? 0 : mask.get(y * w + x);
    }

    /** 確からしさ → 不透明さ。境目は少しぼかす */
    private static int alpha(float confidence) {
        return Math.round(Math.max(0, Math.min(1, (confidence - 0.3f) / 0.4f)) * 255);
    }

    /** mask（写真の left・top から w×h）を透明度にして、中身ぎりぎりで切り、長い辺 MAX_OUTPUT まで縮める */
    private static Bitmap cut(Bitmap photo, FloatBuffer mask, int left, int top, int w, int h) throws NoSubject {
        int minX = w, minY = h, maxX = -1, maxY = -1;
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                if (alpha(mask.get(y * w + x)) < 8) continue;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
        int cw = maxX - minX + 1;
        int ch = maxY - minY + 1;
        // 見つからない・小さすぎる（点のような物）
        if (maxX < 0 || cw * ch < 64) throw new NoSubject();

        int[] pixels = new int[cw * ch];
        photo.getPixels(pixels, 0, cw, left + minX, top + minY, cw, ch);
        for (int y = 0; y < ch; y++) {
            for (int x = 0; x < cw; x++) {
                int i = y * cw + x;
                int a = alpha(mask.get((minY + y) * w + minX + x));
                pixels[i] = (pixels[i] & 0x00FFFFFF) | (a << 24);
            }
        }
        Bitmap out = Bitmap.createBitmap(pixels, cw, ch, Bitmap.Config.ARGB_8888);
        float scale = Math.min(1f, (float) MAX_OUTPUT / Math.max(cw, ch));
        if (scale >= 1f) return out;
        Bitmap small = Bitmap.createScaledBitmap(out, Math.max(1, Math.round(cw * scale)), Math.max(1, Math.round(ch * scale)), true);
        out.recycle();
        return small;
    }

    private static float clamp(float v) { return Math.max(0, Math.min(1, v)); }
}
