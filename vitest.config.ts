import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    /**
     * **قياس الذاكرة محتاج `gc` حقيقي** (٢٧ ديسمبر ٢٠٢٦): تست الاسترجاع بيقيس فرق الـheap بعد
     * استرجاع ٦٥ ألف صف، والرقم كان بيتقاس قبل ما الـGC يشتغل — ٩٫٧ ميجا على الجهاز و١٣٫٩ على
     * runner الـCI بنفس الكوميت، فالتست بقى بيتفشل على السيرفر من غير أي عيب في الكود. مع
     * `--expose-gc` التست بينضّف قبل القياس، والحد (١٢) يبقى معنى حقيقي: نسخة تانية من الصفوف.
     */
    poolOptions: {
      forks: { execArgv: ["--expose-gc"] },
      threads: { execArgv: ["--expose-gc"] },
    },
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  // **ملف sql.js كان بيتقرا كـURL ومرفوض في التستات** (٢٠ ديسمبر ٢٠٢٦): `?url` بيحتاج الملف
  // يتقرا من برّه جذر المشروع، والـfs الافتراضي بيرفضه ⇒ `src/lib/legacy/*` و`app-routing` كانوا
  // بيفشلوا عند أي حد ما عنده إعداد محلي. ده إعداد تستات بس، مش بيدخل البناء.
  assetsInclude: ["**/*.wasm"],
  server: { fs: { strict: false } },
});
