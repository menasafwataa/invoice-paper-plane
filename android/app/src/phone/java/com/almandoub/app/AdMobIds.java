package com.almandoub.app;

/**
 * The one place the ad IDs live. Change them here and nowhere else.
 *
 * The three values below are Mena's real ids from his AdMob account. To go back to test ads (Google's
 * test ids serve a test ad to any device and pay nothing), swap them for:
 *   APP_ID            ca-app-pub-3940256099942544~3347511713
 *   BANNER_UNIT       ca-app-pub-3940256099942544/6300978111
 *   INTERSTITIAL_UNIT ca-app-pub-3940256099942544/1033173712
 *   APP_OPEN_UNIT     ca-app-pub-3940256099942544/9257395921
 *
 * Where each real value comes from:
 *
 *   APP_ID            AdMob → Apps → المندوب → App settings → App ID
 *                     ("ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY", note the tilde)
 *   BANNER_UNIT       AdMob → Apps → المندوب → Ad units → the banner unit → Ad unit ID
 *                     ("ca-app-pub-XXXXXXXXXXXXXXXX/NNNNNNNNNN")
 *   INTERSTITIAL_UNIT AdMob → Apps → المندوب → Ad units → the interstitial unit → Ad unit ID
 *   APP_OPEN_UNIT     AdMob → Apps → المندوب → Ad units → the app open unit → Ad unit ID
 *
 * android-apk/build.sh reads APP_ID out of this file and writes it into the Android manifest, so the
 * two can never disagree. An empty string switches ads off completely: the app then runs exactly as
 * it does today, with no ad view and no SDK call.
 */
final class AdMobIds {
    /** Mena's AdMob app id (AdMob ← Apps ← المندوب ← App settings). */
    static final String APP_ID = "ca-app-pub-4799854513747385~8014838222";

    /** Mena's banner unit (AdMob ← Apps ← المندوب ← Ad units). */
    static final String BANNER_UNIT = "ca-app-pub-4799854513747385/2648007650";

    /** Mena's interstitial unit (AdMob ← Apps ← المندوب ← Ad units). */
    static final String INTERSTITIAL_UNIT = "ca-app-pub-4799854513747385/7476441314";

    /**
     * Mena's app-open unit. An empty value means no app-open ad at all — the app starts exactly as it
     * does without ads; a test id or a broken id only ever costs the ad, never the launch.
     */
    static final String APP_OPEN_UNIT = "ca-app-pub-4799854513747385/4316312541";

    private AdMobIds() {}
}
