// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// The Android build (android-apk/build.sh) sets APK_BUILD=1 to get a static copy of the app:
// one HTML shell plus the scripts, which the APK carries inside itself so it opens with no network.
// The published site is built without it and is unchanged.
const apk = process.env["APK_BUILD"] === "1";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    ...(apk ? { spa: { enabled: true } } : {}),
  },
  // `__APK_SPA__` بيوصّل للكود إن ده بناء SPA (الـAPK)، فالصفحة المحفوظة تبقى القالب بس من غير
  // محتوى متعمول لمسار. الموقع المنشور (من غير APK_BUILD) ما بيتغيّرش.
  ...(apk ? { vite: { define: { __APK_SPA__: "true" } } } : {}),
});
