package se.ironsplit.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Hemskärmswidget: dagens nästa steg (måltid eller pass) med nedräkning, och kalorier ätna/kvar idag.
 * Appen skickar alla steg för idag och imorgon med klockslag; widgeten väljer själv nästa efter klockan
 * och väcker sig när det är dags att byta, så den stämmer även när appen är stängd.
 */
public class NextWidget extends AppWidgetProvider {
    static final String PREFS = "ironwidget";
    static final long NOW_WINDOW = 60 * 60 * 1000L; // ett steg räknas som "nu" en timme efter klockslaget

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) { draw(ctx, mgr, ids); }

    static void refresh(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        draw(ctx, mgr, mgr.getAppWidgetIds(new ComponentName(ctx, NextWidget.class)));
    }

    static void draw(Context ctx, AppWidgetManager mgr, int[] ids) {
        if (ids == null || ids.length == 0) return;
        long now = System.currentTimeMillis(), wake = midnight(now);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_next);
        try {
            JSONObject d = new JSONObject(ctx.getSharedPreferences(PREFS, 0).getString("data", "{}"));
            JSONArray st = d.optJSONArray("steps");
            JSONObject next = null;
            for (int i = 0; st != null && i < st.length(); i++) {
                JSONObject s = st.getJSONObject(i);
                if (s.getLong("at") + NOW_WINDOW > now) { next = s; break; }
            }
            if (next != null) {
                long at = next.getLong("at");
                v.setTextViewText(R.id.w_title, next.getString("title"));
                v.setTextViewText(R.id.w_sub, next.optString("sub"));
                boolean tomorrow = at >= midnight(now);
                if (at > now && !tomorrow) {
                    v.setTextViewText(R.id.w_when, "Om");
                    v.setViewVisibility(R.id.w_count, View.VISIBLE);
                    v.setChronometer(R.id.w_count, SystemClock.elapsedRealtime() + (at - now), null, true);
                    v.setChronometerCountDown(R.id.w_count, true);
                    v.setTextViewText(R.id.w_at, " · kl " + next.getString("t"));
                    wake = Math.min(wake, at);
                } else {
                    v.setTextViewText(R.id.w_when, tomorrow ? "Imorgon" : "Nu");
                    v.setViewVisibility(R.id.w_count, View.GONE);
                    v.setTextViewText(R.id.w_at, " · kl " + next.getString("t"));
                    if (!tomorrow) wake = Math.min(wake, at + NOW_WINDOW);
                }
            } else {
                v.setTextViewText(R.id.w_when, "Idag");
                v.setViewVisibility(R.id.w_count, View.GONE);
                v.setTextViewText(R.id.w_at, "");
                v.setTextViewText(R.id.w_title, "Allt klart för idag");
                v.setTextViewText(R.id.w_sub, "Öppna appen för att se dagen");
            }
            // kalorierna gäller bara samma dag; efter midnatt börjar dagen på noll
            boolean same = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date(now)).equals(d.optString("date"));
            int kcal = same ? d.optInt("kcal") : 0, budget = d.optInt("budget");
            v.setProgressBar(R.id.w_bar, Math.max(1, budget), Math.min(kcal, Math.max(1, budget)), false);
            v.setTextViewText(R.id.w_kcal, kcal + " av " + budget + " kcal");
            v.setTextViewText(R.id.w_left, budget >= kcal ? (budget - kcal) + " kvar" : (kcal - budget) + " över");
        } catch (Exception e) {
            v.setTextViewText(R.id.w_title, "Öppna IronSplit");
            v.setTextViewText(R.id.w_sub, "Så visas dagens nästa steg här");
        }
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        mgr.updateAppWidget(ids, v);
        // väck widgeten när nästa steg börjar eller slutar, och vid midnatt (inexakt larm räcker och kräver ingen behörighet)
        Intent up = new Intent(ctx, NextWidget.class).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE).putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.set(AlarmManager.RTC, wake + 1000, PendingIntent.getBroadcast(ctx, 1, up, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    static long midnight(long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.add(Calendar.DAY_OF_YEAR, 1);
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }
}
