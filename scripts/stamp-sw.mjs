#!/usr/bin/env node
/**
 * **`sw.js` لازم يتغيّر مع كل بناء** (٢٥ ديسمبر ٢٠٢٦): المتصفح بيقارن ملف الـService Worker بايت
 * ببايت؛ لو هو هو، ما بينزّلش نسخة جديدة ولا بيمسح الكاش القديم — والباندل القديم يفضل شغال
 * والمستخدم يقول «مفيش حاجة اتصلحت». الاسم الثابت `mandoub-v3` كان بيخلّي ده يحصل في كل بناء.
 * السكربت بيحط بصمة البناء في `VERSION` قبل `vite build`.
 */
import { readFileSync, writeFileSync } from "node:fs";

const path = "public/sw.js";
const stamp = process.env.BUILD_STAMP || String(Date.now());
const src = readFileSync(path, "utf8");
const next = src.replace(/const VERSION = "mandoub-[^"]*";/, `const VERSION = "mandoub-${stamp}";`);
if (next === src && !src.includes(`mandoub-${stamp}`)) {
  console.log("تحذير: سطر VERSION في sw.js مش بالشكل المتوقع — البصمة ما اتحطّتش");
  process.exit(1);
}
writeFileSync(path, next);
console.log(`sw VERSION = mandoub-${stamp}`);
