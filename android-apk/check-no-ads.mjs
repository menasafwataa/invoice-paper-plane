// تأكيد إن نسخة أمازون فعلًا من غير إعلانات: يمر على ملفات الويب المبنية ويقرا المانيفست والـgradle.
// بيتشغل بعد بناء `ADS=off`، وبيفشل لو لقى أي أثر لإعلان.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";


const ROOT = process.argv[2] || ".";
const FORBIDDEN = [
  ["ca-app-pub-", "معرّف AdMob"],
  ["play-services-ads", "مكتبة إعلانات جوجل"],
  ["AdMobIds", "ملف معرّفات الإعلانات"],
  ["registerPlugin(AdMobPlugin.class)", "تسجيل plugin الإعلانات"],
  ["com.google.android.gms.ads.APPLICATION_ID", "معرّف التطبيق في المانيفست"],
];

// ملفات الـplugin نفسها: وجودها في مصادر التطبيق معناه إن الإعلان رجع (Build لـ3b30365 وقف عليها).
const FORBIDDEN_FILES = [
  "android/app/src/main/java/com/almandoub/app/AdMobPlugin.java",
  "android/app/src/main/java/com/almandoub/app/AdMobIds.java",
];

const files = [];
const at = (rel) => join(ROOT, rel);
const walk = (dir) => {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(js|mjs|html|json|css|xml|gradle|java|txt)$/.test(name)) files.push(p);
  }
};
for (const dir of ["www", "android/app/src/main"]) walk(at(dir));
// gradle و MainActivity ملفات مفردة مش مجلدات
const singles = ["android/app/build.gradle", "android/app/src/main/java/com/almandoub/app/MainActivity.java"];
for (const f of singles) if (existsSync(at(f))) files.push(at(f));

const hits = [];
for (const rel of FORBIDDEN_FILES) {
  if (existsSync(join(ROOT, rel))) hits.push(`${join(ROOT, rel)}: ملف plugin الإعلانات موجود في مصادر التطبيق`);
}
for (const f of files) {
  let text = "";
  try { text = readFileSync(f, "utf8"); } catch { continue; }
  for (const [needle, why] of FORBIDDEN) if (text.includes(needle)) hits.push(`${f}: ${why} (${needle})`);
}
if (hits.length) {
  console.error("AD-FREE BUILD HAS ADS IN IT:\n" + hits.join("\n"));
  process.exit(1);
}
console.log(`ad-free build is clean: ${files.length} files checked, no ad ids, no ads sdk, no plugin`);
