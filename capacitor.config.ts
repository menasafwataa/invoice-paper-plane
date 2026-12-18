import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The Android app carries its own copy of the web app (built by android-apk/build.sh into www), so
 * it opens with no network. Data still syncs through Supabase when there is a connection.
 *
 * appId is the package name the user approved; it cannot change after the first upload to Play.
 */
const config: CapacitorConfig = {
  appId: "com.almandoub.app",
  appName: "المندوب",
  webDir: "www",
  server: {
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
