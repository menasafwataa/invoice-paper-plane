import { describe, expect, it } from "vitest";
import { salesInMonth, salesOnDay } from "./accounting";
import type { Invoice } from "./types";

/**
 * «بيع اليوم» و«بيع الشهر» من مستندات الجهاز، بنفس قاعدة home_summary على السيرفر:
 * مجموع total لفواتير البيع (cash_sale + credit_sale) على يوم/شهر القاهرة.
 *
 * الحدود هي المهمة: بيعة ٢٣:٣٠ القاهرة تخص اليوم اللي فات، و٠٠:١٠ تخص النهاردة — ولو الحساب
 * اتظبط على توقيت الموبايل أو UTC الرقم بيتغير.
 */
const inv = (patch: Partial<Invoice>): Invoice =>
  ({ id: "i", invoice_type: "credit_sale", total: 0, paid_amount: 0, created_at: "2026-12-12T10:00:00Z", ...patch }) as unknown as Invoice;

describe("مبيعات اليوم من الجهاز", () => {
  const day = "2026-12-12";

  it("بيجمع البيع النقدي والآجل، ويخصم مرتجع البيع (قرار مينا: صافي بعد المرتجعات)", () => {
    const list = [
      inv({ id: "1", invoice_type: "cash_sale", total: 100 }),
      inv({ id: "2", invoice_type: "credit_sale", total: 250.5 }),
      inv({ id: "3", invoice_type: "sale_return", total: 40 }),
      inv({ id: "4", invoice_type: "purchase", total: 900 }),
    ];
    expect(salesOnDay(list, day)).toBe(310.5);
  });

  it("حدود يوم القاهرة: ٢٣:٣٠昨天的 مش النهاردة، و٠٠:١٠ النهاردة", () => {
    // ٢١:٣٠Z = ٢٣:٣٠ القاهرة يوم ١١ → مش النهاردة
    const lateYesterday = inv({ id: "a", total: 500, created_at: "2026-12-11T21:30:00Z" });
    // ٢٢:١٠Z = ٠٠:١٠ القاهرة يوم ١٢ → النهاردة
    const justAfterMidnight = inv({ id: "b", total: 300, created_at: "2026-12-11T22:10:00Z" });
    expect(salesOnDay([lateYesterday], day)).toBe(0);
    expect(salesOnDay([justAfterMidnight], day)).toBe(300);
    expect(salesOnDay([lateYesterday, justAfterMidnight], day)).toBe(300);
  });

  it("بيعة اتعملت أوفلاين (في الطابور) بتتحسب قبل المزامنة، وبعدها نفس الرقم", () => {
    const synced = [inv({ id: "1", total: 400 })];
    const offlineSale = inv({ id: "L1", total: 150 });
    // أوفلاين: المستندات اللي على الجهاز + اللي في الطابور
    const offline = salesOnDay([...synced, offlineSale], day);
    expect(offline).toBe(550);
    // بعد المزامنة: نفس البيعة بقت مستند عادي على الجهاز — الرقم ميتغيرش
    const afterSync = salesOnDay([...synced, inv({ id: "1b", total: 150 })], day);
    expect(afterSync).toBe(offline);
  });

  it("الشهر: نفس القاعدة على شهر القاهرة", () => {
    const list = [
      inv({ id: "1", total: 100, created_at: "2026-12-01T09:00:00Z" }),
      // ٣٠ نوفمبر ٢٢:٣٠Z = ١ ديسمبر ٠٠:٣٠ القاهرة → داخل ديسمبر
      inv({ id: "2", total: 200, created_at: "2026-11-30T22:30:00Z" }),
      // ٣٠ نوفمبر ٢٠:٠٠Z = ٢٢:٠٠ القاهرة → نوفمبر، بره
      inv({ id: "3", total: 700, created_at: "2026-11-30T20:00:00Z" }),
    ];
    expect(salesInMonth(list, "2026-12")).toBe(300);
  });
});
