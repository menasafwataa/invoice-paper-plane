import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The Android app is the published site in a native shell: the same build the browser gets, so a
 * fix published on Lovable reaches the phone without shipping a new APK.
 *
 * appId is the package name the user approved; it cannot change after the first upload to Play.
 */
const config: CapacitorConfig = {
  appId: "com.almandoub.app",
  appName: "المندوب",
  // The app loads the published site, so there is no local copy of the pages to keep in step.
  server: {
    url: "https://invoice-paper-plane.lovable.app",
    androidScheme: "https",
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    // The invoice screens are built for a phone; letting the WebView resize with the keyboard is
    // what keeps the price field visible while typing.
    adjustMarginsForEdgeToEdge: "auto",
  },
};

export default config;
