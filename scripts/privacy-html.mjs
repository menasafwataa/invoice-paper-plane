#!/usr/bin/env node
/**
 * يولّد `public/privacy.html` من `src/routes/privacy.tsx` — نفس النصوص بالحرف.
 *
 * الصفحة المنشورة على GitHub Pages (اللي المتاجر بتشاور عليها) كانت نسخة قديمة مكتوبة بالإيد
 * (٧ أقسام، من غير الكاميرا ولا معرّف الجهاز). السياسة الحقيقية جوه البرنامج (١١ قسم). الملف ده
 * بيقرا نفس المصفوفة اللي الشاشة بتعرضها ويكتب الـHTML منها، فالنسختين ما يتفرّقوش تاني.
 *
 *   node scripts/privacy-html.mjs          # يكتب public/privacy.html
 *   node scripts/privacy-html.mjs --check  # يتأكد إن الملف المنشور مطابق للكود (بيفشل لو لأ)
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const src = readFileSync(join(root, "src/routes/privacy.tsx"), "utf8");
const start = src.indexOf("const SECTIONS: Block[] = ");
if (start < 0) throw new Error("مفيش SECTIONS في privacy.tsx");
const open = src.indexOf("= [", start) + 2;
let depth = 0;
let end = -1;
for (let i = open; i < src.length; i++) {
  const ch = src[i];
  if (ch === "[") depth++;
  else if (ch === "]") {
    depth--;
    if (depth === 0) {
      end = i;
      break;
    }
  }
}
if (end < 0) throw new Error("مش لاقي آخر المصفوفة");
// المصفوفة نص عادي (مفيش TypeScript جواها) — بتتقرا كـJS.
const SECTIONS = new Function(`return ${src.slice(open, end + 1)}`)();
const updated = /const UPDATED = "([^"]*)"/.exec(src)?.[1] ?? "";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const body = SECTIONS.map(
  (s, i) => `  <section>\n    <h2>${i + 1}. ${esc(s.h)}</h2>\n    <ul>\n${s.items.map((it) => `      <li>${esc(it)}</li>`).join("\n")}\n    </ul>\n  </section>`,
).join("\n");

const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>سياسة الخصوصية — المندوب</title>
<meta name="description" content="ما يجمعه تطبيق المندوب من بيانات، وكيف يستخدمها ويحميها، وكيف تحذفها.">
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;line-height:1.9;margin:0;background:#faf9f7;color:#1c1917}
  main{max-width:820px;margin:0 auto;padding:24px 18px 64px}
  h1{font-size:1.6rem;margin:0 0 4px}
  .meta{color:#78716c;font-size:.9rem;margin-bottom:24px}
  h2{font-size:1.1rem;margin:26px 0 8px;padding-bottom:6px;border-bottom:1px solid #e7e5e4}
  ul{margin:0;padding-inline-start:20px}
  li{margin:6px 0}
  footer{margin-top:36px;color:#78716c;font-size:.85rem}
</style>
</head>
<body>
<main>
  <h1>سياسة الخصوصية — المندوب</h1>
  <p class="meta">آخر تحديث: ${esc(updated)}</p>
${body}
  <footer>للتواصل بخصوص الخصوصية أو حذف البيانات: واتساب ‎+201227525066</footer>
</main>
</body>
</html>
`;

const out = join(root, "public/privacy.html");
if (process.argv.includes("--check")) {
  const now = existsSync(out) ? readFileSync(out, "utf8") : "";
  if (now !== html) {
    console.error("public/privacy.html مش مطابق لـprivacy.tsx — شغّل node scripts/privacy-html.mjs");
    process.exit(1);
  }
  console.log(`السياسة مطابقة: ${SECTIONS.length} قسم.`);
  process.exit(0);
}
writeFileSync(out, html);
console.log(`اتكتب ${out} — ${SECTIONS.length} قسم، ${html.length} حرف.`);
