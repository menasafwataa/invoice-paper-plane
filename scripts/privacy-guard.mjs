#!/usr/bin/env node
/**
 * **حارس الخصوصية** (ob-105): يمنع رجوع بيانات ناس حقيقية للريبو.
 *
 * بيشتغل على الشجرة نفسها، وبيفشل (exit 1) لو لقى:
 * ١) **اسم متسند لحقل داتا** — `party_name`/`customer_name`/`partyName`/`customerName` بقيمة عربية
 *    في ملف **مش تست**. ده المسار اللي بيحوّل اسم عميل لداتا في الكود.
 * ٢) **رقم موبايل مصري أو بريد إلكتروني** في ملف مش تست (بيانات تواصل ناس).
 * ٣) **أي اسم** من ملف الأسماء لو موجود — `PRIVACY_NAMES_FILE` أو `/downloads/ob105-people.txt`.
 *    القايمة **مش في الريبو** (هي نفسها بيانات)، ولو مش موجودة السكربت **بيقوله** ومش بيتخطّى بالسكوت.
 *
 * الاستخدام: node scripts/privacy-guard.mjs   (بيرجّع 0 سليم · 1 فيه مخالفة)
 * ملاحظة: بيطبع **عدد ومسار** بس — مش القيمة اللي لقاها، عشان السجل نفسه ما يبقاش تسريب.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const SKIP_DIR = new Set(["node_modules", ".git", "dist", "build", ".output"]);
// **ملفات التست والـfixtures مستثناة**: بياناتها تجريبية بطبيعتها، والقاعدة اللي طلبها الوالد
// هي منع الأسماء في **ملفات الإنتاج**. القايمة برضه بتتفحص في ملفات الإنتاج بس.
const isTest = (p) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) || p.includes("/__tests__/") || p.includes("/__fixtures__/");

function walk(dir, out = []) {
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    if (SKIP_DIR.has(name)) continue;
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push(full);
  }
  return out;
}

const AR = "\\u0600-\\u06FF";
const dataName = new RegExp(
  `(party_name|customer_name|partyName|customerName)\\s*[:=]\\s*["'\`][^"'\`]*[${AR}]`,
);
const phone = /(?<!\d)01[0125]\d{8}(?!\d)/;
// **أرقام الشكل بس** (٠١٠٠٠٠٠٠٠٠٠ · ٠١٠١٢٣٤٥٦٧٨): أمثلة في التعليقات والاختبارات، مش رقم حد.
const phonePlaceholder = /^01[0125](0{8}|12345678|23456789|98765432)$/;
const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const emailAllowed = /@(example\.(com|org|net)|test\.|localhost)/i;
/**
 * **استثناءات مكتوبة بسبب** — كل واحد هنا مقصود ومش بيانات شخص:
 * · `almandoubapp@gmail.com` = بريد دعم البرنامج نفسه (ثابت في `settings.tsx`).
 * · `internal-accounts.ts` = أسماء حسابات داخلية (خزنة/تحويلات/جرد)، مش ناس.
 */
const fileAllowed = new Set(["src/lib/internal-accounts.ts"]);

const namesFile = process.env.PRIVACY_NAMES_FILE || "/downloads/ob105-people.txt";
let names = [];
if (existsSync(namesFile)) {
  names = readFileSync(namesFile, "utf8").split("\n").map((s) => s.trim()).filter((s) => s.length >= 6);
} else {
  // **مش صامت**: من غير القايمة الفحص ناقص (مش بيدوّر على الأسماء نفسها) — ولازم يبان كده.
  console.log(`⚠ تحذير: قايمة الأسماء مش موجودة (${namesFile}) — الفحص ناقص: اتفحصت قواعد حقل الداتا وأرقام التواصل بس، **مفيش فحص على الأسماء نفسها**.`);
  if (process.env.PRIVACY_STRICT === "1") {
    console.error("✗ PRIVACY_STRICT=1 والقايمة مش موجودة — الفحص الناقص ما بيعدّيش.");
    process.exit(1);
  }
}

const violations = [];
for (const file of walk(SRC)) {
  const rel = relative(ROOT, file);
  const test = isTest(rel);
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch { continue; }
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (!test) {
      if (dataName.test(line)) violations.push({ rel, line: i + 1, rule: "اسم في حقل داتا" });
      const ph = line.match(phone);
      if (ph && !phonePlaceholder.test(ph[0])) violations.push({ rel, line: i + 1, rule: "رقم موبايل" });
      const m = line.match(email);
      const support = m && m[0].toLowerCase() === "almandoubapp@gmail.com";
      if (m && !support && !emailAllowed.test(m[0])) violations.push({ rel, line: i + 1, rule: "بريد إلكتروني" });
    }
    if (!test && !fileAllowed.has(rel)) {
      for (const n of names) {
        if (line.includes(n)) { violations.push({ rel, line: i + 1, rule: "اسم من القايمة" }); break; }
      }
    }
  });
}

if (violations.length) {
  const byRule = violations.reduce((a, v) => ((a[v.rule] = (a[v.rule] || 0) + 1), a), {});
  console.error(`✗ حارس الخصوصية: ${violations.length} مخالفة`, byRule);
  for (const v of violations.slice(0, 40)) console.error(`  ${v.rel}:${v.line} — ${v.rule}`);
  process.exit(1);
}
console.log(`✓ حارس الخصوصية: مفيش مخالفات (${names.length} اسم في القايمة).`);
