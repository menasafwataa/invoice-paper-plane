#!/usr/bin/env node
/**
 * بناء قاعدة من الصفر بالترتيب الصح.
 *
 * الميجريشنز نوعين: Drizzle (بيعمل الجداول) وSupabase (بيفترض إنها موجودة). الترتيب الأبجدي على
 * الأسماء وحدها بيخلط الاتنين، وقاعدة فاضية بتفشل في ٧٨ ميجريشن (مراجعة على PGlite، 18 ديسمبر 2026).
 * الملف `migrations.order` هو مصدر الترتيب، والسكربت ده بيمشي عليه بالحرف.
 *
 * الاستخدام:
 *   DATABASE_URL=postgres://... node scripts/db-build.mjs          # على قاعدة حقيقية
 *   node scripts/db-build.mjs --check                                # يتحقق من الملف بس، من غير قاعدة
 *
 * `--check` بيشتغل من غير أي اتصال: بيتأكد إن كل ملف في `migrations.order` موجود، وإن كل ملف
 * `.sql` في المجلدين مذكور مرة واحدة بالظبط. ده اللي يمنع ملف جديد يضاف وينسى من الترتيب.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const orderPath = join(root, "migrations.order");
if (!existsSync(orderPath)) {
  console.error("مفيش migrations.order — مفيش ترتيب، ومفيش بناء.");
  process.exit(1);
}
const files = readFileSync(orderPath, "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));

const checkOnly = process.argv.includes("--check");
const problems = [];
for (const f of files) if (!existsSync(join(root, f))) problems.push(`مذكور ومش موجود: ${f}`);

const onDisk = [];
for (const dir of ["drizzle/migrations", "supabase/migrations"]) {
  for (const f of readdirSync(join(root, dir))) if (f.endsWith(".sql")) onDisk.push(`${dir}/${f}`);
}
for (const f of onDisk) {
  const n = files.filter((x) => x === f).length;
  if (n === 0) problems.push(`موجود ومش في الترتيب: ${f}`);
  if (n > 1) problems.push(`متكرر في الترتيب: ${f}`);
}

if (problems.length > 0) {
  console.error(`مشاكل في الترتيب (${problems.length}):`);
  for (const p of problems) console.error(" -", p);
  process.exit(1);
}
console.log(`الترتيب سليم: ${files.length} ميجريشن (${files.filter((f) => f.startsWith("drizzle/")).length} drizzle + ${files.filter((f) => f.startsWith("supabase/")).length} supabase).`);
if (checkOnly) process.exit(0);

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("محتاج DATABASE_URL (أو استخدم --check).");
  process.exit(1);
}
let pg;
try {
  ({ default: pg } = await import("pg"));
} catch {
  console.error("محتاج الحزمة `pg`: npm i -D pg");
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
let done = 0;
for (const f of files) {
  const sql = readFileSync(join(root, f), "utf8");
  try {
    await client.query(sql);
    done += 1;
  } catch (e) {
    console.error(`فشل عند ${f}: ${e.message}`);
    await client.end();
    process.exit(1);
  }
}
await client.end();
console.log(`تم: ${done} ميجريشن، صفر فشل.`);
