import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

/**
 * التصدير ميزة مدفوعة، والقفل لازم يكون في مسار التصدير نفسه عشان مفيش شاشة تفلت منه،
 * والطباعة وPDF يفضلوا مفتوحين (مش هنا خالص).
 */
describe("قفل تصدير Excel", () => {
  it("القفل جوه downloadXlsx نفسها", async () => {
    const src = await readFile("src/lib/xlsx.ts", "utf8");
    const fn = src.slice(src.indexOf("export async function downloadXlsx"));
    expect(fn).toContain('featureUnlocked("advancedReports")');
    // القفل قبل بناء الملف: مفيش ملف بيتعمل لمستخدم مجاني
    expect(fn.indexOf("featureUnlocked")).toBeLessThan(fn.indexOf("toXlsx("));
  });

  it("الطباعة وPDF مش متأثرين بالقفل", async () => {
    // مسار الطباعة ومسار PDF مالهمش دعوة بالدفع: الطباعة مجانية في كل الشاشات.
    for (const f of ["src/lib/print-doc.ts", "src/lib/share.ts"]) {
      const src = await readFile(f, "utf8");
      expect(src, f).not.toContain("featureUnlocked");
      expect(src, f).not.toContain("isPaid");
    }
  });

  it("كل الشاشات اللي فيها جدول بتمر من مسار التصدير الموحّد", async () => {
    const screens = [
      "invoices",
      "products",
      "parties",
      "reports",
      "custody",
      "inventory",
      "collections",
      "expenses",
      "profits",
      "statement.$kind.$id",
    ];
    for (const s of screens) {
      const src = await readFile(`src/routes/_authenticated/${s}.tsx`, "utf8");
      expect(src, s).toMatch(/ExportXlsx|downloadXlsx/);
    }
  });
});
