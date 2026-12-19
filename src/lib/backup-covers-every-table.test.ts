import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKUP_COVERAGE, BACKUP_TABLES } from "./backup";

/**
 * النسخة الاحتياطية لازم تشيل **كل** جدول البرنامج بيقرا أو بيكتب فيه.
 *
 * البرنامج رايح يبقى محلي بالكامل، والنسخة على الموبايل هي الأمان الوحيد. جدول واحد ناقص = جزء من
 * شغل مينا ما بيرجعش بعد أي استرجاع، وده مش بيبان غير في اليوم اللي يحتاجه.
 *
 * الاستثناءات مكتوبة بقصد وسببها جنبها — أي جدول جديد بيتضاف للبرنامج لازم يتضاف هنا أو هناك.
 */
const SRC = resolve(process.cwd(), "src");

/** جداول مش بتتحفظ، وكل واحد ليه سبب مكتوب. */
const EXCLUDED: Record<string, string> = {
  // أكواد انضمام الفريق: بتخص السيرفر، وبتموت مع القطع، واسترجاعها مش بيعمل حاجة.
  company_join_codes: "server-only team codes",
  // إحصائيات تركيب: قياس عن بُعد، مش بيانات مينا.
  install_pings: "telemetry",
  // مساحة عمل مؤقتة لاستيراد البرنامج القديم: الاستيراد بيكتب نتيجته في الجداول الحقيقية، والاحتفاظ
  // بالمساحة المؤقتة ممكن يخلي استيراد نصّه خلص يتعاد.
  import_staging: "scratch space for one import run",
  // **view مش جدول**: `products_with_cost` قراءة بس فوق `products` (التكلفة للمالك والمدير)،
  // والبيانات نفسها بتتحفظ من `products` (١٩ ديسمبر ٢٠٢٦).
  products_with_cost: "a view over products, not data of its own",
};

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

const usedTables = (): string[] => {
  const set = new Set<string>();
  for (const path of files(SRC)) {
    const text = readFileSync(path, "utf8");
    for (const m of text.matchAll(/(?:supabase\s*\.\s*from|fromAny)\(\s*"([a-z_]+)"/g)) set.add(m[1]!);
  }
  return [...set].sort();
};

describe("النسخة الاحتياطية بتغطي كل الجداول", () => {
  it("كل جدول البرنامج بيستخدمه موجود في التصدير أو في الاستثناءات بسبب", () => {
    const exported = new Set<string>([...BACKUP_COVERAGE, ...Object.keys(EXCLUDED)]);
    const missing = usedTables().filter((t) => !exported.has(t));
    expect(missing).toEqual([]);
  });

  it("سجل المخزون داخل التصدير — من غيره تاريخ المخزون بيضيع", () => {
    expect(BACKUP_TABLES).toContain("stock_movements");
  });

  it("الإشعارات داخل التصدير", () => {
    expect(BACKUP_TABLES).toContain("notifications");
  });
});
