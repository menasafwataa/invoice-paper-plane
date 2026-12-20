import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **الفاتورة الآجل باللون الأحمر** (قاعدة مينا، ٣ ديسمبر ٢٠٢٦، وأكدها ٢٠ ديسمبر: «خلي الفواتير
 * الآجل باللون الأحمر»). الشارة كانت بنّية/برتقالي (`oklch(0.5 0.11 65)`).
 *
 * الأحمر لون تصنيف المستند هنا، ومالوش علاقة بالأحمر اللي معناه «خطر» في زراير الحذف ولا بالأحمر
 * اللي معناه «عليه فلوس» في الأرصدة — الشارة نصّها جوّاها («آجل») فالسياق بيقول المعنى.
 */
const CSS = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

describe("شارة الفاتورة الآجل", () => {
  it("أحمر مش بنّي", () => {
    const line = CSS.split("\n").find((l) => l.includes("--badge-credit:"))!;
    expect(line).toBeTruthy();
    // درجة الأحمر: صبغة ٢٠–٣٥ في oklch، مش ٦٥ (البرتقالي/البنّي).
    const hue = Number(/oklch\([\d.]+ [\d.]+ (\d+)\)/.exec(line)![1]);
    expect(hue).toBeGreaterThanOrEqual(20);
    expect(hue).toBeLessThanOrEqual(35);
  });

  it("والنص عليها أبيض — التباين مقروء", () => {
    const invoices = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoices.tsx"), "utf8");
    expect(invoices).toContain('credit_sale: "bg-badge-credit"');
    expect(invoices).toContain("text-tile-foreground");
  });
});
