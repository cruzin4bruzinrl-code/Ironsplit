package se.ironsplit.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Visar och styr låten som spelas i en annan app (Spotify, Apple Music, Tidal, Suno …). */
@CapacitorPlugin(name = "IronMusic")
public class IronMusicPlugin extends Plugin {
    // samma lista som <queries> i AndroidManifest.xml
    private static final String[][] APPS = {
        {"com.spotify.music", "Spotify"}, {"com.apple.android.music", "Apple Music"}, {"com.aspiro.tidal", "Tidal"},
        {"com.suno.android", "Suno"}, {"com.google.android.apps.youtube.music", "YouTube Music"}
    };

    private ComponentName listener() { return new ComponentName(getContext(), MusicListener.class); }

    private boolean allowed() {
        return NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
    }

    /** Appen som spelar just nu, annars den som användes senast. */
    private MediaController current() {
        if (!allowed()) return null;
        MediaSessionManager m = (MediaSessionManager) getContext().getSystemService(Context.MEDIA_SESSION_SERVICE);
        MediaController first = null;
        try {
            for (MediaController c : m.getActiveSessions(listener())) {
                if (c.getPackageName().equals(getContext().getPackageName()) || c.getMetadata() == null) continue;
                if (playing(c)) return c;
                if (first == null) first = c;
            }
        } catch (SecurityException e) { return null; } // åtkomsten togs bort precis nu
        return first;
    }

    private static boolean playing(MediaController c) {
        PlaybackState s = c.getPlaybackState();
        return s != null && (s.getState() == PlaybackState.STATE_PLAYING || s.getState() == PlaybackState.STATE_BUFFERING);
    }

    private static String text(MediaMetadata m, String... keys) {
        for (String k : keys) { CharSequence t = m.getText(k); if (t != null && t.length() > 0) return t.toString(); }
        return "";
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("access", allowed());
        JSArray apps = new JSArray();
        PackageManager pm = getContext().getPackageManager();
        for (String[] a : APPS) if (pm.getLaunchIntentForPackage(a[0]) != null) apps.put(new JSObject().put("id", a[0]).put("name", a[1]));
        r.put("apps", apps);
        MediaController c = current();
        if (c != null) {
            MediaMetadata m = c.getMetadata();
            if (m != null) {
                r.put("title", text(m, MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE));
                r.put("artist", text(m, MediaMetadata.METADATA_KEY_ARTIST, MediaMetadata.METADATA_KEY_ALBUM_ARTIST, MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE));
                r.put("app", c.getPackageName());
                r.put("playing", playing(c));
            }
        }
        call.resolve(r);
    }

    @PluginMethod
    public void control(PluginCall call) {
        MediaController c = current();
        if (c == null) { call.reject("Ingen musik att styra"); return; }
        MediaController.TransportControls t = c.getTransportControls();
        switch (call.getString("action", "")) {
            case "play": t.play(); break;
            case "pause": t.pause(); break;
            case "next": t.skipToNext(); break;
            case "prev": t.skipToPrevious(); break;
            default: call.reject("Okänd knapp"); return;
        }
        call.resolve();
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String id = call.getString("id", "");
        for (String[] a : APPS) if (a[0].equals(id)) {
            Intent i = getContext().getPackageManager().getLaunchIntentForPackage(id);
            if (i == null) break;
            getActivity().startActivity(i);
            call.resolve();
            return;
        }
        call.reject("Appen finns inte");
    }

    /** Inställningen där användaren slår på eller av åtkomsten. info = appens egen sida, för "begränsade inställningar". */
    @PluginMethod
    public void openAccess(PluginCall call) {
        Intent all = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS), i = all;
        if (Boolean.TRUE.equals(call.getBoolean("info", false)))
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        else if (Build.VERSION.SDK_INT >= 30)
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, listener().flattenToString());
        try { getActivity().startActivity(i); }
        catch (Exception e) {
            try { getActivity().startActivity(all); } catch (Exception e2) { call.reject("Inställningen gick inte att öppna"); return; }
        }
        call.resolve();
    }
}
