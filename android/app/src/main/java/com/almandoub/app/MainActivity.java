package com.almandoub.app;

import android.os.Bundle;
import android.webkit.CookieManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins written for this app are registered before the bridge starts.
        registerPlugin(NativePrintPlugin.class);
        registerPlugin(AdMobPlugin.class);
        registerPlugin(ReceiptPrinterPlugin.class);
        registerPlugin(DeviceIdPlugin.class);
        super.onCreate(savedInstanceState);

        // The app's own pages come from https://localhost while the data lives on another host, so
        // every API call is a third-party request. Chrome on the same phone keeps those cookies; the
        // WebView drops them unless it is told otherwise, which is one of the few things that can
        // make a request that works in the browser fail inside the app. Nothing else is changed.
        try {
            CookieManager.getInstance().setAcceptThirdPartyCookies(getBridge().getWebView(), true);
        } catch (Throwable ignored) {
            // a WebView that refuses the setting still runs; the request path is unchanged
        }
    }
}
