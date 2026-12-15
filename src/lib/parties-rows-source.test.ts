import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * «القايمة كاملة» بتتقاس بعدد الصفوف اللي جت من السيرفر، مش بعدد اللي على الشاشة.
 *
 * السند أو الفاتورة اللي لسه في طابور الجهاز مش صف على السيرفر، فلو اتحسب معاهم العلامة عمرها ما
 * هتطابق — وجهاز شغال أوفلاين (وده حال المندوب) كانت كل أرصدته تبقى «غير متاح» وهو ماسك كل
 * مستنداته. الاختبار ده بيحرس النوع كله: أي قايمة بتتمرر لـbothListsCompleteSameVersion لازم
 * تيجي من كويري السيرفر.
 */
const SRC = readFileSync("src/routes/_authenticated/parties.tsx", "utf8");

describe("عدد الصفوف اللي بتقيس اكتمال التنزيل", () => {
  it("بييجي من السيرفر مش من القايمة اللي فيها الطابور", () => {
    const start = SRC.indexOf("bothListsCompleteSameVersion({");
    expect(start).toBeGreaterThan(-1);
    const block = SRC.slice(start, SRC.indexOf("});", start));
    expect(block).not.toContain("allInvoices.length");
    expect(block).not.toContain("allPayments.length");
    expect(block).toContain("serverInvoiceRows");
    expect(block).toContain("serverPaymentRows");
  });
});
