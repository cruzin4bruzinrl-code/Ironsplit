package se.ironsplit.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.atomic.AtomicBoolean;

/** Laddar ner den senaste appen från GitHub och öppnar Androids installation. Android kontrollerar själv att nyckeln stämmer. */
@CapacitorPlugin(name = "IronUpdate")
public class IronUpdatePlugin extends Plugin {
    // adressen är låst här, så att webbdelen aldrig kan peka installationen någon annanstans
    private static final String APK = "https://github.com/cruzin4bruzinrl-code/Ironsplit/releases/download/android/IronSplit.apk";
    private final AtomicBoolean busy = new AtomicBoolean();

    private File file() { return new File(getContext().getCacheDir(), "IronSplit.apk"); }

    @Override
    public void load() { file().delete(); } // städa bort filen från förra uppdateringen

    private long version() {
        try { return PackageInfoCompat.getLongVersionCode(getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0)); }
        catch (PackageManager.NameNotFoundException e) { return 0; }
    }

    private boolean allowed() { return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls(); }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(new JSObject().put("version", version()).put("allowed", allowed()));
    }

    /** Inställningen där användaren låter IronSplit installera appar (Android 8+). */
    @PluginMethod
    public void openAccess(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", getContext().getPackageName(), null)));
            call.resolve();
        } catch (Exception e) { call.reject("Inställningen gick inte att öppna"); }
    }

    @PluginMethod
    public void download(PluginCall call) {
        if (!busy.compareAndSet(false, true)) { call.reject("Hämtas redan"); return; }
        new Thread(() -> {
            try {
                fetch();
                PackageInfo p = getContext().getPackageManager().getPackageArchiveInfo(file().getPath(), 0);
                if (p == null || !getContext().getPackageName().equals(p.packageName) || PackageInfoCompat.getLongVersionCode(p) <= version())
                    throw new IOException("Fel fil");
                call.resolve();
            } catch (Exception e) {
                file().delete();
                call.reject("Nedladdningen misslyckades", e);
            } finally { busy.set(false); }
        }).start();
    }

    private void fetch() throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(APK).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            long size = c.getContentLengthLong(), got = 0;
            int shown = -1, n;
            byte[] buf = new byte[65536];
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file())) {
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    got += n;
                    int pct = size > 0 ? (int) (got * 100 / size) : 0;
                    if (pct != shown) notifyListeners("progress", new JSObject().put("pct", shown = pct));
                }
            }
            if (size > 0 && got != size) throw new IOException("Avbruten");
        } finally { c.disconnect(); }
    }

    @PluginMethod
    public void install(PluginCall call) {
        if (!file().exists()) { call.reject("Ingen fil"); return; }
        try {
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file());
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (Exception e) { call.reject("Installationen gick inte att öppna", e); }
    }
}
