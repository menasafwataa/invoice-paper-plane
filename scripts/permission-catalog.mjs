#!/usr/bin/env node
/**
 * كشف الصلاحيات: الشاشات والأوامر من الكود نفسه، مش قايمة مكتوبة بإيد.
 *
 * بيقرا `src/routes/_authenticated/*.tsx` (كل شاشة) و`src/lib/data.ts` (كل أمر كتابة)، ويكتب
 * `src/lib/permission-catalog.generated.ts`. الشاشة اللي بتتضاف في الكود وما تتضافش في الكشف
 * بتفشّل `npm run permissions:check`، فالاختبار بيمنع الكشف إنه يقدم.
 *
 *   node scripts/permission-catalog.mjs          # يكتب الملف
 *   node scripts/permission-catalog.mjs --check  # يقارن وما بيكتبش (للاختبار والبناء)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROUTES = path.join(root, "src/routes/_authenticated");
const OUT = path.join(root, "src/lib/permission-catalog.generated.ts");

const isScreen = (f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && !f.endsWith(".orig") && f !== "route.tsx";

/** المسار اللي المستخدم بيفتحه، من اسم الملف: `index` → `/`، `$id` → `:id`. */
export function pathOf(file) {
  const route = file.replace(/\.tsx$/, "");
  if (route === "index") return "/";
  return "/" + route.replace(/\$([A-Za-z0-9_]+)/g, ":$1");
}

/** العنوان العربي من `head()` بتاع الشاشة، من غير لاحقة «— المندوب». */
function titleOf(src) {
  const m = src.match(/title:\s*"([^"]+)"/);
  return (m?.[1] ?? "").replace(/\s*—\s*المندوب\s*$/, "").trim();
}

/** مفتاح الصلاحية اللي بيقفل الشاشة: البوابة الأساسية أو `useDenied`. */
function gateOf(src) {
  const m = src.match(/PermissionGate permission="([a-z_]+)"/) ?? src.match(/useDenied\("([a-z_]+)"/);
  return m?.[1] ?? null;
}

function readScreens(files) {
  return files.map((f) => {
    const src = fs.readFileSync(path.join(ROUTES, f), "utf8");
    return { id: f.replace(/\.tsx$/, ""), file: f, path: pathOf(f), title: titleOf(src), gate: gateOf(src) };
  });
}

/**
 * الأوامر: دوال الكتابة المصدّرة من `data.ts`. الشاشات اللي بتنادي الأمر ده بتتلقّط بالبحث عن
 * اسمه في ملف الشاشة — الأمر اللي بيتنادى من الطابور بس بيطلع من غير شاشات، وده بيبان في الكشف.
 */
function readCommands(screens) {
  const src = fs.readFileSync(path.join(root, "src/lib/data.ts"), "utf8");
  const verbs = /^(save|add|update|delete|create|remove|import|restore|transfer|collect|apply|set|mark|merge|approve|reject|issue|pay|move|clear|assign|seed|close|open|send|record)/;
  const names = [...src.matchAll(/^export async function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]).filter((n) => verbs.test(n));
  const bodies = new Map(screens.map((s) => [s.id, fs.readFileSync(path.join(ROUTES, s.file), "utf8")]));
  return names.map((name) => {
    const re = new RegExp(`\\b${name}\\b`);
    const used = screens.filter((s) => re.test(bodies.get(s.id) ?? "")).map((s) => s.id);
    return { id: name, screens: used };
  });
}

function render() {
  const files = fs.readdirSync(ROUTES).filter(isScreen).sort();
  const screens = readScreens(files);
  const commands = readCommands(screens);
  const lines = [];
  lines.push("// ملف مولّد — ما تتعدلش بإيد. `node scripts/permission-catalog.mjs` بيكتبه من الكود.");
  lines.push("// كل شاشة هنا موجودة كملف في `src/routes/_authenticated/`، وكل أمر دالة كتابة في `data.ts`.");
  lines.push("");
  lines.push("export interface ScreenEntry {");
  lines.push("  /** اسم ملف الشاشة من غير `.tsx` — نفس معرّف المسار في الراوتر. */");
  lines.push("  id: string;");
  lines.push("  path: string;");
  lines.push("  /** العنوان العربي اللي الشاشة بتقوله في `head()`. */");
  lines.push("  title: string;");
  lines.push("  /** مفتاح الصلاحية اللي بيقفل الشاشة كلها، أو null لو مفتوحة لكل مستخدم. */");
  lines.push("  gate: string | null;");
  lines.push("}");
  lines.push("");
  lines.push("export interface CommandEntry {");
  lines.push("  /** اسم دالة الكتابة في `data.ts`. */");
  lines.push("  id: string;");
  lines.push("  /** الشاشات اللي بتنادي الأمر ده. */");
  lines.push("  screens: string[];");
  lines.push("}");
  lines.push("");
  lines.push("export const SCREENS: ScreenEntry[] = [");
  for (const s of screens) {
    lines.push(`  { id: ${JSON.stringify(s.id)}, path: ${JSON.stringify(s.path)}, title: ${JSON.stringify(s.title)}, gate: ${s.gate ? JSON.stringify(s.gate) : "null"} },`);
  }
  lines.push("];");
  lines.push("");
  lines.push("export const COMMANDS: CommandEntry[] = [");
  for (const c of commands) {
    lines.push(`  { id: ${JSON.stringify(c.id)}, screens: [${c.screens.map((x) => JSON.stringify(x)).join(", ")}] },`);
  }
  lines.push("];");
  lines.push("");
  return lines.join("\n");
}

const text = render();
if (process.argv.includes("--check")) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (current !== text) {
    console.error("permission-catalog: الكشف مش مطابق للكود. شغّل `node scripts/permission-catalog.mjs`.");
    process.exit(1);
  }
  console.log("permission-catalog: مطابق للكود.");
} else {
  fs.writeFileSync(OUT, text);
  const screens = (text.match(/^  \{ id: ".*gate:/gm) ?? []).length;
  const commands = (text.match(/^  \{ id: ".*screens: \[/gm) ?? []).length;
  console.log(`permission-catalog: ${screens} شاشة · ${commands} أمر → ${path.relative(root, OUT)}`);
}
