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
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * **علامة البناء** (٢٣ ديسمبر ٢٠٢٦): المراجع كان بيسأل «أنا على أي بناء؟» وما كانش فيه جواب على
 * الشاشة، فالتحقق كان بيقف على التخمين. الرقم ده بيتحسب وقت البناء: النسخة + أول ٧ حروف من هاش
 * الكوميت، وبيظهر في شاشة «حول».
 */
function buildStamp(): string {
  let version = "";
  try {
    version = String(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version ?? "");
  } catch {
    version = "";
  }
  let hash = "";
  try {
    hash = execSync("git rev-parse --short=7 HEAD", { encoding: "utf8" }).trim();
  } catch {
    hash = "";
  }
  return [version, hash].filter(Boolean).join(" · ") || "dev";
}

// The Android build (android-apk/build.sh) sets APK_BUILD=1 to get a static copy of the app:
// one HTML shell plus the scripts, which the APK carries inside itself so it opens with no network.
// The published site is built without it and is unchanged.
const apk = process.env["APK_BUILD"] === "1";

/**
 * **قاعدة المسار** (٢٧ ديسمبر ٢٠٢٦): الصفحة بتتخدم من `menasafwataa.github.io/Almandoub-app/`،
 * والـAPK بيخدم ملفاته من جذر سيرفره المحلي. البناء الواحد ما بينفعش للاتنين: `base` = `/` خلى
 * `index.html` يطلب `/assets/index-*.js` من **جذر الدومين** — الملف بيرجع ٤٠٤ والصفحة بقت بيضا
 * (٢٧ ديسمبر، ٧:٢٢ ص). و`/Almandoub-app/` جوّه الـAPK = نفس الـ٤٠٤ بالعكس.
 *
 * فالقاعدة بتيجي من بره: بناء الويب بيمرّر `WEB_BASE=/Almandoub-app/` (build.sh)، وبناء الـAPK
 * بيسيبها فاضية فيفضل `/` زي ما كان. `import.meta.env.BASE_URL` بياخد نفس القيمة، فالراوتر
 * (`src/router.tsx`) بيعرف يشتغل تحت المجلد ده في الويب وما بيتغيّرش في الـAPK.
 */
const webBase = (process.env["WEB_BASE"] ?? "").trim() || "/";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    ...(apk ? { spa: { enabled: true } } : {}),
  },
  vite: {
    base: webBase,
    /**
     * **وقت البناء بيتحقق هنا، مش من `import.meta.env`** (٢٥ ديسمبر ٢٠٢٦): الشاشة كانت بتقول
     * «وقت البناء: dev» على ١.٩.٢٨٧/٢٨٨/٢٨٩ — المتغير `VITE_BUILD_TIME` ما بيوصلش لـ`import.meta.env`
     * في البناء ده، والقراءة بترجع undefined. القيمة هنا بتتحسب وقت البناء نفسه، فمفيش حالة «مش موجودة».
     */
    define: {
      __BUILD__: JSON.stringify(buildStamp()),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    // `__APK_SPA__` بيوصّل للكود إن ده بناء SPA (الـAPK)، فالصفحة المحفوظة تبقى القالب بس من غير
    // محتوى متعمول لمسار. الموقع المنشور (من غير APK_BUILD) ما بيتغيّرش.
    ...(apk
      ? { define: { __APK_SPA__: "true", __BUILD__: JSON.stringify(buildStamp()), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) } }
      : {}),
    // React وreact-dom في chunk واحد باسم ثابت، مش مدفونين في chunk الترجمة (٢٠ ديسمبر ٢٠٢٦).
    // كان React بيتجمّع جوه `i18n-*.js`، فأي خليط من كاش قديم بيدّي نسختين React وقت التشغيل.
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id: string) => {
            if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "vendor-react";
            return undefined;
          },
        },
      },
    },
  },
});
