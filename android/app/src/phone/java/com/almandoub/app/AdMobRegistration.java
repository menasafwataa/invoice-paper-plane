package com.almandoub.app;

/**
 * The one line that ties the ad plugin to the activity, written once per flavor.
 *
 * The phone flavor has ads, so this is where AdMobPlugin gets registered. The amazon flavor has no
 * ad library at all and its copy of this file registers nothing (src/amazon/java/...), which is what
 * lets MainActivity stay identical in both builds instead of the amazon build carrying a broken
 * reference to a plugin it does not ship.
 */
final class AdMobRegistration {
    private AdMobRegistration() {}

    static void register(MainActivity activity) {
        activity.registerPlugin(AdMobPlugin.class);
    }
}
