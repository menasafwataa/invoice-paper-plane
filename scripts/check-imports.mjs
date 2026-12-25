#!/usr/bin/env node
/**
 * **بوابة الاستيراد** (٢٥ ديسمبر ٢٠٢٦): `vite build` مش بيعمل type-check، فـ`useAllowed is not
 * defined` في `index.tsx` عدّى البناء ووقّع الرئيسية على جهاز المستخدم. السكربت ده بيمسك بالظبط
 * الحالة دي: أي اسم بيتنادى في ملف ومش مستورد فيه. بيشتغل في أقل من ثانية، فمكانه قبل كل بناء.
 *
 * مفيش محاولة إنه يكون `tsc` — ده فحص واحد ضيّق ومقصود.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const NAMES = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["useAllowed", "useDenied", "myPermissionState", "NotAllowed", "myPermissionAllowed", "isLocalOnly", "featureUnlocked"];

const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const st = statSync(path);
    if (st.isDirectory()) walk(path);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) files.push(path);
  }
}
walk("src");

let bad = 0;
for (const path of files) {
  const text = readFileSync(path, "utf8");
  for (const name of NAMES) {
    const used = new RegExp(`(?<![\\w.])${name}\\s*\\(`).test(text) || new RegExp(`<${name}[\\s/>]`).test(text);
    if (!used) continue;
    const declared =
      new RegExp(`import[^;]*\\b${name}\\b`).test(text) ||
      new RegExp(`(function|const|class|type|interface)\\s+${name}\\b`).test(text) ||
      new RegExp(`export\\s+(function|const|class)\\s+${name}\\b`).test(text);
    if (!declared) {
      console.log(`MISSING IMPORT: ${path} uses ${name}`);
      bad += 1;
    }
  }
}
console.log(bad === 0 ? "OK — كل اسم مستخدم في ملفه مستورد" : `${bad} اسم مستخدم بلا استيراد`);
process.exit(bad === 0 ? 0 : 1);
