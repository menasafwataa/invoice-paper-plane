import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **حمل شاشة الإدخال** (٢٠ ديسمبر ٢٠٢٦، مينا: «البرنامج بيطلع من الفاتورة لوحده»).
 *
 * الشاشة كانت بتاخد حاجات مش محتاجاها وهي بيكتب: قايمة الفواتير كلها بتتمرر لنافذة الاستيراد
 * وهي مقفولة، وفواتير الطرف بتتجاب بمسح تاريخ الشركة كله في كل رندر. الحارس بيمنع رجوعهم.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("شاشة الإدخال ما بتحملش تاريخ الشركة وهي بتتكتب", () => {
  it("قايمة الفواتير ما بتتمررش لنوافذ الاستيراد والنسخ وهي مقفولة", () => {
    expect(SRC).toContain("invoices={importOpen ? invoices : []}");
    expect(SRC).toContain("invoices={copyOpen ? invoices : []}");
    expect(stripComments(SRC)).not.toContain("invoices={invoices}");
  });

  it("فواتير الطرف بتيجي من نداء الطرف، والفلترة الكاملة احتياطي بس", () => {
    expect(SRC).toContain('useQuery({ ...partyInvoicesQuery(selected?.id ?? ""), enabled: !!selected?.id })');
    expect(SRC).toContain("const rows = partyOwnInvoices && partyOwnInvoices.length > 0 ? partyOwnInvoices : invoices.filter((i) => i.party_id === selected.id);");
  });

  it("شاشة الإدخال ما بتشتركش في قايمة الفواتير (من الكاش بس)", () => {
    expect(SRC).toContain('qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? []');
    expect(stripComments(SRC)).not.toContain("= useInvoicesWithPending()");
  });
});
