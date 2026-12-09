package com.almandoub.app;

import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins written for this app are registered before the bridge starts.
        registerPlugin(NativePrintPlugin.class);
        // Ads are a flavor decision: the phone build registers AdMobPlugin, the amazon build (no ad
        // library at all) registers nothing. See src/phone and src/amazon AdMobRegistration.java.
        AdMobRegistration.register(this);
        registerPlugin(ReceiptPrinterPlugin.class);
        registerPlugin(DeviceIdPlugin.class);
        registerPlugin(LicenseStorePlugin.class);
        registerPlugin(AppUpdatePlugin.class);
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

        // زر الرجوع في أندرويد (والسحب من الحرف) كان بيقفل البرنامج من أي شاشة داخلية، لأن مفيش
        // حاجة بتسمع للزر. الشاشات في التطبيق بتتسجّل في تاريخ الويب فيو، فالرجوع خطوة خطوة هو
        // الصح؛ ولو مفيش تاريخ خالص (أول شاشة) بنسيب السلوك الافتراضي يقفل البرنامج.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
