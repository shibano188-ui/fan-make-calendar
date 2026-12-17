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
 *                                board は files/ の中のフォルダーの名前）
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
            if (sheet != null) sheet(new JSONArray(text(sheet)));
            else if (pin == null) finish();
        } catch (Exception e) {
            Log.e("FanWidget", "test", e);
            finish();
        }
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
        host.addView(new WidgetRenderer(this, plan, photo, board).render(WidgetKind.of(c.getString("kind")), c.getInt("w"), c.getInt("h")).apply(getApplicationContext(), host));
        return host;
    }

    private static void place(ViewGroup parent, View view, int x, int y, int w, int h) {
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(w, h);
        p.leftMargin = x;
        p.topMargin = y;
        parent.addView(view, p);
    }
}
