package com.almandoub.app;

import android.content.Context;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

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

    private AdView banner;
    private InterstitialAd interstitial;
    private boolean loadingInterstitial = false;
    private long lastShownAt = 0L;

    @Override
    public void load() {
        if (AdMobIds.APP_ID.isEmpty() || AdMobIds.BANNER_UNIT.isEmpty()) return;
        try {
            final Context context = getContext();
            // Initialisation is asynchronous and off the UI path: the app is usable while it runs.
            MobileAds.initialize(context, status -> {});
            createBanner();
            loadInterstitial();
        } catch (Throwable ignored) {
            // An ad system that cannot start is not a reason for the app not to.
        }
    }

    /**
     * The banner is added under the web view, not on top of it: the page shrinks by the banner's
     * height, so nothing the rep is reading or tapping is ever covered.
     */
    private void createBanner() {
        try {
            getActivity().runOnUiThread(() -> {
                try {
                    final AdView view = new AdView(getActivity());
                    view.setAdUnitId(AdMobIds.BANNER_UNIT);
                    view.setAdSize(anchoredSize());
                    view.setVisibility(View.GONE);
                    view.setBackgroundColor(0x00000000);

                    final View web = getBridge().getWebView();
                    final ViewGroup parent = web == null ? null : (ViewGroup) web.getParent();
                    if (parent instanceof LinearLayout) {
                        parent.addView(
                            view,
                            new LinearLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.WRAP_CONTENT
                            )
                        );
                    } else if (parent != null) {
                        final FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                            Gravity.BOTTOM
                        );
                        parent.addView(view, params);
                    } else {
                        return;
                    }
                    banner = view;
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
                    }

                    @Override
                    public void onAdFailedToLoad(LoadAdError error) {
                        // No fill, no network, no ad: the next break point tries again.
                        loadingInterstitial = false;
                        interstitial = null;
                    }
                }
            );
        } catch (Throwable ignored) {
            loadingInterstitial = false;
        }
    }

    @PluginMethod
    public void showBanner(PluginCall call) {
        try {
            final AdView view = banner;
            if (view != null) getActivity().runOnUiThread(() -> view.setVisibility(View.VISIBLE));
        } catch (Throwable ignored) {
            // the screen simply has no banner
        }
        call.resolve();
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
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
}
