package com.almandoub.app;

/**
 * The one place the ad IDs live. Change them here and nowhere else.
 *
 * The three values below are Google's official TEST ids: they serve test ads to any device and pay
 * nothing, which is exactly what a build under test should show. To go live, replace each one with
 * the matching value from Mena's AdMob account:
 *
 *   APP_ID            AdMob → Apps → المندوب → App settings → App ID
 *                     ("ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY", note the tilde)
 *   BANNER_UNIT       AdMob → Apps → المندوب → Ad units → the banner unit → Ad unit ID
 *                     ("ca-app-pub-XXXXXXXXXXXXXXXX/NNNNNNNNNN")
 *   INTERSTITIAL_UNIT AdMob → Apps → المندوب → Ad units → the interstitial unit → Ad unit ID
 *
 * android-apk/build.sh reads APP_ID out of this file and writes it into the Android manifest, so the
 * two can never disagree. An empty string switches ads off completely: the app then runs exactly as
 * it does today, with no ad view and no SDK call.
 */
final class AdMobIds {
    /** Google's test app id. Replace with Mena's before release. */
    static final String APP_ID = "ca-app-pub-3940256099942544~3347511713";

    /** Google's test banner unit. Replace with Mena's before release. */
    static final String BANNER_UNIT = "ca-app-pub-3940256099942544/6300978111";

    /** Google's test interstitial unit. Replace with Mena's before release. */
    static final String INTERSTITIAL_UNIT = "ca-app-pub-3940256099942544/1033173712";

    private AdMobIds() {}
}
