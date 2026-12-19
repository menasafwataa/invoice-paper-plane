import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **العميل المرفوض** (١٩ ديسمبر ٢٠٢٦): عميل بيتحفظ، السيرفر بيرجّع قيد تكرار على الاسم
 * (`customers_company_name_uidx`)، والطابور كان بيعتبره رفض حقيقي: يعيد المحاولة للأبد، ويطلع
 * `duplicate key value violates unique constraint` بالإنجليزي على أي شاشة المستخدم واقف عليها.
 *
 * القاعدة: الاسم المكرر معناه **السجل موجود خلاص** — الحركة تخرج من الطابور كنجاح. ولو الاسم مكرر
 * على سجل مختلف فعلًا، رسالة عربي مفهومة، مش نص قاعدة البيانات.
 */
const src = readFileSync(resolve(process.cwd(), "src/lib/write-queue.ts"), "utf8");

describe("الطرف المكرر بالاسم", () => {
  it("الفحص بيتم بالاسم داخل نفس الشركة", () => {
    expect(src).toContain('if (entry.op === "party") {');
    expect(src).toContain('.ilike("name", name)');
  });

  it("قيد تكرار الاسم على طرف بيتعامل كنجاح بعد التأكد", () => {
    expect(src).toContain("isPartyNameConflict");
    expect(src).toContain("alreadyThere(e) || isPartyNameConflict(e, entry)");
  });

  it("الرسالة للمستخدم عربي، مش نص قاعدة البيانات", () => {
    expect(src).toContain("الاسم موجود بالفعل — افتح السجل الموجود وعدّله، أو اختار اسم تاني");
  });
});
