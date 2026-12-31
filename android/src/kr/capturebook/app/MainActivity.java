package kr.capturebook.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerController;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 캡처 자산장 웹페이지를 여는 껍데기. 자료는 웹페이지가 이 앱 안의 저장소에 암호화해 둔다. */
public class MainActivity extends Activity {
    static final String HOST = "kimjonghee-82.github.io", PATH = "/capture-web/", HOME = "https://" + HOST + PATH;
    private static final int PICK = 1, SAVE = 2, PART = 384 * 1024; // PART 는 3의 배수라 base64 조각이 깔끔하다
    private static final int OLDEST_WEBVIEW = 97; // 페이지의 보안 설정(wasm-unsafe-eval)을 이해하는 첫 버전
    private static final long CHECK_EVERY = 6 * 3600_000L, REMIND_EVERY = 24 * 3600_000L;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebView web;
    private LinearLayout message, bar;
    private TextView messageText, barText;
    private Button messageButton;
    private WebMessagePort port;
    private ValueCallback<Uri[]> picking;
    private byte[] saving;
    private boolean failed;
    private long checkedAt = -CHECK_EVERY;

    // ---------- 화면 ----------
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(getColor(R.color.page));

        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(getColor(R.color.accent));
        bar.setPadding(dp(16), dp(4), dp(4), dp(4));
        barText = new TextView(this);
        barText.setTextColor(0xffffffff);
        bar.addView(barText, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button clear = new Button(this, null, android.R.attr.borderlessButtonStyle);
        clear.setText("지우기");
        clear.setTextColor(0xffffffff);
        clear.setOnClickListener(v -> { Shared.images.clear(); offer(); });
        bar.addView(clear);
        bar.setVisibility(View.GONE);
        root.addView(bar);

        FrameLayout body = new FrameLayout(this);
        root.addView(body, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        message = new LinearLayout(this);
        message.setOrientation(LinearLayout.VERTICAL);
        message.setGravity(Gravity.CENTER);
        message.setPadding(dp(32), dp(32), dp(32), dp(32));
        message.setBackgroundColor(getColor(R.color.page));
        messageText = new TextView(this);
        messageText.setTextSize(17);
        messageText.setTextColor(getColor(R.color.ink));
        messageText.setGravity(Gravity.CENTER);
        messageText.setLineSpacing(0, 1.3f);
        messageButton = new Button(this);
        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gap.topMargin = dp(20);
        message.addView(messageText);
        message.addView(messageButton, gap);

        setContentView(root);
        if (makeWeb()) body.addView(web, 0);
        body.addView(message);
        if (web != null) load();

        if (state == null) receive(getIntent());
        offer();
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private void show(String text, String button, Runnable work) {
        messageText.setText(text);
        messageButton.setVisibility(button == null ? View.GONE : View.VISIBLE);
        messageButton.setText(button);
        messageButton.setOnClickListener(v -> work.run());
        message.setVisibility(View.VISIBLE);
        if (web != null) web.setVisibility(View.INVISIBLE);
    }

    private void load() {
        failed = false;
        show("여는 중…", null, null);
        web.loadUrl(HOME);
    }

    private void fail(String text) {
        failed = true;
        show(text, "다시 시도", this::load);
    }

    // ---------- 웹페이지 ----------
    static boolean ours(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equals(u.getEncodedAuthority())
            && u.getPath() != null && u.getPath().startsWith(PATH) && !u.getPath().contains("..");
    }

    @SuppressLint("SetJavaScriptEnabled")
    private boolean makeWeb() {
        PackageInfo engine = WebView.getCurrentWebViewPackage();
        int version = 0;
        try { version = Integer.parseInt(engine.versionName.split("\\.")[0]); } catch (RuntimeException ignored) { }
        if (engine != null && version >= OLDEST_WEBVIEW) try { web = new WebView(this); } catch (RuntimeException ignored) { }
        if (web == null) {
            String name = engine == null ? "com.google.android.webview" : engine.packageName;
            show("휴대폰의 웹 표시 프로그램(Android System WebView)이 오래되어 열 수 없어요.\nPlay 스토어에서 업데이트한 뒤 다시 열어 주세요.",
                "Play 스토어 열기", () -> outside(Uri.parse("https://play.google.com/store/apps/details?id=" + name)));
            return false;
        }
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web.setBackgroundColor(getColor(R.color.page));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setGeolocationEnabled(false);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setAllowFileAccess(false);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setAllowContentAccess(false);
        web.setWebViewClient(new Page());
        web.setWebChromeClient(new Asker());
        // 백업은 bridge.js 가 처리한다. 여기까지 왔다면 저장되지 않은 것이므로 숨기지 않고 알린다
        web.setDownloadListener((url, agent, disposition, type, length) -> tell("파일을 저장하지 못했어요. 앱을 닫았다가 다시 열어 해 보세요."));
        return true;
    }

    private void outside(Uri u) {
        String s = u.getScheme();
        if (!"https".equals(s) && !"http".equals(s) && !"mailto".equals(s)) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
        catch (ActivityNotFoundException e) { toast("링크를 열 앱이 없어요."); }
    }

    private void tell(String text) {
        if (!isFinishing()) new AlertDialog.Builder(this).setMessage(text).setPositiveButton("확인", null).show();
    }

    private final class Page extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (!r.isForMainFrame()) return true; // 이 페이지는 안쪽 창을 쓰지 않는다
            if (ours(r.getUrl())) return false;
            outside(r.getUrl());
            return true;
        }
        @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
            closePort();
            if (!ours(Uri.parse(url))) { v.stopLoading(); fail("허용하지 않는 주소라서 열지 않았어요."); }
        }
        @Override public void onPageFinished(WebView v, String url) {
            if (failed || !ours(Uri.parse(url))) return;
            web.setVisibility(View.VISIBLE);
            message.setVisibility(View.GONE);
            connect();
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) fail("인터넷에 연결되어 있지 않아 열 수 없어요.\n처음 한 번은 인터넷이 필요합니다. 연결을 확인한 뒤 다시 시도해 주세요.");
        }
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
            if (r.isForMainFrame()) fail("지금은 페이지를 열 수 없어요. 잠시 뒤에 다시 시도해 주세요.");
        }
        @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
            h.cancel();
            fail("안전한 연결을 확인하지 못해 열지 않았어요.\n휴대폰의 날짜와 시간, 인터넷 연결을 확인한 뒤 다시 시도해 주세요.");
        }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            closePort();
            ((ViewGroup) v.getParent()).removeView(v);
            v.destroy();
            web = null;
            show("화면이 멈춰서 다시 열어야 해요. 저장한 자료는 그대로 있습니다.", "다시 열기", MainActivity.this::recreate);
            return true;
        }
    }

    /** 페이지의 묻는 창과 파일 고르기 */
    private final class Asker extends WebChromeClient {
        private boolean ask(String text, String yes, String no, JsResult r) {
            if (isFinishing()) { r.cancel(); return true; }
            AlertDialog.Builder b = new AlertDialog.Builder(MainActivity.this).setMessage(text)
                .setPositiveButton(yes, (d, w) -> r.confirm()).setOnCancelListener(d -> r.cancel());
            if (no != null) b.setNegativeButton(no, (d, w) -> r.cancel());
            b.show();
            return true;
        }
        @Override public boolean onJsAlert(WebView v, String url, String text, JsResult r) { return ask(text, "확인", null, r); }
        @Override public boolean onJsConfirm(WebView v, String url, String text, JsResult r) { return ask(text, "확인", "취소", r); }
        @Override public boolean onJsBeforeUnload(WebView v, String url, String text, JsResult r) { return ask("저장하지 않은 내용이 있어요. 나갈까요?", "나가기", "머무르기", r); }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
            if (picking != null) picking.onReceiveValue(null);
            picking = done;
            boolean many = p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            boolean image = Arrays.asList(p.getAcceptTypes()).contains("image/*");
            // 백업 파일은 기기마다 종류를 다르게 적어 두므로 모든 파일에서 고르게 한다. 내용은 페이지가 검사한다
            Intent documents = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(image ? "image/*" : "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
            Intent first = documents;
            if (image && Build.VERSION.SDK_INT >= 33) {
                first = new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
                if (many) first.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.min(Shared.MAX, MediaStore.getPickImagesMaxLimit()));
            }
            for (Intent i : new Intent[] { first, documents }) {
                try { startActivityForResult(i, PICK); return true; } catch (ActivityNotFoundException ignored) { }
            }
            picking = null;
            toast("파일을 고르는 앱이 없어요.");
            return false;
        }
    }

    // ---------- 페이지와 앱 사이의 통로 ----------
    private void closePort() {
        if (port != null) try { port.close(); } catch (RuntimeException ignored) { }
        port = null;
    }

    /** 통로의 한쪽 끝을 이 주소의 페이지에만 건넨다. 다른 주소의 페이지는 앱에 말을 걸 방법이 없다. */
    private void connect() {
        String script;
        try (InputStream in = getAssets().open("bridge.js")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            script = out.toString("UTF-8");
        } catch (IOException e) { return; }
        final WebView page = web;
        page.evaluateJavascript(script, x -> {
            if (page != web || !ours(Uri.parse(String.valueOf(page.getUrl())))) return;
            closePort();
            final WebMessagePort[] two = page.createWebMessageChannel();
            port = two[0];
            port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort from, WebMessage m) { if (two[0] == port) heard(m.getData()); }
            }, ui);
            page.postWebMessage(new WebMessage("capture-app", new WebMessagePort[] { two[1] }), Uri.parse("https://" + HOST));
        });
    }

    private void say(JSONObject m) { if (port != null) port.postMessage(new WebMessage(m.toString())); }

    private void heard(String text) {
        try {
            JSONObject m = new JSONObject(text);
            switch (m.getString("t")) {
                case "hello": offer(); break;
                case "pull": {
                    int i = m.getInt("i"), at = m.getInt("at");
                    JSONObject r = new JSONObject().put("t", "part").put("id", m.getInt("id"));
                    if (i >= 0 && i < Shared.images.size()) {
                        Shared.Image img = Shared.images.get(i);
                        if (at >= 0 && at < img.data.length)
                            r.put("size", img.data.length).put("type", img.type)
                                .put("data", Base64.encodeToString(img.data, at, Math.min(PART, img.data.length - at), Base64.NO_WRAP));
                    }
                    say(r);
                    break;
                }
                case "taken":
                    Shared.images.subList(0, Math.min(m.getInt("n"), Shared.images.size())).clear();
                    offer();
                    break;
                case "save": save(m.getString("name"), m.getString("text")); break;
                default: break;
            }
        } catch (JSONException ignored) { }
    }

    // ---------- 공유받은 캡처 ----------
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        receive(intent);
    }

    private void receive(Intent intent) {
        setIntent(new Intent(Intent.ACTION_MAIN)); // 같은 요청을 두 번 처리하지 않는다
        if (intent == null || intent.getAction() == null || !intent.getAction().startsWith(Intent.ACTION_SEND)) return;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; // 최근 앱 목록에서 다시 연 것
        final List<Uri> uris = Shared.uris(intent);
        if (uris.isEmpty()) { toast("공유한 그림을 찾지 못했어요."); return; }
        final int slots = Shared.MAX - Shared.images.size();
        final long room = Shared.MAX_BYTES - Shared.bytes();
        worker.execute(() -> {
            final List<Shared.Image> got = new ArrayList<>();
            long left = room;
            for (Uri u : uris) {
                if (got.size() >= slots) break;
                try {
                    Shared.Image i = Shared.read(getContentResolver(), u, left);
                    left -= i.data.length;
                    got.add(i);
                } catch (IOException | RuntimeException | OutOfMemoryError ignored) { } // 아래에서 빠진 수를 알린다
            }
            ui.post(() -> {
                if (isDestroyed()) return;
                for (Shared.Image i : got) if (Shared.images.size() < Shared.MAX) Shared.images.add(i);
                int lost = uris.size() - got.size();
                if (lost > 0) tell(uris.size() > slots
                    ? "한 번에 " + Shared.MAX + "장까지 받을 수 있어요. " + lost + "장은 빠졌으니 나중에 다시 공유해 주세요."
                    : "공유한 그림 중 " + lost + "장을 읽지 못했어요. 다시 공유해 주세요.");
                offer();
            });
        });
    }

    /** 받은 캡처가 있다고 알린다. 프로필이 열려 있으면 페이지가 가져가고, 아니면 열릴 때까지 기다린다. */
    private void offer() {
        int n = Shared.images.size();
        bar.setVisibility(n > 0 ? View.VISIBLE : View.GONE);
        barText.setText("공유한 캡처 " + n + "장 · 프로필을 열면 읽어요");
        try { say(new JSONObject().put("t", "offer").put("n", n)); } catch (JSONException ignored) { }
    }

    // ---------- 파일 고르기와 백업 저장 ----------
    private void save(String name, String text) {
        saving = text.getBytes(StandardCharsets.UTF_8);
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json").putExtra(Intent.EXTRA_TITLE, name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_"));
        try { startActivityForResult(i, SAVE); }
        catch (ActivityNotFoundException e) { saving = null; tell("파일을 저장하는 앱이 없어서 백업을 저장하지 못했어요."); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK && picking != null) {
            List<Uri> out = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) out.add(data.getClipData().getItemAt(i).getUri());
                else if (data.getData() != null) out.add(data.getData());
            }
            for (int i = out.size() - 1; i >= 0; i--) if (out.get(i) == null || !"content".equals(out.get(i).getScheme())) out.remove(i);
            picking.onReceiveValue(out.isEmpty() ? null : out.toArray(new Uri[0]));
            picking = null;
        }
        if (request == SAVE) {
            final Uri to = result == RESULT_OK && data != null ? data.getData() : null;
            final byte[] bytes = saving;
            saving = null;
            if (to == null) { tell("백업을 저장하지 않았어요."); return; }
            worker.execute(() -> {
                boolean ok = false;
                if (bytes != null) try (OutputStream out = getContentResolver().openOutputStream(to, "wt")) { out.write(bytes); ok = true; }
                catch (IOException | RuntimeException ignored) { }
                if (!ok) try { DocumentsContract.deleteDocument(getContentResolver(), to); } catch (Exception ignored) { } // 빈 파일을 남기지 않는다
                final boolean done = ok;
                ui.post(() -> { if (done) toast("백업 파일을 저장했어요."); else tell("백업을 저장하지 못했어요. 다시 해 주세요."); });
            });
        }
    }

    // ---------- 뒤로 가기, 새 앱 알림, 정리 ----------
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (web == null || port == null) { moveTaskToBack(true); return; }
        web.evaluateJavascript("!!window.__captureApp&&window.__captureApp.back()", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    @Override protected void onResume() {
        super.onResume();
        if (SystemClock.elapsedRealtime() - checkedAt < CHECK_EVERY) return;
        checkedAt = SystemClock.elapsedRealtime();
        new Thread(() -> { int v = Update.latest(); ui.post(() -> notice(v)); }).start();
    }

    @SuppressWarnings("deprecation")
    private void notice(int latest) {
        final SharedPreferences p = getSharedPreferences("app", MODE_PRIVATE);
        try { if (latest <= getPackageManager().getPackageInfo(getPackageName(), 0).versionCode) return; } catch (Exception e) { return; }
        long since = System.currentTimeMillis() - p.getLong("later", 0);
        if (isFinishing() || isDestroyed() || p.getInt("laterFor", 0) == latest && since >= 0 && since < REMIND_EVERY) return;
        new AlertDialog.Builder(this).setTitle("새 앱이 나왔어요")
            .setMessage("브라우저에서 새 앱을 내려받아 설치하면 됩니다. 저장한 자료는 그대로 남습니다.")
            .setPositiveButton("내려받기", (d, w) -> outside(Uri.parse(Update.APK)))
            .setNegativeButton("나중에", (d, w) -> p.edit().putLong("later", System.currentTimeMillis()).putInt("laterFor", latest).apply())
            .show();
    }

    @Override protected void onDestroy() {
        closePort();
        if (isFinishing()) Shared.images.clear();
        if (web != null) { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); web = null; }
        worker.shutdown();
        super.onDestroy();
    }
}
