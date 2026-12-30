/**
 * **حارس المخزن الواحد** (٢٨ ديسمبر ٢٠٢٦): الكتابة الجماعية مش ممكنة بلا مفتاح، والمخزن ما فيهوش
 * دالة بتاخد قايمة صفوف غير الاستيراد.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importCapability, importRows } from "./bulk";

const DIR = join(process.cwd(), "src/lib/store");
const src = (f: string) => readFileSync(join(DIR, f), "utf8");

describe("الكتابة الجماعية بمفتاح", () => {
  it("بلا مفتاح: مرفوضة ومسجلة", async () => {
    const out = await importRows("invoices", [{ id: "a" }], undefined as never);
    expect(out.refused).toBe(true);
    expect(out.written).toBe(0);
  });

  it("بمفتاح مزوّر: مرفوضة برضه", async () => {
    const out = await importRows("invoices", [{ id: "a" }], { fake: true } as never);
    expect(out.refused).toBe(true);
  });

  it("المفتاح الحقيقي بيعدّي", async () => {
    const out = await importRows("invoices", [], importCapability());
    expect(out.refused).toBe(false);
  });
});

describe("مفيش دالة بتكتب قايمة بره الاستيراد", () => {
  it("records.ts مفيهوش أي دالة بتاخد صفوف", () => {
    const body = src("records.ts");
    expect(body).not.toContain("rows: T[]");
    expect(body).not.toContain("rows: unknown[]");
    // الدوال المتاحة: put/patch/get/remove/all/idsOf/count
    for (const fn of ["put", "patch", "get", "remove", "all", "idsOf", "count"]) {
      expect(body).toContain(`export async function ${fn}`);
    }
  });

  it("ملفات المخزن هي دي بس", () => {
    /**
     * **الحارس بيعدّ وحدات المخزن، مش تستاته** (٣٠ ديسمبر ٢٠٢٦): الفلتر كان بياخد كل `.ts`، فلما
     * اتضاف `store-guard.test.ts` و`read-stage3.test.ts` جوه نفس المجلد بقى العدد ١٠ والاختبار أحمر
     * والمخزن سليم. الفلتر بقى بيشيل `*.test.ts`، والقايمة اتحدّثت بالوحدات اللي اتضافت فعلًا:
     * `mirror.ts` (مرآة القراءة) و`parity.ts` (مقارنة الجهاز بالسيرفر) و`read.ts` (مسار القراءة).
     */
    const files = readdirSync(DIR)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .sort();
    expect(files).toEqual(["bulk.ts", "db.ts", "index.ts", "migrate.ts", "mirror.ts", "parity.ts", "read.ts", "records.ts"]);
  });
});
