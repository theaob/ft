package io.github.theaob.ft;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;

/** Shows the bundled receive page, and gives it the camera and a way to save files. */
public class MainActivity extends Activity {
    /** Never contacted. It gives the page an https origin, which the camera API requires. */
    private static final String ORIGIN = "https://ft.invalid/";
    private static final int CAMERA = 1;
    private static final int SAVE = 2;

    private WebView web;
    private PermissionRequest waiting;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.paper));
        web.setKeepScreenOn(true);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new Saver(), "FtApp");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                askForCamera(request);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (ActivityNotFoundException e) {
                    toast("No app can open that link");
                }
                return true;
            }
        });
        setContentView(web);

        try (InputStream in = getAssets().open("receiver.html")) {
            ByteArrayOutputStream page = new ByteArrayOutputStream();
            copy(in, page);
            web.loadDataWithBaseURL(ORIGIN, page.toString("UTF-8"), "text/html", "UTF-8", null);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private void askForCamera(PermissionRequest request) {
        String camera = PermissionRequest.RESOURCE_VIDEO_CAPTURE;
        if (!Arrays.asList(request.getResources()).contains(camera)) {
            request.deny();
        } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[] {camera});
        } else {
            waiting = request;
            requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA);
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code != CAMERA || waiting == null) return;
        PermissionRequest request = waiting;
        waiting = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            request.deny();
        }
    }

    /** Holds the file between the page handing it over and the user picking a place for it. */
    private File outgoing() {
        return new File(getCacheDir(), "outgoing");
    }

    /** Called by the page, in order, on WebView's own background thread. */
    private class Saver {
        @JavascriptInterface
        public void begin() throws IOException {
            new FileOutputStream(outgoing()).close();
        }

        @JavascriptInterface
        public void write(String base64) throws IOException {
            try (OutputStream out = new FileOutputStream(outgoing(), true)) {
                out.write(Base64.decode(base64, Base64.DEFAULT));
            }
        }

        @JavascriptInterface
        public void save(String name) {
            Intent pick = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/octet-stream")
                    .putExtra(Intent.EXTRA_TITLE, name);
            runOnUiThread(() -> {
                try {
                    startActivityForResult(pick, SAVE);
                } catch (ActivityNotFoundException e) {
                    toast("This device has no file picker");
                }
            });
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != SAVE) return;
        if (result != RESULT_OK || data == null || data.getData() == null) {
            outgoing().delete();
            return;
        }
        Uri target = data.getData();
        new Thread(() -> {
            String message = "Saved";
            try (InputStream in = new FileInputStream(outgoing());
                    OutputStream out = getContentResolver().openOutputStream(target)) {
                copy(in, out);
            } catch (IOException | RuntimeException e) {
                message = "Could not save: " + e.getMessage();
            }
            outgoing().delete();
            String shown = message;
            runOnUiThread(() -> toast(shown));
        }).start();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[65536];
        for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }
}
