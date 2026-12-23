package se.ironsplit.app;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(IronWidgetPlugin.class); // appen skickar dagens steg och kalorier till hemskärmswidgeten
        registerPlugin(IronMusicPlugin.class); // spelaren i passet styr musiken i Spotify, Apple Music, Tidal, Suno …
        registerPlugin(IronUpdatePlugin.class); // uppdateringsknappen
        super.onCreate(savedInstanceState);
        // bakåt stänger det översta i appen (ruta, pass, flik); först på Idag läggs appen undan
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript("window.ironBack?ironBack():false", handled -> {
                    if (!"true".equals(handled)) moveTaskToBack(true);
                });
            }
        });
    }
}
