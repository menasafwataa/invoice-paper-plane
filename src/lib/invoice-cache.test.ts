import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { forgetInvoice, refreshAfterMoneyChange, refreshBalancesNow } from "./invoice-cache";

const inv = (id: string) => ({ id, number: id }) as never;

/**
 * المفاتيح هنا هي **شكل المفاتيح اللي البرنامج بيستخدمها فعلًا** (فيها النطاق: owner/manager/self).
 * كانت مكتوبة `["invoices"]` بالمفتاح الناقص، فالحارس كان بيعدّي والفاتورة المحفوظة مكانت بتوصل
 * لتاريخ الفواتير أصلًا (عيب المراجعة، ٢٠ ديسمبر ٢٠٢٦).
 */
describe("forgetInvoice", () => {
  it("drops the deleted invoice from every cached list and keeps the rest", () => {
    const qc = new QueryClient();
    qc.setQueryData(["invoices", "owner"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoices_full"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoices_recent", "owner"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoices_page", 300, "owner"], [inv("a"), inv("b")]);
    qc.setQueryData(["party_invoices", "p1"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoice", "a"], { id: "a" });
    qc.setQueryData(["invoice_returns", "a"], [inv("r1")]);

    forgetInvoice(qc, "a");

    expect(qc.getQueryData(["invoices", "owner"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoices_full"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoices_recent", "owner"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoices_page", 300, "owner"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["party_invoices", "p1"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoice", "a"])).toBeUndefined();
    expect(qc.getQueryData(["invoice_returns", "a"])).toBeUndefined();
  });

  it("leaves other parties' lists alone", () => {
    const qc = new QueryClient();
    qc.setQueryData(["party_invoices", "p1"], [inv("a")]);
    qc.setQueryData(["party_invoices", "p2"], [inv("a"), inv("z")]);

    forgetInvoice(qc, "a");

    expect(qc.getQueryData(["party_invoices", "p1"])).toEqual([]);
    expect(qc.getQueryData(["party_invoices", "p2"])).toEqual([inv("z")]);
  });
});

describe("refreshBalancesNow", () => {
  const setup = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    let calls = 0;
    // The balance was read once, before the invoice was saved. No screen is showing it now.
    qc.setQueryDefaults(["party_balances"], {
      queryFn: async () => {
        calls += 1;
        return { rows: [], withOpening: true };
      },
    });
    qc.setQueryData(["party_balances"], { rows: [], withOpening: true });
    return { qc, calls: () => calls };
  };

  it("a voucher re-reads the balances with no screen showing them", async () => {
    const b = setup();
    refreshAfterMoneyChange(b.qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(b.calls()).toBe(1);
  });

  it("a voucher re-reads the voucher list too, with no screen showing it", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    let calls = 0;
    qc.setQueryDefaults(["payments"], {
      queryFn: async () => {
        calls += 1;
        return [{ id: "v1" }];
      },
    });
    // The list was read at start, before the receipt, and no screen shows it now.
    qc.setQueryData(["payments"], []);

    refreshAfterMoneyChange(qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(1);
    expect(qc.getQueryData(["payments"])).toEqual([{ id: "v1" }]);
  });

  it("marks the voucher list stale even when the only copy it has came from the device", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    // A copy restored at start from the device: data, but no queryFn, so nothing can be re-read
    // until a screen asks for it again.
    qc.setQueryData(["payments"], []);

    refreshAfterMoneyChange(qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(qc.getQueryState(["payments"])?.isInvalidated).toBe(true);
  });

  /**
   * **فهرس أرصدة القاعدة بيتقرا تاني معاهم** (٢٩ ديسمبر ٢٠٢٦، قياس مينا: القايمة ٧١٠ والكشف ١٫٥٠٠).
   *
   * الفهرس نفسه بيتحدّث مع كل كتابة — اللي ما كانش بيتحدّث هو الكاش اللي قدامه: `local_db_balances`
   * بـ`staleTime` ٣٠ ثانية وما كانش في قايمة إعادة القراءة، فالقايمة تفضل على رقم قبل الحفظ.
   */
  it("إعادة قراءة الأرصدة بتشمل فهرس القاعدة، مش أرصدة السيرفر بس", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    let dbReads = 0;
    qc.setQueryDefaults(["local_db_balances"], {
      queryFn: async () => {
        dbReads += 1;
        return new Map([["customer:c1", 600]]);
      },
    });
    // الخريطة اللي اتقرت قبل الحفظ: ١٠٠٠
    qc.setQueryData(["local_db_balances"], new Map([["customer:c1", 1000]]));
    refreshBalancesNow(qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(dbReads).toBe(1);
    expect(qc.getQueryData(["local_db_balances"])).toEqual(new Map([["customer:c1", 600]]));
  });

  it("re-reads the balances with no screen showing them (invalidate alone does not)", async () => {
    const a = setup();
    void a.qc.invalidateQueries({ queryKey: ["party_balances"] });
    await new Promise((r) => setTimeout(r, 20));
    // This is the defect: the query is marked stale, nothing reads it again, and the customers
    // list keeps showing the balance from before the sale.
    expect(a.calls()).toBe(0);

    const b = setup();
    refreshBalancesNow(b.qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(b.calls()).toBe(1);
  });
});

/**
 * **الكشف يتحدّث بعد السند من غير ريفريش** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: «المستحق ١٬٦٨٣» فوق
 * و«١٬١٨٣» في آخر سطر على نفس الشاشة).
 */
describe("مستندات الكشف من الجهاز بعد سند", () => {
  it("الكاش بتاع الكشف بيتعلّم قديم مع أي حركة فلوس", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    qc.setQueryData(["statement_device_payments", "party-1"], [{ id: "old" }]);
    qc.setQueryData(["statement_device_invoices", "party-1"], [{ id: "inv-1" }]);
    refreshAfterMoneyChange(qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(qc.getQueryState(["statement_device_payments", "party-1"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["statement_device_invoices", "party-1"])?.isInvalidated).toBe(true);
  });
});
