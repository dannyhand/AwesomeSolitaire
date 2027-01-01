package us.dannyhand.awesomesolitaire;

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

/**
 * The whole app: a full-screen web view that runs the game bundled in assets/www, plus the few things a web page can't do
 * by itself (vibration patterns, saving and opening backup files, picking pictures, the back button).
 */
public class MainActivity extends Activity {
    private WebView web;

    // Sets up the web view and its bridges to the game, then loads the game (or the page Android saved, if it restarted this).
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
            // answers requests for the bundled files (the app has no internet permission, so nothing else can load)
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
            // opens the picker; onActivityResult() hands the picture to cb, and null tells the page that nothing was picked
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

    // Android brings the system bars back when the app loses focus (dialogs, the recents screen), so hide them again
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    // Hides the status and navigation bars; a swipe from the edge shows them for a moment.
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

    // The back button: the game handles it (androidBack() in game.js) unless it's on its main menu, which closes the app.
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.androidBack && window.androidBack()", result -> {
            if (!"true".equals(result)) finish();
        });
    }

    // ---------- backup files and pictures, through the system file picker ----------
    // which request an onActivityResult() belongs to, and what's waiting for it: the text to save, the page's file input
    private static final int REQ_SAVE = 41, REQ_OPEN = 42, REQ_IMAGE = 43;
    private String pendingSave = null;
    private ValueCallback<Uri[]> fileCb = null;

    /** Backup bridge for the game (window.AndroidFiles). Results go back to window.onBackupSaved and window.onBackupPicked. */
    class Files {
        // asks where to save a backup; onActivityResult() then writes `text` there
        @JavascriptInterface
        public void save(String name, String text) {
            runOnUiThread(() -> {
                pendingSave = text;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json").putExtra(Intent.EXTRA_TITLE, name);
                startActivityForResult(i, REQ_SAVE);
            });
        }
        // asks for a backup file to restore
        @JavascriptInterface
        public void open() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                startActivityForResult(i, REQ_OPEN);
            });
        }
    }

    // Makes sure the game can read a picked picture. Its web view can't decode HEIC/HEIF (what some phone cameras save),
    // but Android 9+ can, so those are converted to a JPEG in the cache first (4096 px at most). Everything else (JPEG,
    // PNG, GIF, WebP, BMP, AVIF...) is passed through.
    @SuppressWarnings("deprecation")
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

    // The player is back from a file picker: hand the picture to the page, write the backup, or read one and pass it on.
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

    /** Haptics bridge for the game (window.AndroidHaptics). */
    static class Haptics {
        private final Vibrator vib;
        // Gets the phone's vibrator. Without one, vib is null or says it has none, and pattern() does nothing.
        Haptics(Context c) { vib = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE); }
        // Vibrates in a pattern, e.g. pattern("0,12,40,12", "0,90,0,120"): how long each step lasts (ms) and how strong it is
        // (0-255). Older phones, or ones that can't vary the strength, just use the timings.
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

    // pause the page's animations while the app is in the background
    @Override protected void onPause() { super.onPause(); web.onPause(); }
    // the web view carries on when the app is back in front
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    // lets onCreate() pick up the same page if Android restarts the activity (the page saves the game itself)
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
}
