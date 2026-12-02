package cn.goodgifts.local;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private WebView wallet;
    private boolean pageReady;
    private final List<String> pendingCalls = new ArrayList<>();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        wallet = new WebView(this);
        int paper = Color.rgb(248, 247, 242);
        wallet.setBackgroundColor(paper);
        getWindow().setStatusBarColor(paper);
        getWindow().setNavigationBarColor(paper);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        wallet.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(wallet);
        wallet.getSettings().setJavaScriptEnabled(true);
        wallet.getSettings().setAllowFileAccess(false);
        wallet.getSettings().setAllowContentAccess(false);
        wallet.getSettings().setBlockNetworkLoads(true);
        wallet.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public void onPageFinished(WebView view, String url) {
                pageReady = true;
                for (String call : pendingCalls) view.evaluateJavascript(call, null);
                pendingCalls.clear();
            }
        });
        wallet.addJavascriptInterface(new ExportBridge(), "Wallet");
        wallet.loadUrl("file:///android_asset/index.html");
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != 1 || result != RESULT_OK || data == null || data.getData() == null) return;
        Uri chosen = data.getData();
        writer.execute(() -> {
            try (InputStream input = getContentResolver().openInputStream(chosen)) {
                if (input == null) throw new java.io.IOException();
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int n; (n = input.read(buffer)) != -1;) {
                    if (bytes.size() + n > 2_000_000) { notifyPage("walletMessage", "请选择 2 MB 以内的 TXT 文件"); return; }
                    bytes.write(buffer, 0, n);
                }
                String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
                notifyPage("receiveText", text);
            } catch (Exception ex) { notifyPage("walletMessage", "无法读取文件，请选择 UTF-8 编码的 TXT"); }
        });
    }

    @Override protected void onDestroy() {
        writer.shutdown();
        super.onDestroy();
    }

    private void report(String message) {
        notifyPage("exportFinished", message);
    }

    private void notifyPage(String function, String message) {
        runOnUiThread(() -> {
            if (isDestroyed() || isFinishing()) return;
            String call = "window." + function + "(" + JSONObject.quote(message) + ")";
            if (pageReady) wallet.evaluateJavascript(call, null);
            else pendingCalls.add(call);
        });
    }

    public final class ExportBridge {
        @JavascriptInterface public void pickText() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/*");
                try { startActivityForResult(intent, 1); }
                catch (android.content.ActivityNotFoundException ex) { notifyPage("walletMessage", "未找到系统文件选择器，请粘贴券码"); }
            });
        }
        @JavascriptInterface public String readCoupons() {
            return getSharedPreferences("offline-coupons", MODE_PRIVATE).getString("rows", "[]");
        }
        @JavascriptInterface public boolean storeCoupons(String json) {
            return json.length() <= 2_000_000 && getSharedPreferences("offline-coupons", MODE_PRIVATE).edit().putString("rows", json).commit();
        }
        @JavascriptInterface public void exportCoupons(String format, String json) {
            writer.execute(() -> {
                int saved = 0;
                try {
                    JSONArray data = new JSONArray(json);
                    List<JSONObject> rows = new ArrayList<>();
                    for (int i = 0; i < data.length(); i++) rows.add(data.getJSONObject(i));
                    if (rows.isEmpty()) { report("请先选券"); return; }
                    if ("copy".equals(format)) {
                        String text = CouponText.format(rows);
                        runOnUiThread(() -> {
                            try {
                                getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("券码", text));
                                report("已复制 " + rows.size() + " 张券码");
                            } catch (RuntimeException ex) { report("复制失败，请重试"); }
                        });
                    } else if ("txt".equals(format)) {
                        String name = "好礼券_" + rows.size() + "张_" + System.currentTimeMillis() + ".txt";
                        CouponText.save(getContentResolver(), name, CouponText.format(rows));
                        report("已保存 " + rows.size() + " 张券到 下载/好礼随行/" + name);
                    } else if ("png".equals(format)) {
                        for (JSONObject row : rows) { CouponPng.save(MainActivity.this, row); saved++; }
                        report("已保存 " + saved + " 张二维码到相册「好礼随行」");
                    } else { report("不支持的格式"); }
                } catch (Exception ex) {
                    report(saved > 0 ? "已保存前 " + saved + " 张图片，其余未保存，请检查空间后重试" : "导出失败，请检查券码内容和剩余空间");
                }
            });
        }
    }
}
