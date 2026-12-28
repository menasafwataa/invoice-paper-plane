/**
 * **كشف الطرف ما يقراش نافذة مقطوعة** (٢٨ ديسمبر ٢٠٢٦): ادور ١٥ فاتورة من ١٦٤، لويز ٤ من ٧٨،
 * والسندات كاملة (٩٨ و٤٥). السبب إن `party_invoices:<id>` بتتكتب من الصفوف اللي اتحفظت على الجهاز بس،
 * و`withOfflineFallback` بيرجّعها كنسخة أولى — والفواتير مفيهاش الخطوة اللي السندات فيها
 * (`localVouchersOfParty`). التست ده بيقفل الباب: الاستعلام لازم يضم النسخة العامة.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = readFileSync(join(process.cwd(), "src/lib/data.ts"), "utf8");

describe("partyInvoicesQuery يضم نسخة الجهاز العامة", () => {
  it("فيه دالة تقرا فواتير الطرف من النسخة العامة", () => {
    expect(SRC).toContain("async function localInvoicesOfParty(");
    expect(SRC).toContain('readOfflineEntry<Invoice[]>("invoices")');
  });

  it("الاستعلام بينادي الدالة ويضم بلا تكرار", () => {
    const at = SRC.indexOf("export const partyInvoicesQuery");
    expect(at).toBeGreaterThan(-1);
    const body = SRC.slice(at, at + 2600);
    expect(body).toContain("localInvoicesOfParty(partyId)");
    expect(body).toContain("!seen.has(");
    expect(body).toContain("extra.length ? [...listed, ...extra] : listed");
  });

  it("فلتر الطرف لسه موجود (ما يوريش فواتير طرف تاني)", () => {
    const at = SRC.indexOf("export const partyInvoicesQuery");
    const body = SRC.slice(at, at + 2600);
    expect(body).toContain('String(r?.party_id ?? "") === String(partyId)');
  });
});
