import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { restoreToDevice } from "./restore-local";
import { invoiceFromCachedList } from "./data";
import {
  copyIsFromAnotherEpoch,
  linesScopeKey,
  readLinesMirror,
  readOfflineEntry,
  removeOfflineEntry,
  resetOfflineCacheForTests,
  storedDataEpoch,
} from "./offline-cache";
import { setLocalOnly } from "./local-only";
import { seedLocalScope } from "./scope";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");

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

/**
 * **ميرور البنود بعد الاسترجاع في الوضع المحلي** (٢٨ ديسمبر ٢٠٢٦، مينا: فاتورة محفوظة على الجهاز
 * بتفتح أونلاين وبتقول «محتاجة نت» أوفلاين).
 *
 * في الوضع المحلي الختم كان بيفضل `null`، و`linesScopeKey` بترجّع `null` لما الختم مش موجود،
 * و`readLinesMirror` بترجّع `undefined` على طول. يعني الميرور مستحيل يتقري ولا يتكتب، وأي فاتورة من
 * غير مفتاح `invoice:<id>` تقول «مش متحمّلة» للأبد. التست بيمشي على نفس المسار: استرجاع بالدالة
 * اللي الشاشة بتناديها، وبعدين قراءة الميرور زي ما `deviceInvoice` بتقراه.
 */
describe("الوضع المحلي: الميرور بيتكتب من الاسترجاع وبيتقرا", () => {
  const clone = () => JSON.parse(JSON.stringify(file)) as object;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("ocache-v2:last", USER);
    setLocalOnly(true);
    seedLocalScope(USER);
    resetOfflineCacheForTests();
  });

  afterEach(() => {
    setLocalOnly(false);
  });

  it("الختم المحلي بيتكتب، فالنطاق بيبقى معرّف", async () => {
    expect(storedDataEpoch(USER)).toBeNull();
    expect(linesScopeKey(USER)).toBeNull();
    await restoreToDevice(clone(), { userId: USER });
    expect(storedDataEpoch(USER)).not.toBeNull();
    expect(linesScopeKey(USER)).not.toBeNull();
  });

  it("الميرور بيتقرا بعد الاسترجاع وفيه الفاتورة القديمة ببنودها", async () => {
    const result = await restoreToDevice(clone(), { userId: USER });
    expect(result.mirrorInvoices).toBe(1);
    const mirror = await readLinesMirror(USER);
    expect(mirror).toBeTruthy();
    const row = mirror!.rows.find((r) => r.id === "inv-4") as { invoice_items?: unknown[] } | undefined;
    expect(row, "الفاتورة مش في الميرور").toBeTruthy();
    expect(row!.invoice_items).toHaveLength(1);
  });

  it("فاتورة من غير مفتاح `invoice:<id>` بتبان في الميرور (المصدر اللي الشاشة بتقرا منه أوفلاين)", async () => {
    await restoreToDevice(clone(), { userId: USER });
    // نفس حالة مينا: صف المستند مش موجود، والفاتورة في القايمة
    await removeOfflineEntry(USER, "invoice:inv-4");
    expect(await readOfflineEntry(USER, "invoice:inv-4")).toBeUndefined();
    const mirror = await readLinesMirror(USER);
    const row = mirror?.rows.find((r) => r.id === "inv-4") as { invoice_items?: unknown[] } | undefined;
    expect(row?.invoice_items).toHaveLength(1);
  });

  it("قراءة الجهاز بتجرّب الميرور بعد ما المفتاح يفوت", () => {
    // العقد اللي التست بيقيسه: `deviceInvoice` بيدوّر المفتاح، وبعده الميرور.
    const body = DATA.slice(DATA.indexOf("async function deviceInvoice"), DATA.indexOf("async function invoiceFromLinesMirror"));
    expect(body).toContain("invoiceFromLinesMirror(id)");
  });
});

describe("النسخة المحلية ما بتترميش بختم سيرفر", () => {
  const clone = () => JSON.parse(JSON.stringify(file)) as object;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("ocache-v2:last", USER);
    setLocalOnly(true);
    seedLocalScope(USER);
    resetOfflineCacheForTests();
  });

  afterEach(() => {
    setLocalOnly(false);
  });

  it("في الوضع المحلي مفيش «نسخة من شركة تانية» — الختم ما يمسّش النسخة", async () => {
    await restoreToDevice(clone(), { userId: USER });
    // ختم مختلف تمامًا (زي ختم سيرفر قديم) وفاضٍ: الاتنين ما يرميوش النسخة المحلية
    expect(copyIsFromAnotherEpoch(USER, "server-epoch-1")).toBe(false);
    expect(copyIsFromAnotherEpoch(USER, null)).toBe(false);
  });
});
