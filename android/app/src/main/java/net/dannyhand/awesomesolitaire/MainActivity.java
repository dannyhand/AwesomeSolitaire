package net.dannyhand.awesomesolitaire;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.ValueCallback;
import android.webkit.JavascriptInterface;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.webkit.WebViewAssetLoader;

public class MainActivity extends Activity {
    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        }
        // Serve bundled files from a stable https origin so localStorage (saves, stats) persists.
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }
            // the game never navigates away; web links (e.g. dannyhand.us on the Info screen) open in the browser
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String scheme = u.getScheme();
                if (("http".equals(scheme) || "https".equals(scheme)) && !"appassets.androidplatform.net".equals(u.getHost())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                }
                return true;
            }
        });
        // <input type="file"> (custom card back / background) opens the system picture picker
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try { startActivityForResult(i, REQ_IMAGE); }
                catch (Exception e) { fileCb = null; cb.onReceiveValue(null); }
                return true;
            }
        });
        web.addJavascriptInterface(new Haptics(this), "AndroidHaptics");
        web.addJavascriptInterface(new Files(), "AndroidFiles");
        setContentView(web);
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
        hideBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    @SuppressWarnings("deprecation")
    private void hideBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.androidBack && window.androidBack()", result -> {
            if (!"true".equals(result)) finish();
        });
    }

    // ---------- stats backup / restore through the system file picker ----------
    private static final int REQ_SAVE = 41, REQ_OPEN = 42, REQ_IMAGE = 43;
    private String pendingSave = null;
    private ValueCallback<Uri[]> fileCb = null;

    class Files {
        @JavascriptInterface
        public void save(String name, String text) {
            runOnUiThread(() -> {
                pendingSave = text;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json").putExtra(Intent.EXTRA_TITLE, name);
                startActivityForResult(i, REQ_SAVE);
            });
        }
        @JavascriptInterface
        public void open() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                startActivityForResult(i, REQ_OPEN);
            });
        }
    }

    @SuppressWarnings("deprecation")
    // The game's web view can't decode HEIC/HEIF (what some phone cameras save). Android 9+ can, so those are
    // converted to a JPEG in the cache first. Everything else (JPEG, PNG, GIF, WebP, BMP, AVIF...) is passed through.
    private Uri webReadable(Uri uri) {
        try {
            String type = getContentResolver().getType(uri);
            String name = uri.getLastPathSegment() == null ? "" : uri.getLastPathSegment().toLowerCase();
            boolean heif = (type != null && (type.contains("heic") || type.contains("heif"))) || name.endsWith(".heic") || name.endsWith(".heif");
            if (!heif || Build.VERSION.SDK_INT < 28) return uri;
            android.graphics.ImageDecoder.Source src = android.graphics.ImageDecoder.createSource(getContentResolver(), uri);
            android.graphics.Bitmap bmp = android.graphics.ImageDecoder.decodeBitmap(src, (dec, info, s) -> {
                int w = info.getSize().getWidth(), h = info.getSize().getHeight(), m = Math.max(w, h);
                if (m > 4096) dec.setTargetSize(w * 4096 / m, h * 4096 / m);
                dec.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
            });
            java.io.File out = new java.io.File(getCacheDir(), "picked.jpg");
            try (java.io.FileOutputStream fo = new java.io.FileOutputStream(out)) {
                bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 92, fo);
            }
            return androidx.core.content.FileProvider.getUriForFile(this, getPackageName() + ".files", out);
        } catch (Exception e) {
            return uri;
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_IMAGE) {
            Uri[] picked = WebChromeClient.FileChooserParams.parseResult(res, data);
            if (picked != null && picked.length > 0) picked[0] = webReadable(picked[0]);
            if (fileCb != null) fileCb.onReceiveValue(picked);
            fileCb = null;
            return;
        }
        Uri uri = (res == RESULT_OK && data != null) ? data.getData() : null;
        if (req == REQ_SAVE) {
            boolean ok = false;
            if (uri != null && pendingSave != null) {
                try (OutputStream os = getContentResolver().openOutputStream(uri, "wt")) {
                    os.write(pendingSave.getBytes(StandardCharsets.UTF_8)); ok = true;
                } catch (Exception ignored) { }
            }
            pendingSave = null;
            web.evaluateJavascript("window.onBackupSaved && window.onBackupSaved(" + ok + ")", null);
        } else if (req == REQ_OPEN && uri != null) {
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
                while ((n = is.read(buf)) > 0 && bo.size() < 4_000_000) bo.write(buf, 0, n);
                String text = bo.toString("UTF-8");
                web.evaluateJavascript("window.onBackupPicked && window.onBackupPicked(" + JSONObject.quote(text) + ")", null);
            } catch (Exception e) {
                web.evaluateJavascript("window.onBackupPicked && window.onBackupPicked('')", null);
            }
        }
    }

    /** Haptics bridge for the game: pattern("0,12,40,12", "0,90,0,120") = waveform timings (ms) and strengths (0-255). */
    static class Haptics {
        private final Vibrator vib;
        Haptics(Context c) { vib = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE); }
        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void pattern(String timings, String amps) {
            if (vib == null || !vib.hasVibrator()) return;
            try {
                String[] t = timings.split(","), a = amps.split(",");
                long[] tl = new long[t.length]; int[] al = new int[t.length];
                for (int i = 0; i < t.length; i++) { tl[i] = Long.parseLong(t[i].trim()); al[i] = i < a.length ? Integer.parseInt(a[i].trim()) : 0; }
                if (Build.VERSION.SDK_INT >= 26) {
                    if (vib.hasAmplitudeControl()) vib.vibrate(VibrationEffect.createWaveform(tl, al, -1));
                    else vib.vibrate(VibrationEffect.createWaveform(tl, -1));
                } else vib.vibrate(tl, -1);
            } catch (Exception ignored) { }
        }
    }

    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
}
