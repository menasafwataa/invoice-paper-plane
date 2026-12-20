import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * **مفاتيح الكتابة لازم تتحقق على القاعدة** (١٩ ديسمبر ٢٠٢٦).
 *
 * المراجع أثبت على كلوستر حقيقي إن مندوب كل مفاتيحه مقفولة عمل `INSERT` ناجح في `expenses` ·
 * `orders` · `cheques` · `payments`، و`UPDATE` ناجح على `customers` — لأن السياسات كانت بتسأل عن
 * الشركة وصاحب الصف بس. الحارس ده بيمنع رجوع أي سياسة من غير شرط `can()`.
 */
const FILE = readFileSync("supabase/migrations/20261219540000_write_permissions_on_server.sql", "utf8");

const policy = (name: string): string => {
  const at = FILE.indexOf(`CREATE POLICY "${name}"`);
  expect(at, `السياسة ${name} مش موجودة`).toBeGreaterThan(-1);
  const end = FILE.indexOf(";", at);
  return FILE.slice(at, end);
};

describe("سياسات الكتابة على القاعدة", () => {
  const cases: Array<[string, string]> = [
    ["company expenses insert", "expenses"],
    ["company expenses update", "expenses"],
    ["company expenses delete", "expenses"],
    ["company orders insert", "orders"],
    ["company orders update", "orders"],
    ["company orders delete", "orders"],
    ["company cheques insert", "cheques"],
    ["company cheques update", "cheques"],
    ["company cheques delete", "cheques"],
    ["company payments insert", "collections"],
    ["company payments update", "collections"],
    ["company payments delete", "collections"],
    ["company customers update", "customers"],
    ["company customers delete", "customers"],
    ["company products update", "products"],
    ["company products delete", "products"],
  ];

  it.each(cases)("%s بتسأل عن can('%s')", (name, key) => {
    expect(policy(name)).toContain(`public.can('${key}')`);
  });

  it("إضافة الأصناف فضلت مفتوحة — المندوب بيضيف صنف من الفاتورة", () => {
    // مفيش سياسة insert جديدة لـproducts في الملف، فالقديمة زي ما هي.
    expect(stripComments(FILE)).not.toContain('CREATE POLICY "company products insert"');
  });

  it("كل سياسة بتلمس الشركة كمان — مفيش صف شركة تانية", () => {
    for (const [name] of cases) {
      expect(policy(name)).toContain("company_id = public.my_company_id()");
    }
  });
});
