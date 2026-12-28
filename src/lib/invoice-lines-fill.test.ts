import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **تعمير بنود الفواتير القديمة: اللي المسار بيكتبه، واللي ما بيمسّهوش** (٢٨ ديسمبر ٢٠٢٦).
 *
 * كل تست هنا بيقيس قاعدة واحدة من كلام مينا:
 *  • بنود بس: إجمالي الفاتورة والمدفوع والباقي وكل رقم فيها ما بيتغيّرش.
 *  • مفيش حركة مخزون ومفيش رصيد طرف: الكتابة الوحيدة على الجهاز هي قايمة البنود.
 *  • مجموع البنود لازم يساوي الإجمالي بالقرش، وإلا الفاتورة ما تتكتبش.
 *  • مرة واحدة: التشغيل التاني ما بيكتبش أي صف.
 *  • أي فاتورة ليها بنود خلاص ما تتلمسش.
 */

const UID = "u1";
const DONE_KEY = `invoice-lines-fill:v1:${UID}`;

interface Device {
  invoices: Invoice[];
  docs: Map<string, InvoiceItem[]>;
  flat: InvoiceItem[];
  flatWrites: number;
  /** لما يكون true، الكتابة بترجع false من غير ما تلمس القايمة (تخزين ممتلئ/قراءة فاشلة). */
  failWrite: boolean;
}

function invoice(over: Partial<Invoice> & { id: string }): Invoice {
  return {
    invoice_type: "cash_sale",
    party_id: null,
    party_name: "نقدي",
    subtotal: 0,
    discount: 0,
    total: 0,
    paid_amount: 0,
    created_at: "2025-01-01T22:00:00.000Z",
    created_by: "owner-1",
    ...over,
  } as unknown as Invoice;
}

function planOf(
  entries: Array<{ id: string; number: string; total: number; lines: Array<[string, number, number, number, string | null]> }>,
) {
  return {
    version: 1,
    generatedAt: "2026-12-28T22:40:09+02:00",
    count: entries.length,
    invoices: entries.map((e) => ({
      id: e.id,
      number: e.number,
      total: e.total,
      lines: e.lines.map(([name, qty, price, total, product_id]) => ({
        name,
        qty,
        price,
        total,
        product_id,
        unit: "قطعة",
      })),
    })),
  };
}

function deps(device: Device, plan: ReturnType<typeof planOf>, opts: { batchSize?: number } = {}) {
  return {
    uid: UID,
    plan,
    loadInvoices: async () => device.invoices,
    linesOnDevice: async (id: string) => device.docs.get(id) ?? device.flat.filter((r) => r.invoice_id === id),
    readFlat: async () => device.flat,
    writeFlat: async (rows: InvoiceItem[]) => {
      device.flatWrites += 1;
      if (device.failWrite) return false;
      device.flat = rows;
      return true;
    },
    batchSize: opts.batchSize ?? 25,
    yieldBetween: async () => undefined,
  };
}

function freshDevice(): Device {
  return { invoices: [], docs: new Map(), flat: [], flatWrites: 0, failWrite: false };
}

beforeEach(() => {
  localStorage.clear();
});

describe("تعمير بنود الفواتير القديمة", () => {
  it("بيكتب البنود في قايمة الجهاز، وما بيغيّرش أي رقم في الفاتورة", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    const inv = invoice({ id: "inv-1", party_name: "شنودة ادور", subtotal: 385, total: 385, paid_amount: 100 });
    device.invoices = [inv];
    const plan = planOf([
      { id: "inv-1", number: "ق-05052", total: 385, lines: [["كفتة بداية", 15, 25.666667, 385, "pr-1"]] },
    ]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    expect(report.status).toBe("done");
    expect(report.written).toBe(1);
    expect(report.rows).toBe(1);
    expect(report.sum).toBe(385);
    expect(device.flat).toHaveLength(1);
    expect(device.flat[0]).toMatchObject({
      invoice_id: "inv-1",
      product_id: "pr-1",
      product_name: "كفتة بداية",
      qty: 15,
      price: 25.666667,
      total: 385,
      unit_cost: 0,
      unit_factor: 1,
      discount: 0,
      created_at: "2025-01-01T22:00:00.000Z",
    });
    // الفاتورة نفسها ما اتلمستش: نفس الإجمالي والمدفوع والباقي زي ما كانت.
    expect(device.invoices[0]).toBe(inv);
    expect(device.invoices[0]!.total).toBe(385);
    expect(device.invoices[0]!.paid_amount).toBe(100);
  });

  it("ق-00047: الإجمالي ١٨٠ بيفضل ١٨٠ مع إن الـsubtotal ١٩٨ والخصم ١٨", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    const inv = invoice({ id: "inv-47", subtotal: 198, discount: 18, total: 180 });
    device.invoices = [inv];
    const plan = planOf([{ id: "inv-47", number: "ق-00047", total: 180, lines: [["باتيه", 40, 4.5, 180, "pr-b"]] }]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    expect(report.written).toBe(1);
    expect(report.sum).toBe(180);
    expect(device.flat.reduce((s, r) => s + Number(r.total), 0)).toBe(180);
    expect(device.invoices[0]!.total).toBe(180);
    expect(device.invoices[0]!.subtotal).toBe(198);
    expect(device.invoices[0]!.discount).toBe(18);
  });

  it("فاتورة مجموع بنودها مش مطابق لإجماليها ما تتكتبش، والسبب بيرجع بالرقمين", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-2", total: 225 })];
    // الإجمالي على الجهاز ٢٢٥، وبنود الخطة ٢٢٩٫٥ — فرق ٤٫٥ جنيه: ما تتكتبش.
    const plan = planOf([{ id: "inv-2", number: "ق-00370", total: 225, lines: [["ح الفارس", 1, 229.5, 229.5, "pr-x"]] }]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    expect(report.written).toBe(0);
    expect(report.skipped).toEqual([{ number: "ق-00370", why: "sum-mismatch", expected: 225, got: 229.5 }]);
    expect(device.flat).toHaveLength(0);
    expect(device.flatWrites).toBe(0);
  });

  it("فاتورة ليها بنود في مستندها ما تتلمسش خالص", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-3", total: 100 })];
    device.docs.set("inv-3", [{ invoice_id: "inv-3", product_name: "قديم", qty: 1, price: 100, total: 100 } as InvoiceItem]);
    const plan = planOf([{ id: "inv-3", number: "ق-00003", total: 100, lines: [["جديد", 1, 100, 100, null]] }]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    expect(report.written).toBe(0);
    expect(report.skipped[0]).toMatchObject({ number: "ق-00003", why: "already-has-lines" });
    expect(device.flatWrites).toBe(0);
  });

  it("فاتورة بنودها في قايمة الجهاز خلاص ما تتكتبش تاني (مافيش تكرار)", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-4", total: 50 })];
    device.flat = [{ invoice_id: "inv-4", product_name: "موجود", qty: 1, price: 50, total: 50 } as InvoiceItem];
    const plan = planOf([{ id: "inv-4", number: "ق-00004", total: 50, lines: [["مكرر", 1, 50, 50, null]] }]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    expect(report.written).toBe(0);
    expect(device.flat).toHaveLength(1);
    expect(device.flatWrites).toBe(0);
  });

  it("التشغيل التاني ما بيكتبش أي صف", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-5", total: 20 })];
    const plan = planOf([{ id: "inv-5", number: "ق-00005", total: 20, lines: [["بند", 2, 10, 20, null]] }]);

    const first = await runInvoiceLinesFill(deps(device, plan));
    expect(first.written).toBe(1);
    const writesAfterFirst = device.flatWrites;

    const second = await runInvoiceLinesFill(deps(device, plan));
    expect(second.written).toBe(0);
    expect(second.rows).toBe(0);
    expect(device.flatWrites).toBe(writesAfterFirst);
    expect(device.flat).toHaveLength(1);
  });

  it("العلامة مقفولة ⇒ مفيش قراءة ولا كتابة خالص", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    localStorage.setItem(DONE_KEY, JSON.stringify({ status: "done", scanned: 1, written: 1, rows: 1 }));
    const device = freshDevice();
    const plan = planOf([{ id: "inv-6", number: "ق-00006", total: 20, lines: [["بند", 2, 10, 20, null]] }]);
    let reads = 0;
    const d = deps(device, plan);
    const spyLoad = vi.fn(async () => {
      reads += 1;
      return device.invoices;
    });

    const report = await runInvoiceLinesFill({ ...d, loadInvoices: spyLoad });

    expect(report.status).toBe("done");
    expect(report.written).toBe(0);
    expect(spyLoad).not.toHaveBeenCalled();
    expect(device.flatWrites).toBe(0);
    expect(reads).toBe(0);
  });

  it("الكتابة ما ثبتتش ⇒ الحالة pending، والعلامة ما بتتقفلش، والمرة الجاية تكمّل مرة واحدة", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-7", total: 30 })];
    device.failWrite = true;
    const plan = planOf([{ id: "inv-7", number: "ق-00007", total: 30, lines: [["بند", 3, 10, 30, null]] }]);

    const failed = await runInvoiceLinesFill(deps(device, plan));
    expect(failed.status).toBe("pending");
    expect(JSON.parse(localStorage.getItem(DONE_KEY)!).status).toBe("pending");

    device.failWrite = false;
    const ok = await runInvoiceLinesFill(deps(device, plan));
    expect(ok.status).toBe("done");
    expect(ok.written).toBe(1);
    expect(device.flat).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(DONE_KEY)!).status).toBe("done");
  });

  it("بيدور على الخطة في دفعات وبيعلن التقدّم بعد كل دفعة", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    const entries = Array.from({ length: 5 }, (_, i) => ({
      id: `inv-b${i}`,
      number: `ق-0001${i}`,
      total: 10,
      lines: [["بند", 1, 10, 10, null] as [string, number, number, number, null]],
    }));
    device.invoices = entries.map((e) => invoice({ id: e.id, total: 10 }));
    const seen: number[] = [];
    const d = deps(device, planOf(entries), { batchSize: 2 });

    const report = await runInvoiceLinesFill({ ...d, onBatch: (s) => seen.push(s.scanned) });

    expect(seen).toEqual([2, 4, 5]);
    expect(report.written).toBe(5);
    expect(device.flat).toHaveLength(5);
  });

  it("الصنف اللي مش متطابق بيتكتب باسمه من غير ربط", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-8", total: 45 })];
    const plan = planOf([{ id: "inv-8", number: "ق-00008", total: 45, lines: [["الحمد موتزاريلا ٢٠٠ جم", 3, 15, 45, null]] }]);

    await runInvoiceLinesFill(deps(device, plan));

    expect(device.flat[0]).toMatchObject({ product_name: "الحمد موتزاريلا ٢٠٠ جم", product_id: null, total: 45 });
  });

  it("فاتورة مش على الجهاز بتتساب وتتقال، وما بتوقفش الباقي", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-10", total: 12 })];
    const plan = planOf([
      { id: "inv-9", number: "ق-00009", total: 12, lines: [["بند", 1, 12, 12, null]] },
      { id: "inv-10", number: "ق-00010", total: 12, lines: [["بند", 1, 12, 12, null]] },
    ]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    expect(report.skipped).toEqual([{ number: "ق-00009", why: "not-on-device" }]);
    expect(report.written).toBe(1);
    expect(device.flat).toHaveLength(1);
  });

  it("جهاز ناقص فواتير من الخطة ⇒ العلامة ما بتتقفلش، والمرة الجاية التعمير يشتغل لما توصل", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    // جهاز عنده فواتير (قايمة مش فاضية) بس مش فيه فاتورة من الخطة — استرجاع جزئي أو مزامنة ناقصة.
    device.invoices = [invoice({ id: "inv-other", total: 50 })];
    const plan = planOf([{ id: "inv-21", number: "ق-00021", total: 12, lines: [["بند", 1, 12, 12, null]] }]);

    const first = await runInvoiceLinesFill(deps(device, plan));

    expect(first.status).toBe("pending");
    expect(first.skipped).toEqual([{ number: "ق-00021", why: "not-on-device" }]);
    expect(JSON.parse(localStorage.getItem(DONE_KEY)!).status).toBe("pending");
    expect(device.flatWrites).toBe(0);

    // الفاتورة وصلت الجهاز بعد المزامنة: نفس التشغيل بيكتبها من غير ما حد يمسح علامة.
    device.invoices = [invoice({ id: "inv-other", total: 50 }), invoice({ id: "inv-21", total: 12 })];
    const second = await runInvoiceLinesFill(deps(device, plan));

    expect(second.status).toBe("done");
    expect(second.written).toBe(1);
    expect(device.flat).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(DONE_KEY)!).status).toBe("done");
  });

  it("كل فواتير الخطة على الجهاز وعندها بنود ⇒ العلامة بتتقفل done، مش pending", async () => {
    const { runInvoiceLinesFill } = await import("./invoice-lines-fill");
    const device = freshDevice();
    device.invoices = [invoice({ id: "inv-22", total: 12 }), invoice({ id: "inv-23", total: 30 })];
    device.docs.set("inv-22", [{ invoice_id: "inv-22" } as unknown as InvoiceItem]);
    device.docs.set("inv-23", [{ invoice_id: "inv-23" } as unknown as InvoiceItem]);
    const plan = planOf([
      { id: "inv-22", number: "ق-00022", total: 12, lines: [["بند", 1, 12, 12, null]] },
      { id: "inv-23", number: "ق-00023", total: 30, lines: [["بند", 3, 10, 30, null]] },
    ]);

    const report = await runInvoiceLinesFill(deps(device, plan));

    // «عنده بنود خلاص» سبب نهائي — العلامة بتتقفل ولو مفيش ولا صف اتكتب.
    expect(report.status).toBe("done");
    expect(report.skipped.map((s) => s.why)).toEqual(["already-has-lines", "already-has-lines"]);
    expect(JSON.parse(localStorage.getItem(DONE_KEY)!).status).toBe("done");
  });
});

describe("المسار على الجهاز: الكتابة الوحيدة هي قايمة البنود", () => {
  it("startInvoiceLinesFill بيكتب invoice_items وبس — لا مستند فاتورة، لا مخزون، لا طابور", async () => {
    const store = new Map<string, unknown>();
    // `exactOptionalPropertyTypes`: الحقل الاختياري لازم يقبل `undefined` صريح لما السطر بيتبني
    const writes: Array<{ name: string; rows?: number | undefined }> = [];
    const docWrites: string[] = [];
    const flat: InvoiceItem[] = [];

    const inv = invoice({ id: "inv-d1", party_name: "ناصر الشريف", subtotal: 230, total: 230 });
    store.set("invoices", [inv]);

    vi.resetModules();
    vi.doMock("./auth-session", () => ({ storedUserId: () => UID }));
    vi.doMock("./offline-cache", async (orig) => {
      const actual = await (orig as () => Promise<Record<string, unknown>>)();
      return {
        ...actual,
        readOfflineEntry: async (name: string) => (name === "invoice_items" ? flat : store.get(name)),
        readSavedEntryNamed: async (_uid: string, name: string) => {
          if (name.startsWith("invoice:")) docWrites.push(name);
          return undefined;
        },
        writeOfflineEntry: async (_uid: string, name: string, entry: { data: unknown }) => {
          writes.push({ name, rows: Array.isArray(entry.data) ? entry.data.length : undefined });
          if (name === "invoice_items") flat.splice(0, flat.length, ...(entry.data as InvoiceItem[]));
          else store.set(name, entry.data);
        },
      };
    });
    vi.doMock("./invoice-lines-fill-plan", () => ({
      INVOICE_LINES_FILL: {
        version: 1,
        generatedAt: "2026-12-28T22:40:09+02:00",
        count: 1,
        invoices: [
          {
            id: "inv-d1",
            number: "ق-00001",
            total: 230,
            lines: [{ name: "كونو جيرسي", qty: 2, price: 115, total: 230, product_id: "pr-k", unit: "قطعة" }],
          },
        ],
      },
    }));

    const mod = await import("./invoice-lines-fill");
    mod.resetInvoiceLinesFillForTests(UID);
    const report = await mod.startInvoiceLinesFill();

    expect(report?.written).toBe(1);
    expect(report?.rows).toBe(1);
    // الكتابة الوحيدة على المخزن: قايمة البنود.
    expect(writes).toEqual([{ name: "invoice_items", rows: 1 }]);
    // مفيش مستند فاتورة اتكتب، ومفيش أي مفتاح تاني اتلمس.
    expect(docWrites).toHaveLength(1);
    expect([...store.keys()]).toEqual(["invoices"]);
    // الفاتورة زي ما هي بالحرف.
    expect(store.get("invoices")).toEqual([inv]);
    expect(flat[0]).toMatchObject({ invoice_id: "inv-d1", product_name: "كونو جيرسي", total: 230 });

    // والتشغيل التاني ما بيكتبش حاجة.
    const again = await mod.startInvoiceLinesFill();
    expect(again).toBeNull();
    expect(writes).toHaveLength(1);

    vi.doUnmock("./offline-cache");
    vi.doUnmock("./auth-session");
    vi.doUnmock("./invoice-lines-fill-plan");
  });
});
