package com.almandoub.app;

/**
 * The Amazon build ships without any ad library, so there is no ad plugin to register.
 *
 * MainActivity calls this in both flavors; here it does nothing. Amazon's Content Policy Validation
 * rejected the 1.6.3 build over the ad-network library itself, so the amazon flavor has no
 * play-services-ads dependency, no AdMobPlugin source, no ad id in the manifest, and nothing in the
 * web bundle that asks for an ad.
 */
final class AdMobRegistration {
    private AdMobRegistration() {}

    static void register(MainActivity activity) {
        // No ads in this build.
    }
}
