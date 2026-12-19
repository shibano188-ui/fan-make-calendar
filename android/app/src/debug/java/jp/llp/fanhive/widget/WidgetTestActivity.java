package jp.llp.fanhive.widget;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.TimeZone;
import jp.llp.fanhive.cutout.Cutout;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * debug ビルドだけの、ウィジェットを試す画面。WebView を通さずに、予定を入れて見る。
 * ファイルは run-as でアプリの files/ に置いてから呼ぶ。
 *   adb shell am start -n jp.llp.fanhive.debug/jp.llp.fanhive.widget.WidgetTestActivity
 *     --es data data.json        予定を入れる（アプリの update と同じ）
 *     --es pin next              ホームに置く窓を出す
 *     --es photo photo.jpg       背景の写真を入れる（アプリの setPhoto と同じ）
 *     --es board board_silver    ステッカーのボードの絵を入れる（files/ の中のフォルダーの S.jpg・M.jpg・L.jpg。アプリの setBoard と同じ）
 *     --es sheet sheet.json      [{label,kind,w,h,now,data,done,photo,board}] を並べて描く（photo は files/ の画像の名前。data の photo に kind を入れる。
 *                                board は files/ の中のフォルダーの名前。stickers は conf.json と <id>.png のフォルダーの名前＝setStickers と同じ）
 *     --es cutout photo.jpg [--es xy 0.5,0.4] [--ez fake true]
 *                                写真を切り抜いて（FanCutout と同じ処理）、市松模様の上に出す。結果は files/cutout.png とログ（FanCutout）。
 *                                fake は部品の代わりに中央の楕円で切る（部品を入れられない端末で、向き・切り方・縮め方だけ見る）
 */
public class WidgetTestActivity extends Activity {

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            WidgetStore store = new WidgetStore(this);
            String data = getIntent().getStringExtra("data");
            if (data != null) store.writeData(text(data));
            String photo = getIntent().getStringExtra("photo");
            if (photo != null) store.writePhoto(bytes(photo));
            String board = getIntent().getStringExtra("board");
            if (board != null) store.writeBoard(bytes(board + "/S.jpg"), bytes(board + "/M.jpg"), bytes(board + "/L.jpg"));
            WidgetUpdater.updateAll(this);
            WidgetKind pin = WidgetKind.of(getIntent().getStringExtra("pin"));
            if (pin != null) AppWidgetManager.getInstance(this).requestPinAppWidget(new ComponentName(this, pin.provider), null, null);
            String sheet = getIntent().getStringExtra("sheet");
            String cutout = getIntent().getStringExtra("cutout");
            if (sheet != null) sheet(new JSONArray(text(sheet)));
            else if (cutout != null) cutout(cutout, getIntent().getStringExtra("xy"), getIntent().getBooleanExtra("fake", false));
            else if (pin == null) finish();
        } catch (Exception e) {
            Log.e("FanWidget", "test", e);
            finish();
        }
    }

    private void cutout(String name, String xy, boolean fake) throws Exception {
        byte[] photo = bytes(name);
        Float x = xy == null ? null : Float.parseFloat(xy.split(",")[0]);
        Float y = xy == null ? null : Float.parseFloat(xy.split(",")[1]);
        TextView status = new TextView(this);
        status.setText("cutting " + name + (xy == null ? "" : " at " + xy));
        status.setTextColor(0xff000000);
        FrameLayout root = new FrameLayout(this);
        root.setBackground(checker());
        root.addView(status);
        setContentView(root);
        new Thread(() -> {
            String result;
            android.graphics.Bitmap image = null;
            Cutout cut = new Cutout(this);
            long start = android.os.SystemClock.elapsedRealtime();
            try {
                Cutout.Result r = fake ? Cutout.cutCenterForTest(photo) : cut.cut(photo, x, y);
                byte[] png = android.util.Base64.decode(r.base64, android.util.Base64.DEFAULT);
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(new File(getFilesDir(), "cutout.png"))) { out.write(png); }
                image = android.graphics.BitmapFactory.decodeByteArray(png, 0, png.length);
                result = "ok " + r.width + "x" + r.height + " png " + png.length + "B";
            } catch (Cutout.Unavailable e) {
                result = "UNAVAILABLE " + e.getMessage();
            } catch (Cutout.NoSubject e) {
                result = "NO_SUBJECT";
            } catch (Exception e) {
                result = "error " + e;
            } finally {
                cut.close();
            }
            String line = name + (xy == null ? "" : " at " + xy) + (fake ? " fake" : "") + ": " + result + " (" + (android.os.SystemClock.elapsedRealtime() - start) + "ms)";
            Log.i("FanCutout", line);
            android.graphics.Bitmap shown = image;
            runOnUiThread(() -> {
                status.setText(line);
                if (shown == null) return;
                android.widget.ImageView view = new android.widget.ImageView(this);
                view.setImageBitmap(shown);
                view.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
                root.addView(view, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            });
        }).start();
    }

    /** 透けている所が分かる市松模様 */
    private android.graphics.drawable.Drawable checker() {
        int n = (int) (12 * getResources().getDisplayMetrics().density);
        android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(n * 2, n * 2, android.graphics.Bitmap.Config.ARGB_8888);
        b.eraseColor(0xffffffff);
        android.graphics.Canvas c = new android.graphics.Canvas(b);
        android.graphics.Paint p = new android.graphics.Paint();
        p.setColor(0xffd0d0d0);
        c.drawRect(0, 0, n, n, p);
        c.drawRect(n, n, n * 2, n * 2, p);
        android.graphics.drawable.BitmapDrawable d = new android.graphics.drawable.BitmapDrawable(getResources(), b);
        d.setTileModeXY(android.graphics.Shader.TileMode.REPEAT, android.graphics.Shader.TileMode.REPEAT);
        return d;
    }

    private String text(String name) throws Exception {
        return new String(bytes(name), "UTF-8");
    }

    /** files/ の中の物（minSdk 24 なので java.nio.file は使わない） */
    private byte[] bytes(String name) throws Exception {
        try (FileInputStream in = new FileInputStream(new File(getFilesDir(), name)); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private void sheet(JSONArray cells) throws Exception {
        boolean night = (getResources().getConfiguration().uiMode & 0x30) == 0x20;
        float density = getResources().getDisplayMetrics().density;
        FrameLayout wall = new FrameLayout(this);
        wall.setBackgroundColor(night ? 0xff22252c : 0xffdfe1e6);
        int gap = (int) (12 * density), x = gap, y = gap * 4, line = 0;
        int screen = getResources().getDisplayMetrics().widthPixels;
        for (int i = 0; i < cells.length(); i++) {
            JSONObject c = cells.getJSONObject(i);
            int w = (int) (c.getInt("w") * density), h = (int) (c.getInt("h") * density);
            if (x + w > screen) { x = gap; y += line + gap; line = 0; }
            TextView label = new TextView(this);
            label.setText(c.getString("label"));
            label.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 10);
            label.setTextColor(night ? 0xffaaaabb : 0xff555555);
            place(wall, label, x, y, w, (int) (16 * density));
            place(wall, widget(c), x, y + (int) (16 * density), w, h);
            x += w + gap;
            line = Math.max(line, h + (int) (16 * density));
        }
        ScrollView scroll = new ScrollView(this);
        scroll.addView(wall);
        setContentView(scroll);
        // 1枚ずつ files/shots/<番号>.png にも描いて残す（画面を流して撮ると抜けるので）
        File dir = new File(getFilesDir(), "shots");
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        for (int i = 0; i < cells.length(); i++) {
            JSONObject c = cells.getJSONObject(i);
            int w = (int) (c.getInt("w") * density), h = (int) (c.getInt("h") * density);
            View v = widget(c);
            v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
            v.layout(0, 0, w, h);
            android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888);
            b.eraseColor(night ? 0xff22252c : 0xffdfe1e6);
            v.draw(new android.graphics.Canvas(b));
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(new File(dir, String.format(java.util.Locale.ROOT, "%02d.png", i)))) {
                b.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out);
            }
        }
        Log.i("FanWidget", "shots " + cells.length());
    }

    private View widget(JSONObject c) throws Exception {
        List<String> done = new ArrayList<>();
        for (int i = 0; c.has("done") && i < c.getJSONArray("done").length(); i++) done.add(c.getJSONArray("done").getString(i));
        String now = c.getString("now");
        Calendar at = Calendar.getInstance();
        at.clear();
        at.set(Integer.parseInt(now.substring(0, 4)), Integer.parseInt(now.substring(5, 7)) - 1, Integer.parseInt(now.substring(8, 10)),
            Integer.parseInt(now.substring(11, 13)), Integer.parseInt(now.substring(14, 16)));
        WidgetPlan plan = WidgetPlan.parse(c.getJSONObject("data").toString(), done, at.getTimeInMillis(), TimeZone.getDefault());
        FrameLayout host = new FrameLayout(this);
        File photo = c.has("photo") ? new File(getFilesDir(), c.getString("photo")) : null;
        File board = c.has("board") ? new File(getFilesDir(), c.getString("board")) : null;
        File stickers = c.has("stickers") ? new File(getFilesDir(), c.getString("stickers")) : null;
        host.addView(new WidgetRenderer(this, plan, photo, board, stickers).render(WidgetKind.of(c.getString("kind")), c.getInt("w"), c.getInt("h")).apply(getApplicationContext(), host));
        return host;
    }

    private static void place(ViewGroup parent, View view, int x, int y, int w, int h) {
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(w, h);
        p.leftMargin = x;
        p.topMargin = y;
        parent.addView(view, p);
    }
}
