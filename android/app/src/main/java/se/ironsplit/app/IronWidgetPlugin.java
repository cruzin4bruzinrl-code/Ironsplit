package se.ironsplit.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Tar emot widgetens data från webbappen (JSON) och ritar om widgeten. */
@CapacitorPlugin(name = "IronWidget")
public class IronWidgetPlugin extends Plugin {
    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null) { call.reject("data saknas"); return; }
        getContext().getSharedPreferences(NextWidget.PREFS, 0).edit().putString("data", data).apply();
        NextWidget.refresh(getContext());
        call.resolve();
    }
}
