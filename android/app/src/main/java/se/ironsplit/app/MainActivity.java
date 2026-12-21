package se.ironsplit.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(IronWidgetPlugin.class); // appen skickar dagens steg och kalorier till hemskärmswidgeten
        super.onCreate(savedInstanceState);
    }
}
