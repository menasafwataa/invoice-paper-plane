import { beforeEach, describe, expect, it } from "vitest";
import { restoreToDevice } from "./restore-local";
import { invoiceFromCachedList } from "./data";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";

/**
 * **فاتورة مسترجعة لازم تفتح** (٢٥ ديسمبر ٢٠٢٦، ٨ جولات مراجعة).
 *
 * المقاس على الجهاز: بعد استرجاع، الفاتورة في القايمة، وصفحتها «الفاتورة مش موجودة على الجهاز».
 * الاختبار بيمشي على نفس المسار: استرجاع بالدالة اللي الشاشة بتناديها، وبعدين القراءة بالمعرّف.
 */
const USER = "u-restored-open";

const file = {
  _meta: { exported_at: "2026-12-24T10:00:00.000Z" },
  invoices: [
    { id: "inv-4", number: "00004", invoice_type: "credit_sale", party_id: "c1", total: 400, paid_amount: 100, created_at: "2026-12-24T09:00:00.000Z" },
  ],
  invoice_items: [{ id: "it-1", invoice_id: "inv-4", product_id: "pr-1", qty: 2, price: 200, total: 400 }],
  customers: [{ id: "c1", name: "أحمد علي" }],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ocache-v2:last", USER);
  resetOfflineCacheForTests();
});

describe("فتح فاتورة مسترجعة", () => {
  it("القراءة بالمعرّف بتلاقيها بعد الاسترجاع", async () => {
    await restoreToDevice(JSON.parse(JSON.stringify(file)), { userId: USER });
    const found = await invoiceFromCachedList("inv-4");
    expect(found?.id).toBe("inv-4");
  });

  it("والفاتورة ليها مفتاحها بالبنود — الشاشة بتقرا منه الأول", async () => {
    await restoreToDevice(JSON.parse(JSON.stringify(file)), { userId: USER });
    const row = await readOfflineEntry<Record<string, unknown>>("invoice:inv-4", USER);
    expect(row?.id).toBe("inv-4");
    const items = (row?.invoice_items ?? []) as unknown[];
    expect(items).toHaveLength(1);
  });

  it("وبنودها موجودة في مرآة البنود", async () => {
    await restoreToDevice(JSON.parse(JSON.stringify(file)), { userId: USER });
    const items = (await readOfflineEntry<Array<Record<string, unknown>>>("invoice_items", USER)) ?? [];
    expect(items.filter((i) => i["invoice_id"] === "inv-4")).toHaveLength(1);
  });
});
