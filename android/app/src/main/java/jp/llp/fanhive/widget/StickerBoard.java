package jp.llp.fanhive.widget;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * ステッカーのボードを、置かれた大きさに合わせてウィジェット側で並べて描く（2026-12-20）。
 * 前は、アプリが小・中・大の3つの形で焼いた絵を枠いっぱいに広げていたので、形が違う大きさに広げると
 * ステッカーが大きくなって端で切れていた（柴野）。
 * 並べ方は src/lib/stickers.ts の layout・few と同じ（同じ seed なら、同じ形の枠でアプリの見本と同じ並び）。
 * 寸法はすべて dp
 */
final class StickerBoard {

    private static final int CELL = 4;
    private static final byte FREE = 0, TAKEN = 1, KEEP = 2;
    /** ステッカーの形を見る細かさ（縦横を N 等分した点） */
    private static final int N = 12;
    /** これ以下の枚数は、空いている所の真ん中に大きく置く */
    private static final int FEW = 3;

    static final class Sticker {
        final Bitmap image;
        /** 透けていない所の点（-0.5〜0.5） */
        final float[][] shape;
        final float ratio;

        Sticker(Bitmap image) {
            this.image = image;
            this.ratio = (float) image.getWidth() / image.getHeight();
            Bitmap small = Bitmap.createScaledBitmap(image, N, N, true);
            List<float[]> pts = new ArrayList<>();
            for (int k = 0; k < N * N; k++) {
                if (Color.alpha(small.getPixel(k % N, k / N)) > 110) pts.add(new float[] { (k % N + 0.5f) / N - 0.5f, (k / N + 0.5f) / N - 0.5f });
            }
            if (small != image) small.recycle();
            this.shape = pts.toArray(new float[0][]);
        }
    }

    static final class Placed {
        final Sticker s;
        final float x, y, w, h, a;

        Placed(Sticker s, float x, float y, float w, float h, float a) {
            this.s = s;
            this.x = x;
            this.y = y;
            this.w = w;
            this.h = h;
            this.a = a;
        }
    }

    /** 貼る順のステッカーと、地の色・並べ方の種 */
    final List<Sticker> stickers;
    final int top, bottom;
    final int seed;

    private StickerBoard(List<Sticker> stickers, int top, int bottom, int seed) {
        this.stickers = stickers;
        this.top = top;
        this.bottom = bottom;
        this.seed = seed;
    }

    /** 置き場（WidgetStore.stickers）から読む。1枚も無い・読めなければ null */
    static StickerBoard read(File dir) {
        if (dir == null) return null;
        try {
            File conf = new File(dir, "conf.json");
            byte[] bytes = new byte[(int) conf.length()];
            try (java.io.FileInputStream in = new java.io.FileInputStream(conf)) {
                int off = 0;
                for (int n; off < bytes.length && (n = in.read(bytes, off, bytes.length - off)) > 0; ) off += n;
            }
            JSONObject o = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            JSONArray ids = o.getJSONArray("ids");
            List<Sticker> list = new ArrayList<>();
            for (int i = 0; i < ids.length(); i++) {
                File f = new File(dir, ids.getString(i).replaceAll("[^A-Za-z0-9_-]", "") + ".png");
                Bitmap b = f.isFile() ? BitmapFactory.decodeFile(f.getPath()) : null;
                if (b != null) list.add(new Sticker(b));
            }
            if (list.isEmpty()) return null;
            return new StickerBoard(list, Color.parseColor(o.optString("top", "#d9dbe0")), Color.parseColor(o.optString("bottom", "#bfc3ca")), o.optInt("seed", 1));
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    void recycle() { for (Sticker s : stickers) s.image.recycle(); }

    // ── 並べる ──

    /** stickers.ts の random と同じ数の並び */
    private static final class Random {
        private int seed;

        Random(int seed) { this.seed = seed; }

        float next() {
            seed += 0x6D2B79F5;
            int t = (seed ^ (seed >>> 15)) * (1 | seed);
            t = (t + ((t ^ (t >>> 7)) * (61 | t))) ^ t;
            return (float) (((t ^ (t >>> 14)) & 0xffffffffL) / 4294967296.0);
        }
    }

    /**
     * w×h の枠に、plate（札。無ければ null）をよけて並べる。size は小・中・大のどれの形か（並べ方の種と、貼る枚数の上限）。
     * 枚数の上限は stickers.ts の BOARDS と同じ（小 6・中 12・大 20）
     */
    List<Placed> layout(float w, float h, RectF plate, WidgetPlan.Board size, boolean plan) {
        int gw = (int) Math.ceil(w / CELL), gh = (int) Math.ceil(h / CELL);
        byte[] grid = new byte[gw * gh];
        Random rnd = new Random(seed * 97 + size.name().charAt(0) + (plan ? 5 : 0));
        int free = 0;
        for (int y = 0; y < gh; y++) {
            for (int x = 0; x < gw; x++) {
                float X = x * CELL, Y = y * CELL;
                boolean keep = plate != null && X > plate.left + 5 && X < plate.right - 5 && Y > plate.top + 5 && Y < plate.bottom - 5;
                if (keep) grid[y * gw + x] = KEEP;
                else free++;
            }
        }
        int max = size == WidgetPlan.Board.S ? 6 : size == WidgetPlan.Board.M ? 12 : 20;
        List<Sticker> use = stickers.subList(Math.max(0, stickers.size() - max), stickers.size());
        if (use.isEmpty()) return Collections.emptyList();
        if (use.size() <= FEW) return few(use, w, h, grid, gw, gh, rnd);

        float base = (float) Math.sqrt(free * CELL * CELL * 1.3 / use.size());
        float most = Math.min(w, h) * 0.62f;
        float[] steps = { 1.25f, 1.1f, 1, 1, 0.92f, 0.85f, 0.8f };
        List<Object[]> order = new ArrayList<>();
        for (int i = 0; i < use.size(); i++) order.add(new Object[] { use.get(i), steps[i % steps.length] * (0.95f + rnd.next() * 0.1f) });
        Collections.sort(order, (a, b) -> Float.compare((float) b[1], (float) a[1]));
        List<Placed> out = new ArrayList<>();
        for (Object[] o : order) {
            Sticker s = (Sticker) o[0];
            float k = (float) o[1];
            float[][] pts = s.shape;
            float r = s.ratio;
            if (pts.length == 0) continue;
            float[] best = null;
            for (float shrink = 1; shrink > 0.5f; shrink *= 0.8f) {
                float side = Math.min(base * k * shrink, most), sw = side * (float) Math.sqrt(r), sh = side / (float) Math.sqrt(r);
                for (int q = 0; q < 260; q++) {
                    float x = rnd.next() * w, y = rnd.next() * h;
                    float a = (float) ((rnd.next() - 0.5) * (r > 1.6f ? 16 : 28) * Math.PI / 180);
                    float co = (float) Math.cos(a), si = (float) Math.sin(a);
                    int f = 0, over = 0, hidden = 0, cut = 0;
                    for (float[] p : pts) {
                        int X = (int) Math.floor((x + p[0] * sw * co - p[1] * sh * si) / CELL), Y = (int) Math.floor((y + p[0] * sw * si + p[1] * sh * co) / CELL);
                        if (X < 0 || Y < 0 || X >= gw || Y >= gh) cut++;
                        else {
                            byte c = grid[Y * gw + X];
                            if (c == FREE) f++;
                            else if (c == TAKEN) over++;
                            else hidden++;
                        }
                    }
                    // 重なり・札の下に隠れる・はみ出すのは、少しなら構わないが損とする
                    float score = (f - over * 1.5f - hidden * 2.4f - cut * 0.9f) / pts.length * (float) Math.sqrt(shrink);
                    if (best == null || score > best[5]) best = new float[] { x, y, sw, sh, a, score };
                }
                if (best != null && best[5] > 0.5f) break;
            }
            if (best == null || best[5] < 0.06f) continue;
            float x = best[0], y = best[1], sw = best[2], sh = best[3], a = best[4];
            float co = (float) Math.cos(a), si = (float) Math.sin(a), e = 0.5f / N;
            for (float[] p : pts) {
                for (float du : new float[] { -e, 0, e }) {
                    for (float dv : new float[] { -e, 0, e }) {
                        int X = (int) Math.floor((x + (p[0] + du) * sw * co - (p[1] + dv) * sh * si) / CELL);
                        int Y = (int) Math.floor((y + (p[0] + du) * sw * si + (p[1] + dv) * sh * co) / CELL);
                        if (X >= 0 && Y >= 0 && X < gw && Y < gh && grid[Y * gw + X] == FREE) grid[Y * gw + X] = TAKEN;
                    }
                }
            }
            out.add(new Placed(s, x, y, sw, sh, a));
        }
        return out;
    }

    /**
     * 札をよけた空きから長方形を探し、何列に分けるか（1列〜n列）も選んで、1枚ずつ升の真ん中に置く（stickers.ts の few）。
     * 長方形と列の数は「ステッカーがいちばん大きく入る」もの
     */
    private static List<Placed> few(List<Sticker> use, float W, float H, byte[] grid, int gw, int gh, Random rnd) {
        int n = use.size();
        float pad = 6, most = Math.min(W, H) * 0.78f;
        int[] up = new int[gw];
        float[] best = null; // { x, y, w, h, sum, cols }
        for (int y = 0; y < gh; y++) {
            for (int x = 0; x < gw; x++) up[x] = grid[y * gw + x] == FREE ? up[x] + 1 : 0;
            for (int x = 0; x < gw; x++) {
                int h = up[x];
                for (int r = x; r < gw && h > 0; r++) {
                    h = Math.min(h, up[r]);
                    if (h == 0) break;
                    float X = x * CELL, Y = (y - h + 1) * CELL, RW = Math.min(W, (r + 1) * CELL) - X, RH = Math.min(H, (y + 1) * CELL) - Y;
                    float[] f = fit(use, RW, RH, pad, most);
                    // 大きさが同じくらいなら広い長方形
                    if (best == null || f[0] > best[4] * 1.01f || (f[0] > best[4] * 0.99f && RW * RH > best[2] * best[3])) {
                        best = new float[] { X, Y, RW, RH, f[0], f[1] };
                    }
                }
            }
        }
        if (best == null) return Collections.emptyList();
        int cols = (int) best[5], rows = (n + cols - 1) / cols;
        float cw = best[2] / cols, ch = best[3] / rows;
        List<Placed> out = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            Sticker st = use.get(i);
            float[] size = fitOne(st, cw, ch, pad, most);
            float a = (float) ((rnd.next() - 0.5) * 8 * Math.PI / 180);
            // 最後の段が埋まらないときは、その段を真ん中に寄せる
            int row = i / cols, inRow = row == rows - 1 ? n - row * cols : cols, col = i % cols;
            float left = best[0] + (best[2] - inRow * cw) / 2;
            // 少し傾けるぶん、はみ出さないように縮める
            float k = 1 / (Math.abs((float) Math.cos(a)) + Math.abs((float) Math.sin(a)) * Math.max(size[0] / size[1], size[1] / size[0]));
            out.add(new Placed(st, left + cw * (col + 0.5f), best[1] + ch * (row + 0.5f), size[0] * k, size[1] * k, a));
        }
        return out;
    }

    /** w×h を 1〜n 列に分けたうち、ステッカーの大きさの合計がいちばん大きい物 { 合計, 列の数 } */
    private static float[] fit(List<Sticker> use, float w, float h, float pad, float most) {
        int n = use.size();
        float[] best = null;
        for (int cols = 1; cols <= n; cols++) {
            int rows = (n + cols - 1) / cols;
            float cw = w / cols, ch = h / rows, sum = 0;
            for (Sticker st : use) {
                float[] s = fitOne(st, cw, ch, pad, most);
                sum += s[0] * s[1];
            }
            if (best == null || sum > best[0] * 1.001f) best = new float[] { sum, cols };
        }
        return best;
    }

    private static float[] fitOne(Sticker st, float cw, float ch, float pad, float most) {
        float r = st.ratio, iw = Math.max(1, cw - pad * 2), ih = Math.max(1, ch - pad * 2);
        float sw = Math.min(iw, ih * r), sh = sw / r;
        float k = Math.min(1, most / Math.max(sw, sh));
        return new float[] { sw * k, sh * k };
    }

    // ── 描く ──

    /** 地とステッカーを w×h（dp）の絵にする。scale は 1dp あたりの画素。角はまだ丸めない */
    Bitmap draw(List<Placed> placed, float w, float h, float scale) {
        int bw = Math.max(1, Math.round(w * scale)), bh = Math.max(1, Math.round(h * scale));
        Bitmap out = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        Paint bg = new Paint();
        bg.setShader(new LinearGradient(0, 0, bw, bh, top, bottom, Shader.TileMode.CLAMP));
        c.drawRect(0, 0, bw, bh, bg);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        // 貼ってある紙の厚みぶんの影
        p.setShadowLayer(1.6f * scale, 0, 0.9f * scale, Color.argb(87, 0, 0, 0));
        for (Placed s : placed) {
            c.save();
            c.translate(s.x * scale, s.y * scale);
            c.rotate((float) Math.toDegrees(s.a));
            c.drawBitmap(s.s.image, null, new RectF(-s.w / 2 * scale, -s.h / 2 * scale, s.w / 2 * scale, s.h / 2 * scale), p);
            c.restore();
        }
        return out;
    }
}
