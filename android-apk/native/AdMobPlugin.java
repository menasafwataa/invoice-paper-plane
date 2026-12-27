package com.almandoub.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.appopen.AppOpenAd;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;

/**
 * Ads, and only ads: a banner that sits under the web view on the main screen, and one full-screen ad
 * at a break between tasks.
 *
 * The rule this file is written to: an ad is never allowed to cost the rep anything. Nothing here
 * throws into the app, nothing waits for an ad before the screen works, and with no connection or a
 * refused fill the app behaves exactly as it did before ads existed. Every entry point catches
 * Throwable, every load failure is silent, and a call from the web side always resolves.
 *
 * The IDs come from AdMobIds.java, the single place they live. With APP_ID empty the plugin does
 * nothing at all: no SDK initialisation, no view, no request.
 *
 * The web app drives it (src/lib/ads.ts): showBanner on the main screen, hideBanner when it leaves,
 * showInterstitial after a task is finished.
 */
@CapacitorPlugin(name = "AdMob")
public class AdMobPlugin extends Plugin {
    /** At most one full-screen ad this often, however many break points the app reports. */
    private static final long MIN_GAP_MS = 3 * 60 * 1000L;
    /** The app-open ad shows at most once in this window, across launches. */
    private static final long APP_OPEN_GAP_MS = 2 * 60 * 60 * 1000L;
    private static final String PREFS = "admob";
    private static final String KEY_APP_OPEN_AT = "appOpenShownAt";
    /** Long enough for the first screen to paint, so the app is never held back by an ad. */
    private static final long APP_OPEN_DELAY_MS = 900L;

    private volatile AdView banner;
    /** The page asked for the banner; the view may still be on its way. */
    private volatile boolean wantBanner = false;
    /** سياسة الإعلانات جاية من الويب (ترخيص مدفوع = مقفولة)، وبتطبق على إعلان فتح التطبيق كمان. */
    private volatile boolean adsEnabled = true;
    private static final String KEY_ADS_ENABLED = "adsEnabled";
    private InterstitialAd interstitial;
    private boolean loadingInterstitial = false;
    private final java.util.concurrent.atomic.AtomicBoolean appOpenScheduled =
        new java.util.concurrent.atomic.AtomicBoolean(false);
    private long lastShownAt = 0L;

    @Override
    public void load() {
        if (AdMobIds.APP_ID.isEmpty() || AdMobIds.BANNER_UNIT.isEmpty()) return;
        try {
            adsEnabled = prefs().getBoolean(KEY_ADS_ENABLED, true);
        } catch (Throwable ignored) {
            // الافتراضي: مسموح
        }
        // Each ad stands on its own: a banner that cannot be built is no reason for the app-open ad
        // not to run, and none of them is a reason for the app not to start.
        try {
            createBanner();
        } catch (Throwable ignored) {
            // no banner: the app keeps its full height
        }
        // A full-screen ad asked for before the SDK is up comes back empty and is never asked for
        // again, which is how a launch ends with nothing. So they are asked for after initialisation,
        // with a fallback in case the callback never comes.
        final Runnable startAds = () -> {
            try {
                loadInterstitial();
            } catch (Throwable ignored) {
                // no full-screen ad
            }
            try {
                scheduleAppOpen();
            } catch (Throwable ignored) {
                // no app-open ad
            }
        };
        try {
            // Initialisation is asynchronous and off the UI path: the app is usable while it runs.
            MobileAds.initialize(getContext(), status -> startAds.run());
        } catch (Throwable ignored) {
            // an ad system that cannot start leaves the app exactly as it was
        }
        try {
            new Handler(Looper.getMainLooper()).postDelayed(startAds, 4000L);
        } catch (Throwable ignored) {
            // the callback above is still the normal path
        }
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * The app-open ad, at most once every two hours across launches. It waits for the first screen to
     * paint and then asks for an ad; with no unit id, no ad loaded, no connection or a refused fill it
     * simply never appears. Nothing here runs before the app is usable, and nothing here waits.
     */
    private void scheduleAppOpen() {
        if (AdMobIds.APP_OPEN_UNIT.isEmpty()) return;
        if (!adsEnabled) return;
        if (!appOpenScheduled.compareAndSet(false, true)) return;
        try {
            final long shownAt = prefs().getLong(KEY_APP_OPEN_AT, 0L);
            if (System.currentTimeMillis() - shownAt < APP_OPEN_GAP_MS) return;
            new Handler(Looper.getMainLooper()).postDelayed(this::loadAppOpen, APP_OPEN_DELAY_MS);
        } catch (Throwable ignored) {
            // an app-open ad that cannot be scheduled is not a reason to start slower
        }
    }

    private void loadAppOpen() {
        if (AdMobIds.APP_OPEN_UNIT.isEmpty()) return;
        if (!adsEnabled) return;
        try {
            AppOpenAd.load(
                getContext(),
                AdMobIds.APP_OPEN_UNIT,
                new AdRequest.Builder().build(),
                new AppOpenAd.AppOpenAdLoadCallback() {
                    @Override
                    public void onAdLoaded(AppOpenAd ad) {
                        noteAttempt("app-open", AdMobIds.APP_OPEN_UNIT, true, "");
                        showAppOpen(ad);
                    }

                    @Override
                    public void onAdFailedToLoad(LoadAdError error) {
                        // No fill or no network: the app carries on, and the next launch tries again.
                        noteAttempt("app-open", AdMobIds.APP_OPEN_UNIT, false, error == null ? "" : (error.getCode() + ": " + error.getMessage()));
                    }
                }
            );
        } catch (Throwable ignored) {
            // nothing to show
        }
    }

    private void showAppOpen(final AppOpenAd ad) {
        try {
            // The window is checked again here: the ad may have taken a while to arrive.
            if (System.currentTimeMillis() - prefs().getLong(KEY_APP_OPEN_AT, 0L) < APP_OPEN_GAP_MS) return;
            ad.setFullScreenContentCallback(
                new FullScreenContentCallback() {
                    @Override
                    public void onAdShowedFullScreenContent() {
                        markAppOpenShown();
                    }
                }
            );
            getActivity().runOnUiThread(() -> {
                try {
                    ad.show(getActivity());
                } catch (Throwable ignored) {
                    // an ad that cannot show must not be in the way of the app
                }
            });
        } catch (Throwable ignored) {
            // nothing to do
        }
    }

    /** Only an ad that actually appeared counts against the two hours. */
    private void markAppOpenShown() {
        try {
            prefs().edit().putLong(KEY_APP_OPEN_AT, System.currentTimeMillis()).apply();
        } catch (Throwable ignored) {
            // worst case the next launch asks again
        }
    }

    /**
     * The banner is added under the web view, not on top of it, so nothing the rep is reading or
     * tapping is ever covered.
     *
     * Capacitor puts the web view straight into a CoordinatorLayout, and a child added there is laid
     * out by a gravity it does not carry: the banner would land at the top of the screen, over the
     * header, with no height of its own. So the page is put in a column with the banner under it and
     * the page takes what is left — the strip has its own space and the page shrinks by its height.
     */
    private void createBanner() {
        if (banner != null) return;
        try {
            getActivity().runOnUiThread(() -> {
                try {
                    if (banner != null) return;
                    final View web = getBridge().getWebView();
                    if (web == null || !(web.getParent() instanceof ViewGroup)) return;
                    final ViewGroup parent = (ViewGroup) web.getParent();

                    final AdView view = new AdView(getActivity());
                    view.setAdUnitId(AdMobIds.BANNER_UNIT);
                    view.setAdSize(anchoredSize());
                    view.setVisibility(wantBanner ? View.VISIBLE : View.GONE);
                    view.setBackgroundColor(0x00000000);
                    // على أجهزة الـgesture navigation الشريط في آخر الشاشة: يسيب مساحة شريط النظام تحته.
                    ViewCompat.setOnApplyWindowInsetsListener(view, (v, insets) -> {
                        final androidx.core.graphics.Insets bars =
                            insets.getInsets(WindowInsetsCompat.Type.systemBars());
                        v.setPadding(0, 0, 0, bars.bottom);
                        return insets;
                    });

                    final LinearLayout column = new LinearLayout(getActivity());
                    column.setOrientation(LinearLayout.VERTICAL);
                    column.setLayoutParams(
                        new ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    );

                    parent.removeView(web);
                    parent.addView(column);
                    column.addView(
                        web,
                        new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
                    );
                    column.addView(
                        view,
                        new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT
                        )
                    );

                    banner = view;
                    /**
                     * نتيجة تحميل البانر كمان — دي أهم واحدة لأنها اللي بتظهر أول ما البرنامج يفتح.
                     */
                    view.setAdListener(
                        new com.google.android.gms.ads.AdListener() {
                            @Override
                            public void onAdLoaded() {
                                noteAttempt("banner", AdMobIds.BANNER_UNIT, true, "");
                            }

                            @Override
                            public void onAdFailedToLoad(LoadAdError error) {
                                noteAttempt(
                                    "banner",
                                    AdMobIds.BANNER_UNIT,
                                    false,
                                    error == null ? "" : (error.getCode() + ": " + error.getMessage())
                                );
                            }
                        }
                    );
                    noteAttempt("banner", AdMobIds.BANNER_UNIT, false, "requested");
                    view.loadAd(new AdRequest.Builder().build());
                } catch (Throwable ignored) {
                    // no banner: the app keeps its full height
                }
            });
        } catch (Throwable ignored) {
            // nothing to do
        }
    }

    /** An anchored banner as wide as the screen, the size Google recommends for phones. */
    private AdSize anchoredSize() {
        try {
            final DisplayMetrics metrics = getActivity().getResources().getDisplayMetrics();
            final int widthDp = Math.round(metrics.widthPixels / metrics.density);
            final AdSize adaptive = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(getActivity(), widthDp);
            if (adaptive != null) return adaptive;
        } catch (Throwable ignored) {
            // fall through to the standard size
        }
        return AdSize.BANNER;
    }

    private void loadInterstitial() {
        // No unit id means no full-screen ad at all: the app carries on with its banner and nothing else.
        if (AdMobIds.INTERSTITIAL_UNIT.isEmpty()) return;
        if (loadingInterstitial || interstitial != null) return;
        try {
            loadingInterstitial = true;
            InterstitialAd.load(
                getContext(),
                AdMobIds.INTERSTITIAL_UNIT,
                new AdRequest.Builder().build(),
                new InterstitialAdLoadCallback() {
                    @Override
                    public void onAdLoaded(InterstitialAd ad) {
                        loadingInterstitial = false;
                        interstitial = ad;
                        noteAttempt("interstitial", AdMobIds.INTERSTITIAL_UNIT, true, "");
                    }

                    @Override
                    public void onAdFailedToLoad(LoadAdError error) {
                        // No fill, no network, no ad: the next break point tries again.
                        loadingInterstitial = false;
                        interstitial = null;
                        noteAttempt("interstitial", AdMobIds.INTERSTITIAL_UNIT, false, error == null ? "" : (error.getCode() + ": " + error.getMessage()));
                    }
                }
            );
        } catch (Throwable ignored) {
            loadingInterstitial = false;
        }
    }

    /** سياسة الإعلانات من الويب: نفس شرط الترخيص اللي بيحكم الشريط. */
    @PluginMethod
    public void setAdsEnabled(PluginCall call) {
        final boolean enabled = call.getBoolean("enabled", true);
        adsEnabled = enabled;
        try {
            prefs().edit().putBoolean(KEY_ADS_ENABLED, enabled).apply();
        } catch (Throwable ignored) {
            // السياسة هتتقرأ من الويب تاني في التشغيل الجاي
        }
        if (!enabled) {
            wantBanner = false;
            try {
                final AdView view = banner;
                if (view != null) getActivity().runOnUiThread(() -> view.setVisibility(View.GONE));
            } catch (Throwable ignored) {
                // مفيش شريط أصلًا
            }
        } else {
            /**
             * **السياسة رجعت تسمح** (٢٧ ديسمبر ٢٠٢٦): القيمة المحفوظة كانت `false` وبتتقري في
             * `load()` قبل ما الويب يعرف الترخيص، فالشريط بيفضل مخفي والبرنامج يبان من غير إعلانات
             * على جهاز مجاني. لما الويب يقول مسموح، الشريط يرجع لو الصفحة طالباه، والجدولة تتفك
             * عشان إعلان فتح التطبيق يرجع من التشغيل الجاي.
             */
            appOpenScheduled.set(false);
            try {
                if (wantBanner) {
                    createBanner();
                    final AdView view = banner;
                    if (view != null) getActivity().runOnUiThread(() -> view.setVisibility(View.VISIBLE));
                }
            } catch (Throwable ignored) {
                // الشريط هيرجع مع أول نداء showBanner
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void showBanner(PluginCall call) {
        wantBanner = true;
        try {
            // The page can ask before the view exists (it is built on the UI thread at start-up), and
            // a view that failed to build once is tried again here rather than never.
            createBanner();
            final AdView view = banner;
            if (view != null) getActivity().runOnUiThread(() -> view.setVisibility(View.VISIBLE));
        } catch (Throwable ignored) {
            // the screen simply has no banner
        }
        final JSObject out = new JSObject();
        try {
            final AdView view = banner;
            final float density = getActivity().getResources().getDisplayMetrics().density;
            final int px = view != null && view.getHeight() > 0 ? view.getHeight() : Math.round(50 * density);
            out.put("height", Math.round(px / density));
        } catch (Throwable ignored) {
            out.put("height", 50);
        }
        call.resolve(out);
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        wantBanner = false;
        try {
            final AdView view = banner;
            if (view != null) getActivity().runOnUiThread(() -> view.setVisibility(View.GONE));
        } catch (Throwable ignored) {
            // nothing to hide
        }
        call.resolve();
    }

    /**
     * Shows the full-screen ad if one is ready, at most once every few minutes. Answers
     * {shown: true|false} and always resolves: the web app never waits for this to continue.
     */
    @PluginMethod
    public void showInterstitial(PluginCall call) {
        final JSObject result = new JSObject();
        result.put("shown", false);
        try {
            final long now = System.currentTimeMillis();
            final InterstitialAd ad = interstitial;
            if (ad == null || now - lastShownAt < MIN_GAP_MS) {
                loadInterstitial();
                call.resolve(result);
                return;
            }
            interstitial = null;
            lastShownAt = now;
            ad.setFullScreenContentCallback(
                new FullScreenContentCallback() {
                    @Override
                    public void onAdDismissedFullScreenContent() {
                        loadInterstitial();
                    }

                    @Override
                    public void onAdFailedToShowFullScreenContent(AdError error) {
                        loadInterstitial();
                    }
                }
            );
            getActivity().runOnUiThread(() -> {
                try {
                    ad.show(getActivity());
                } catch (Throwable ignored) {
                    loadInterstitial();
                }
            });
            result.put("shown", true);
        } catch (Throwable ignored) {
            // an ad that cannot show is not news the rep needs
        }
        call.resolve(result);
    }

    /**
     * **آخر محاولة تحميل إعلان** (٢٥ ديسمبر ٢٥٢٦): بنسجّل النوع والوحدة والنتيجة وكود الخطأ من الـSDK
     * في SharedPreferences، وبنعرضها في شاشة «عن البرنامج». من غير السطر ده، «مفيش إعلانات» مش
     * بيتفرّق بين عيب في البناء وحساب AdMob مش جاهز أو «no fill».
     */
    private void noteAttempt(String type, String unit, boolean ok, String detail) {
        try {
            prefs().edit()
                .putString("lastType", type)
                .putString("lastUnit", unit)
                .putString("lastOk", ok ? "1" : "0")
                .putString("lastDetail", detail == null ? "" : detail)
                .putString("lastAt", String.valueOf(System.currentTimeMillis()))
                .apply();
        } catch (Throwable ignored) {
            // diagnostics must never break an ad call
        }
    }

    /** {type, unit, ok, detail, at} — آخر محاولة تحميل، أو {} لو لسه مفيش. */
    @PluginMethod
    public void getLastAttempt(PluginCall call) {
        final JSObject out = new JSObject();
        try {
            out.put("type", prefs().getString("lastType", ""));
            out.put("unit", prefs().getString("lastUnit", ""));
            out.put("ok", "1".equals(prefs().getString("lastOk", "")));
            out.put("detail", prefs().getString("lastDetail", ""));
            out.put("at", prefs().getString("lastAt", ""));
        } catch (Throwable ignored) {
            // an empty answer is fine
        }
        call.resolve(out);
    }
}
