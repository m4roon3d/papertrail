package io.github.m4roon3d.papertrail;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Receives files from Android's Share and Open with menus, and saves files
 * anywhere the person picks through the system "Save as" screen.
 */
@CapacitorPlugin(name = "PapertrailFiles")
public class PapertrailFilesPlugin extends Plugin {
    private final List<JSObject> pending = new ArrayList<>();

    @Override
    public void load() {
        Activity a = getActivity();
        if (a != null) handle(a.getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (handle(intent)) notifyListeners("incoming", new JSObject(), true);
    }

    private boolean handle(Intent intent) {
        if (intent == null || intent.getAction() == null) return false;
        String action = intent.getAction();
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri u = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class) : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class) : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        if (uris.isEmpty()) return false;
        File dir = new File(getContext().getCacheDir(), "incoming");
        dir.mkdirs();
        ContentResolver cr = getContext().getContentResolver();
        int n = 0;
        for (Uri u : uris) {
            try {
                String name = displayName(cr, u);
                String mime = cr.getType(u);
                if (mime == null) {
                    String ext = MimeTypeMap.getFileExtensionFromUrl(name);
                    mime = ext != null ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase()) : null;
                }
                if (mime == null) mime = "application/octet-stream";
                File out = new File(dir, System.currentTimeMillis() + "-" + (n++) + "-" + safe(name));
                try (InputStream in = cr.openInputStream(u); OutputStream os = new FileOutputStream(out)) {
                    if (in == null) continue;
                    copy(in, os);
                }
                JSObject f = new JSObject();
                f.put("path", "file://" + out.getAbsolutePath());
                f.put("name", name);
                f.put("mime", mime);
                f.put("via", Intent.ACTION_VIEW.equals(action) ? "view" : "share");
                synchronized (pending) { pending.add(f); }
            } catch (Exception ignored) { }
        }
        Log.i("PapertrailFiles", "received " + pending.size() + " file(s) from " + action);
        // stop the same files being added again when the screen turns
        intent.setAction("io.github.m4roon3d.papertrail.HANDLED");
        return true;
    }

    private static String displayName(ContentResolver cr, Uri u) {
        String name = null;
        if ("content".equals(u.getScheme())) {
            try (Cursor c = cr.query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) { }
        }
        if (name == null) name = u.getLastPathSegment();
        return name == null ? "file" : name;
    }

    private static String safe(String s) { return s.replaceAll("[^A-Za-z0-9._ -]", "_"); }

    private static void copy(InputStream in, OutputStream out) throws java.io.IOException {
        byte[] buf = new byte[1 << 16];
        int r;
        while ((r = in.read(buf)) != -1) out.write(buf, 0, r);
    }

    @PluginMethod
    public void getIncoming(PluginCall call) {
        JSArray arr = new JSArray();
        synchronized (pending) {
            for (JSObject f : pending) arr.put(f);
            if (!pending.isEmpty()) Log.i("PapertrailFiles", "handed " + pending.size() + " file(s) to the app");
            pending.clear();
        }
        JSObject r = new JSObject();
        r.put("files", arr);
        call.resolve(r);
    }

    @PluginMethod
    public void saveAs(PluginCall call) {
        String name = call.getString("name", "document.pdf");
        String mime = call.getString("mime", "application/pdf");
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, i, "saveResult");
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            r.put("saved", false);
            call.resolve(r);
            return;
        }
        Uri target = result.getData().getData();
        String path = call.getString("path", "");
        if (path.startsWith("file://")) path = path.substring(7);
        final String src = path;
        new Thread(() -> {
            try (InputStream in = new FileInputStream(src); OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new java.io.IOException("Couldn't open the place you picked");
                copy(in, out);
                r.put("saved", true);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Saving didn't work: " + e.getMessage());
            }
        }).start();
    }
}
