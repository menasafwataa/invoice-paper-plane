import { partyBalance } from './party-balance-reference';
import { statementRows } from './accounting';
import { describe, expect, it } from "vitest";
import { applyDeletes, applyQueuedPartyWrites, applyPendingStops, applyPendingStock, applyPendingTransfers, applyQueuedInvoiceWrites, applyQueuedPaymentWrites, isPendingProduct, mergeOrders, mergePendingProducts, applyTeamPending, pendingAsInvoices, pendingAsOrders, pendingAsPayments, pendingExtraPayments, pendingAsProducts, pendingDeletedIds, pendingStops } from "./pending";

import type { QueuedInvoice } from "./offline-queue";
import type { QueuedWrite } from "./write-queue";
import { cairoDay } from "./cairo-time";
import type { Invoice, Order, Party, Payment, Product } from "./types";

const q = (type: string, total: number, paid: number, qty: number): QueuedInvoice =>
  ({
    localId: "L1",
    createdAt: 1700000000000,
    attempts: 0,
    invoice: { invoice_type: type, party_id: "c1", party_name: "عميل", subtotal: total, discount: 0, total, paid_amount: paid, notes: null },
    items: [{ product_id: "p1", product_name: "صنف", qty, price: total / qty, unit: "قطعة", unit_factor: 1 }],
  }) as unknown as QueuedInvoice;

describe("pending invoices overlay", () => {
  it("shows queued entries as unnumbered pending invoices", () => {
    const [p] = pendingAsInvoices([q("credit_sale", 100, 0, 2)]);
    expect(p?.number).toBeNull();
    expect(p?.pending).toBe(true);
    expect(p?.id).toBe("L1");
  });
  it("counts a pending credit sale in the customer balance", () => {
    const pending = pendingAsInvoices([q("credit_sale", 100, 30, 2)]);
    expect(partyBalance("c1", 0, pending, [], "customer")).toBe(70);
  });
  it("cash sale counts as fully paid", () => {
    const pending = pendingAsInvoices([q("cash_sale", 100, 0, 2)]);
    expect(partyBalance("c1", 0, pending, [], "customer")).toBe(0);
  });
  it("keeps an old extra payment off the invoice's paid and on the account as its own voucher", () => {
    const e = { ...q("credit_sale", 115, 115, 1), extraPayment: { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 270, notes: null } };
    // المدفوع على الفاتورة = مدفوعها هي (١١٥ على إجمالي ١١٥): مفيش «مدفوع ٣٨٥» على فاتورة ١١٥.
    const [inv] = pendingAsInvoices([e]);
    expect(inv?.paid_amount).toBe(115);
    // والدفعة الزيادة سند على الحساب، زي ما هتتبعت بالظبط.
    const extra = pendingExtraPayments([e]);
    expect(extra).toHaveLength(1);
    expect(extra[0]?.amount).toBe(270);
    expect(extra[0]?.direction).toBe("in");
    // الرصيد زي ما كان: ٤٠٠ − ٢٧٠ = ١٣٠.
    expect(partyBalance("c1", 400, pendingAsInvoices([e]), extra, "customer")).toBe(130);
    expect(pendingAsInvoices([{ ...e, invoiceSent: true }])).toHaveLength(0);
    expect(pendingExtraPayments([{ ...e, invoiceSent: true }])).toHaveLength(0);
  });
  it("lowers stock for sales and raises it for purchases", () => {
    const products = [{ id: "p1", qty: 10 }, { id: "p2", qty: 5 }] as unknown as Product[];
    expect(applyPendingStock(products, pendingAsInvoices([q("cash_sale", 100, 100, 3)])).map((p) => p.qty)).toEqual([7, 5]);
    expect(applyPendingStock(products, pendingAsInvoices([q("purchase", 100, 100, 3)])).map((p) => p.qty)).toEqual([13, 5]);
  });

  it("shows a queued new item in the list under the id it will be created with", () => {
    const writes = [
      { op: "product", qid: "W1", clientId: "local-1", createdAt: 1700000000000, attempts: 0, args: { id: null, payload: { name: "شاي", sale_price: 15 } } },
    ] as unknown as QueuedWrite[];
    const [p] = pendingAsProducts(writes);
    expect(p?.id).toBe("local-1");
    expect(p?.pending).toBe(true);
    expect(p?.name).toBe("شاي");
  });

  it("lays a queued edit over the server row and keeps one row per item", () => {
    const server = [{ id: "p1", name: "شاي", sale_price: 15, qty: 0, min_qty: 0, cost_price: 0 }] as unknown as Product[];
    const writes = [
      { op: "product", qid: "W1", clientId: "c1", createdAt: 1, attempts: 0, args: { id: "p1", payload: { name: "شاي", sale_price: 18 } } },
    ] as unknown as QueuedWrite[];
    const out = mergePendingProducts(server, pendingAsProducts(writes));
    expect(out).toHaveLength(1);
    expect(out[0]!.sale_price).toBe(18);
    expect(isPendingProduct(out[0]!)).toBe(true);
  });

  it("leaves the list untouched when nothing is queued", () => {
    const server = [{ id: "p1", name: "شاي" }] as unknown as Product[];
    expect(mergePendingProducts(server, [])).toBe(server);
  });
});

describe("stopping an item on the device", () => {
  const products = [{ id: "p1", name: "صنف", stopped_at: null }, { id: "p2", name: "تاني", stopped_at: null }] as unknown as Product[];
  const stop = (id: string, stoppedAt: string | null) => [{ op: "product_stop", args: { id, stoppedAt } }] as unknown as QueuedWrite[];

  it("shows the item as stopped before the write reaches the server", () => {
    const out = applyPendingStops(products, pendingStops(stop("p1", "2026-12-07T01:00:00.000Z")));
    expect(out[0]!.stopped_at).toBe("2026-12-07T01:00:00.000Z");
    expect(out[1]!.stopped_at).toBeNull();
  });

  it("the newest stop or restore wins", () => {
    const both = [...stop("p1", "2026-12-07T01:00:00.000Z"), ...stop("p1", null)] as unknown as QueuedWrite[];
    expect(applyPendingStops(products, pendingStops(both))[0]!.stopped_at).toBeNull();
  });

  it("leaves the list alone when nothing is waiting", () => {
    expect(applyPendingStops(products, pendingStops([]))).toBe(products);
  });
});

describe("queued writes move the figures at once", () => {
  const serverInvoice = (over: Partial<Invoice> = {}) =>
    ({
      id: "i1",
      number: "CR-00001",
      invoice_type: "credit_sale",
      party_id: "c1",
      party_name: "عميل",
      subtotal: 100,
      discount: 0,
      extra_charges: [],
      extra_total: 0,
      total: 100,
      paid_amount: 0,
      notes: null,
      stock_applied: true,
      ref_invoice_id: null,
      warehouse_id: null,
      created_at: "2026-12-08T08:00:00.000Z",
      invoice_items: [],
      ...over,
    }) as unknown as Invoice;

  /**
   * **التعديل بيتطبّق لو هو أحدث من الصف** (٢٨ ديسمبر ٢٠٢٦، `pending.ts:297-309`): الصف اللي اتكتب
   * بعد التعديل بيكسب، لأن التعديل بقى تاريخ. الفيكست كان بيكتب `createdAt: 1` (١٩٧٠) على صف
   * تاريخه ٨ ديسمبر ٢٠٢٦ — يعني التعديل «أقدم» فبيتجاهل بحق. الوقت هنا بعد الصف، وده اللي بيقيس
   * المسار اللي التست مكتوب له: تعديل لسه ما اتنفذش ⇒ الشاشة بتعرض الجديد.
   */
  const write = (op: string, args: unknown, createdAt = Date.parse("2026-12-09T00:00:00.000Z")) =>
    ({ qid: "W1", clientId: "x", createdAt, attempts: 0, op, args }) as unknown as QueuedWrite;

  it("a queued edit replaces the invoice's figures instead of waiting for the sync", () => {
    const edit = { ...q("credit_sale", 40, 10, 2), localId: "U1", kind: "update" as const, invoiceId: "i1" };
    const rows = applyQueuedInvoiceWrites([serverInvoice()], [edit as unknown as QueuedInvoice], []);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.total)).toBe(40);
    expect(Number(rows[0]?.paid_amount)).toBe(10);
  });

  it("a queued delete takes the invoice out, and the balance with it", () => {
    const rows = applyQueuedInvoiceWrites([serverInvoice()], [], [write("invoice_delete", { id: "i1" })]);
    expect(rows).toHaveLength(0);
  });

  it("a queued voucher edit changes the amount, and a queued delete removes the row", () => {
    const pay = {
      id: "p1",
      party_type: "customer",
      party_id: "c1",
      party_name: "عميل",
      amount: 100,
      notes: null,
      method: null,
      reference: null,
      created_at: "2026-12-08T08:00:00.000Z",
    } as unknown as Payment;
    const edited = applyQueuedPaymentWrites([pay], [write("payment_update", { id: "p1", patch: { amount: 30 } })]);
    expect(Number(edited[0]?.amount)).toBe(30);
    const gone = applyQueuedPaymentWrites([pay], [write("payment_delete", { id: "p1" })]);
    expect(gone).toHaveLength(0);
  });

  it("a queued invoice is counted once, not twice", () => {
    const rows = applyQueuedInvoiceWrites([serverInvoice()], [q("credit_sale", 50, 0, 1)], []);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => Number(r.total) === 50)).toHaveLength(1);
  });
});

describe("orders taken on the device", () => {
  it("are in the list before they reach the server, and carry no number yet", () => {
    const w = {
      qid: "W1",
      clientId: "c-1",
      createdAt: 1700000000000,
      attempts: 0,
      op: "order",
      args: {
        payload: {
          customer_id: "c1",
          customer_name: "عميل",
          customer_phone: null,
          items: [],
          delivery_date: "2026-12-10",
          notes: null,
        },
      },
    } as unknown as QueuedWrite;
    const [o] = pendingAsOrders([w]);
    expect(o?.id).toBe("c-1");
    expect(o?.number).toBeNull();
    expect(o?.status).toBe("open");
    expect(o?.customer_name).toBe("عميل");
    expect(o?.delivery_date).toBe("2026-12-10");
  });
});

describe("transfers still on the device", () => {
  const row = (warehouse: string, qty: number) => ({ product_id: "p1", warehouse_id: warehouse, qty });

  it("moves the quantity between the two warehouses before the server hears about it", () => {
    const out = applyPendingTransfers([row("w1", 10), row("w2", 2)], [
      { from: "w1", to: "w2", productId: "p1", qty: 4 },
    ]);
    expect(out.find((r) => r.warehouse_id === "w1")?.qty).toBe(6);
    expect(out.find((r) => r.warehouse_id === "w2")?.qty).toBe(6);
  });

  it("opens a line for a warehouse that had none", () => {
    const out = applyPendingTransfers([row("w1", 5)], [{ from: "w1", to: "w9", productId: "p1", qty: 5 }]);
    expect(out.find((r) => r.warehouse_id === "w9")?.qty).toBe(5);
    expect(out.find((r) => r.warehouse_id === "w1")?.qty).toBe(0);
  });

  it("applies two queued transfers one after the other, so the second is checked against the first", () => {
    const out = applyPendingTransfers([row("w1", 10)], [
      { from: "w1", to: "w2", productId: "p1", qty: 4 },
      { from: "w1", to: "w2", productId: "p1", qty: 6 },
    ]);
    expect(out.find((r) => r.warehouse_id === "w1")?.qty).toBe(0);
    expect(out.find((r) => r.warehouse_id === "w2")?.qty).toBe(10);
  });
});

describe("an invoice deleted on the device", () => {
  it("puts its stock back on the shelf before the server hears about it", () => {
    const products = [{ id: "p1", qty: 10 } as unknown as Product];
    const writes = [
      {
        qid: "W1",
        clientId: "c1",
        createdAt: 1,
        attempts: 0,
        op: "invoice_delete",
        args: { id: "i1", stock: [{ productId: "p1", warehouseId: "w1", qty: 4, source: "invoice_delete" }] },
      } as unknown as QueuedWrite,
    ];
    expect(applyPendingStock(products, [], writes)[0]?.qty).toBe(14);
  });
});

describe("deleting on the device", () => {
  const queued = (op: string, id: string) =>
    ({ op, args: { id }, qid: `W-${id}`, clientId: `c-${id}`, createdAt: 1, attempts: 0 }) as unknown as QueuedWrite;
  const order = (id: string) => ({ id, status: "open" }) as unknown as Order;

  it("takes the row off the screen before the server hears about it", () => {
    const rows = [{ id: "a" }, { id: "b" }];
    expect(applyDeletes(rows, new Set(["a"])).map((r) => r.id)).toEqual(["b"]);
    // Nothing deleted: the very same list comes back, not a copy of it.
    expect(applyDeletes(rows, new Set())).toBe(rows);
  });

  it("keeps each kind of delete apart", () => {
    const writes = [queued("category_delete", "c1"), queued("order_delete", "o1"), queued("price_list_delete", "p1")];
    expect([...pendingDeletedIds(writes, "category_delete")]).toEqual(["c1"]);
    expect([...pendingDeletedIds(writes, "order_delete")]).toEqual(["o1"]);
    expect([...pendingDeletedIds(writes, "quotation_delete")]).toEqual([]);
  });

  it("drops a deleted order and shows a cancelled one as cancelled", () => {
    const merged = mergeOrders(
      [order("o1"), order("o2"), order("o3")],
      [order("o4")],
      [queued("order_delete", "o2"), queued("order_cancel", "o3")],
    );
    expect(merged.map((o) => o.id)).toEqual(["o4", "o1", "o3"]);
    expect(merged[2]?.status).toBe("canceled");
  });
});

describe("the team changed on the device", () => {
  const w = (op: string, args: Record<string, unknown>) =>
    ({ op, args, qid: "W1", clientId: "c1", createdAt: 1, attempts: 0 }) as unknown as QueuedWrite;
  const team = () => ({
    me: { user_id: "u1", role: "owner" },
    members: [
      { user_id: "u1", role: "owner" },
      { user_id: "u2", role: "rep" },
      { user_id: "u3", role: "rep" },
    ],
    company: { id: "co1", name: "الاسم القديم" },
  });

  it("drops a removed member, shows the new role and the new name before the server hears", () => {
    const out = applyTeamPending(team(), [
      w("member_remove", { userId: "u2" }),
      w("member_role", { userId: "u3", role: "manager" }),
      w("company_name", { companyId: "co1", name: "الاسم الجديد" }),
    ]);
    expect(out.members.map((m) => m.user_id)).toEqual(["u1", "u3"]);
    expect(out.members[1]?.role).toBe("manager");
    expect(out.company.name).toBe("الاسم الجديد");
    expect(out.me.role).toBe("owner");
  });

  it("leaves the team alone when nothing is waiting", () => {
    const before = team();
    expect(applyTeamPending(before, [])).toBe(before);
  });
});

describe("a cheque collected with no connection", () => {
  it("is money on the customer's account at once, dated the day it was cashed", () => {
    const writes = [
      {
        qid: "W1",
        clientId: "ch1",
        createdAt: Date.now(),
        op: "cheque_collect",
        args: {
          paymentId: "pay-1",
          cheque: { id: "ch1", customer_id: "c1", customer_name: "عميل", amount: 700, cheque_number: "123", bank: null, due_date: "2026-12-20", status: "pending", notes: null, created_at: "2026-12-01T00:00:00Z" },
        },
      },
    ] as unknown as QueuedWrite[];
    const [p] = pendingAsPayments(writes);
    expect(p).toMatchObject({ id: "pay-1", party_id: "c1", party_type: "customer", amount: 700, method: "شيك", reference: "123" });
    // الشيك بيتحسب في كاش **يوم التحصيل**، مش يوم استحقاقه (مراجعة ٣٤): تاريخ الاستحقاق ٢٠
    // ديسمبر، والتحصيل النهاردة — والفلوس بتنزل في يومها. قبل كده كان بيتسجل بتاريخ الاستحقاق،
    // فكاش اليوم يتغيّر لوحده بعد المزامنة (السيرفر بيحط النهاردة).
    expect(cairoDay(p!.created_at)).toBe(cairoDay(new Date().toISOString()));
  });

  it("does not count a voucher twice while it is on the device and on the server", () => {
    const row = { id: "p1", party_type: "customer", party_id: "c1", amount: 500, created_at: "2026-12-10T10:00:00Z" } as never;
    const writes = [{ op: "payment", qid: "W-1", clientId: "p1", createdAt: 1, attempts: 0, args: row }] as never;
    // The row the server wrote is already in the list, and the entry that carried it has not been
    // cleared yet: one receipt, not two.
    expect(applyQueuedPaymentWrites([row], writes as never).filter((p) => p.id === "p1")).toHaveLength(1);
  });
});

const party = (id: string, name: string, phone: string | null = null): Party =>
  ({ id, name, phone, address: null, opening_balance: 0, created_at: "2026-12-01T00:00:00.000Z" }) as Party;

const partyWrite = (id: string | null, clientId: string, name: string, kind: "customers" | "suppliers" = "customers") =>
  ({ op: "party", args: { kind, id, payload: { name, phone: null, address: null, opening_balance: 0 } }, qid: `W-${clientId}`, clientId, createdAt: 1700000000000, attempts: 0 }) as unknown as QueuedWrite;

describe("pending parties overlay", () => {
  it("shows a customer made with no connection, marked as still on its way", () => {
    const rows = applyQueuedPartyWrites([party("c1", "قديم")], [partyWrite(null, "new-1", "عميل أوف لاين")], "customers");
    expect(rows.map((p) => p.name)).toEqual(["عميل أوف لاين", "قديم"]);
    expect((rows[0] as { pending?: boolean }).pending).toBe(true);
    expect(rows[0]!.id).toBe("new-1");
    expect((rows[1] as { pending?: boolean }).pending).toBeUndefined();
  });

  it("shows an offline edit at once instead of the values the server still has", () => {
    const rows = applyQueuedPartyWrites([party("c1", "اسم قديم")], [partyWrite("c1", "c1", "اسم جديد")], "customers");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("اسم جديد");
    expect((rows[0] as { pending?: boolean }).pending).toBe(true);
  });

  it("takes out a customer deleted on the device and leaves the other list alone", () => {
    const writes = [
      { op: "party_delete", args: { kind: "customers", id: "c1" }, qid: "W-1", clientId: "c1", createdAt: 1, attempts: 0 } as unknown as QueuedWrite,
      partyWrite(null, "s1", "مورد أوف لاين", "suppliers"),
    ];
    expect(applyQueuedPartyWrites([party("c1", "قديم")], writes, "customers")).toHaveLength(0);
    expect(applyQueuedPartyWrites([party("sup-1", "مورد")], writes, "suppliers").map((p) => p.name)).toEqual(["مورد أوف لاين", "مورد"]);
  });
});

/**
 * **تعديل السند المعلّق بيوصل لكل مخرج، والشكل نضيف** (٣١ ديسمبر ٢٠٢٦).
 *
 * العيب اللي الحراس دول بيمنعوه: التعديل كان بيتخزّن مغلّف (`{ patch, at }`) وبيتفرد على الصف زي ما
 * هو، فالسند كان بياخد مفتاح `patch` والمبلغ يفضل قديم — تعديل ١٠٠ ⇒ ٣٠ كان بيتقال «اتحفظ» والرقم
 * زي ما هو على الشاشة والكشف والورق لحد ما السيرفر يرد.
 */
describe("تعديل سند معلّق: الرقم بيوصل، والشكل نضيف", () => {
  const at = (iso: string) => Date.parse(iso);
  const write = (op: string, args: unknown, createdAt = Date.parse("2026-12-09T00:00:00.000Z")) =>
    ({ qid: "W1", clientId: "x", createdAt, attempts: 0, op, args }) as unknown as QueuedWrite;
  const pay = () =>
    ({
      id: "p1",
      party_type: "customer",
      party_id: "c1",
      party_name: "عميل",
      amount: 100,
      notes: null,
      method: "cash",
      reference: null,
      created_at: "2026-12-08T08:00:00.000Z",
    }) as unknown as Payment;

  it("المبلغ الجديد هو اللي الشاشة بتقراه", () => {
    const rows = applyQueuedPaymentWrites([pay()], [write("payment_update", { id: "p1", patch: { amount: 30 } }, at("2026-12-09T00:00:00Z"))]);
    expect(Number(rows[0]?.amount)).toBe(30);
  });

  it("الصف ما بيشيلش مفتاح `patch`", () => {
    const rows = applyQueuedPaymentWrites([pay()], [write("payment_update", { id: "p1", patch: { amount: 30 } }, at("2026-12-09T00:00:00Z"))]);
    expect(Object.keys(rows[0] ?? {})).not.toContain("patch");
    expect((rows[0] as unknown as Record<string, unknown>)["patch"]).toBeUndefined();
  });

  it("الكشف والورق بيقراوا نفس الرقم", () => {
    const rows = applyQueuedPaymentWrites([pay()], [write("payment_update", { id: "p1", patch: { amount: 30 } }, at("2026-12-09T00:00:00Z"))]);
    const lines = statementRows("c1", 0, [], rows, "customer", []);
    const cash = lines.filter((l) => (l.credit || 0) > 0);
    expect(cash.length).toBeGreaterThan(0);
    expect(cash.reduce((s, l) => s + (l.credit || 0), 0)).toBe(30);
  });

  it("تعديل أقدم من الصف لسه بيتجاهل — قاعدة الأحدث ما اتكسرتش", () => {
    const rows = applyQueuedPaymentWrites([pay()], [write("payment_update", { id: "p1", patch: { amount: 30 } }, at("2026-12-01T00:00:00Z"))]);
    expect(Number(rows[0]?.amount)).toBe(100);
  });

  it("حذف معلّق لسه بيشيل الصف", () => {
    const rows = applyQueuedPaymentWrites([pay()], [write("payment_delete", { id: "p1" })]);
    expect(rows).toHaveLength(0);
  });
});
