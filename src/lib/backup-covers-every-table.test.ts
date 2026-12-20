import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKUP_COVERAGE, BACKUP_TABLES, KEEP_LOCAL } from "./backup";

/**
 * النسخة الاحتياطية لازم تشيل **كل** جدول البرنامج بيعمل عليه `create table`.
 *
 * البرنامج رايح يبقى محلي بالكامل، والنسخة على الموبايل هي الأمان الوحيد. جدول واحد ناقص = جزء من
 * شغل مينا ما بيرجعش بعد أي استرجاع، وده مش بيبان غير في اليوم اللي يحتاجه.
 *
 * **ليه الحارس اتغيّر (٢٠ ديسمبر ٢٠٢٦):** النسخة القديمة كانت بتدوّر على `supabase.from("...")`
 * في `src` بس. أي جدول بيتقرا أو بيتكتب من دالة SQL (RPC) مكان بيبان لها، وكانت **ستة** جداول
 * (`invoice_number_blocks`, `invoice_saves`, `platform_admins`, `user_active_session`,
 * `user_scope`, `user_device_scope`) بره التصدير والتست أخضر. حارس بيسيب جداول مستخبية وراه أسوأ
 * من مفيش حارس: بيدّي طمأنينة كاذبة. دلوقتي الحارس بيمشي على `create table` في الميجريشنز نفسها،
 * فجدول جديد في القاعدة وما اتضافش للتصدير (أو لاستثناء مكتوب السبب) بيفشل التست.
 *
 * الاستثناءات مكتوبة بقصد وسببها جنبها.
 */
const ROOT = process.cwd();
const MIGRATION_DIRS = ["drizzle/migrations", "supabase/migrations"];

/** جداول مش بتتحفظ، وكل واحد ليه سبب مكتوب. */
const EXCLUDED: Record<string, string> = {
  // أكواد انضمام الفريق: بتخص السيرفر، وبتموت مع القطع، واسترجاعها مش بيعمل حاجة.
  company_join_codes: "server-only team codes",
  // إحصائيات تركيب: قياس عن بُعد، مش بيانات مينا.
  // قياس عن بُعد (عدّاد التركيبات): صف لكل جهاز/نسخة، مالوش أي علاقة بحساب أو بمستند.
  install_pings: "telemetry: one row per device and version, nothing about the account",
  // مساحة عمل مؤقتة لاستيراد البرنامج القديم: الاستيراد بيكتب نتيجته في الجداول الحقيقية، والاحتفاظ
  // بالمساحة المؤقتة ممكن يخلي استيراد نصّه خلص يتعاد.
  import_staging: "scratch space for one import run",
  // **عرض مش جدول**: `products_with_cost` بتحسب تكلفة الصنف من سطور الفواتير — تتكوّن من الجداول
  // اللي بتتصدّر أصلًا، فتصديرها بيكرّر نفس الأرقام في نسخة ممكن ترجع تكلفة قديمة.
  products_with_cost: "a view computed from products and invoice lines, not a table of its own",
  // حجز أرقام الفواتير: بيترجع من نفسه — الاسترجاع بياخد عدّاد الشركة من أكبر رقم على الحساب
  // (`restore_extra_v2`)، والأرقام بتتحجز من جديد عند أول فاتورة. مفيش رقم بيتكرر.
  invoice_number_blocks: "rebuilt from the company's biggest invoice number on restore",
  // مفاتيح منع تكرار الحفظة الواحدة: بتمنع حفظ نفس الفاتورة مرتين في نفس اللحظة، ومالهاش معنى بعد
  // استرجاع (الفاتورة نفسها بقت موجودة أو لأ).
  invoice_saves: "per-save idempotency keys, meaningless after a restore",
  // صلاحية منصة (فريق البرنامج نفسه)، مش بيانات شركة.
  platform_admins: "platform-level role, not company data",
  // جلسة الجهاز الواحد: بتتعمل من جديد عند أول فتح.
  user_active_session: "recreated on the next sign-in",
  // نطاق المستخدم (شركة/فرع): `my_company_id()` بترجع لـ`company_members` لما الصف مش موجود.
  user_scope: "user scope; my_company_id() falls back to company_members",
  // نطاق الجهاز: بيتعمل من جديد عند أول فتح.
  user_device_scope: "recreated on the next open",
};

/** تعليقات SQL بتتكلم عن `create table` من غير ما تعمله — تتشال قبل القراءة. */
function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

/** الجداول اللي الميجريشنز بتعملها فعلًا (بعد شيل اللي اتعملها `drop table`). */
function liveTables(): string[] {
  const created = new Set<string>();
  const dropped = new Set<string>();
  for (const dir of MIGRATION_DIRS) {
    let names: string[] = [];
    try {
      names = readdirSync(resolve(ROOT, dir)).filter((f) => f.endsWith(".sql"));
    } catch {
      continue;
    }
    for (const name of names) {
      const sql = stripComments(readFileSync(resolve(ROOT, dir, name), "utf8"));
      for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_0-9]+)"?/gi)) {
        created.add(m[1]!.toLowerCase());
      }
      for (const m of sql.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?"?([a-z_0-9]+)"?/gi)) {
        dropped.add(m[1]!.toLowerCase());
      }
    }
  }
  return [...created].filter((t) => !dropped.has(t)).sort();
}

/** الجداول اللي كود البرنامج بيقرا/بيكتب فيها مباشرة — الحارس التاني، مش بديل. */
function usedTables(): string[] {
  const set = new Set<string>();
  const files = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) out.push(...files(path));
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
    }
    return out;
  };
  for (const path of files(resolve(ROOT, "src"))) {
    const text = readFileSync(path, "utf8");
    for (const m of text.matchAll(/(?:supabase\s*\.\s*from|fromAny)\(\s*"([a-z_]+)"/g)) set.add(m[1]!);
  }
  return [...set].sort();
}

describe("النسخة الاحتياطية بتغطي كل جدول في القاعدة", () => {
  const tables = liveTables();

  it("الحارس بيقرا جداول الميجريشنز فعلًا — مش أعمى", () => {
    expect(tables.length).toBeGreaterThan(30);
    expect(tables).toContain("invoices");
    expect(tables).toContain("invoice_items");
    expect(tables).toContain("product_stock");
  });

  it("كل جدول في القاعدة بيتحفظ، أو في استثناء مكتوب السبب", () => {
    const covered = new Set([...BACKUP_COVERAGE, ...Object.keys(EXCLUDED)]);
    expect(tables.filter((t) => !covered.has(t))).toEqual([]);
  });

  it("كل استثناء ليه سبب مكتوب", () => {
    for (const [table, reason] of Object.entries(EXCLUDED)) {
      expect(reason.trim().length, `الاستثناء ${table} مالوش سبب`).toBeGreaterThan(10);
    }
  });

  it("كل جدول البرنامج بيستخدمه مباشرة موجود في التصدير أو في الاستثناءات", () => {
    const exported = new Set([...BACKUP_COVERAGE, ...Object.keys(EXCLUDED)]);
    expect(usedTables().filter((t) => !exported.has(t))).toEqual([]);
  });

  it("سجل المخزون والإشعارات داخل التصدير — من غيرهم تاريخ المخزون بيضيع", () => {
    expect(BACKUP_TABLES).toContain("stock_movements");
    expect(BACKUP_TABLES).toContain("notifications");
  });

  it("آخر عشر نسخ محفوظة على التليفون (قرار مينا، ٦ ديسمبر ٢٠٢٦)", () => {
    expect(KEEP_LOCAL).toBe(10);
  });
});
