package com.almandoub.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins written for this app are registered before the bridge starts.
        registerPlugin(NativePrintPlugin.class);
        registerPlugin(AdMobPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
