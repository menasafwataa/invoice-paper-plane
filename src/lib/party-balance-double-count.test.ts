import { describe, expect, it } from "vitest";
import { displayedBalance } from "./accounting";
import { partyBalanceMapOf } from "./pending";
import type { Invoice, Party } from "./types";
import type { QueuedInvoice } from "./offline-queue";

/**
 * حارس: **المستند الواحد ما يتحسبش مرتين في رصيد الطرف** (٢٥ ديسمبر ٢٠٢٦).
 *
 * القياس اللي الحارس ده بيثبّته (vc342): عميل رصيده ‎−٨٠٠ في القايمة والكشف، وبعد إضافة **مورد**
 * (من غير أي تغيير في مستنداته) القايمة بقت ١٫٨٠٠ والكشف فضل ٨٠٠ — الفرق ١٫٠٠٠ = فاتورته.
 * السبب: الفاتورة موجودة في قايمة الجهاز بمعرّفها، وفي الطابور بمعرّف الحفظ (`localId`)، والفلتر
 * كان بيمسك الـid والرقم بس — فالاتنين بيتحسبوا.
 */
const CLIENT = "L-CS-00001";

const customer = { id: "c1", name: "عميل أ", phone: null, address: null, opening_balance: 0, created_at: "2026-12-01T00:00:00.000Z" } as Party;
const supplier = { id: "s1", name: "مورد أ", phone: null, address: null, opening_balance: 400, created_at: "2026-12-01T00:00:00.000Z" } as Party;

/** نفس الفاتورة كما هي على الجهاز: معرّفها الحقيقي، ومفتاح الحفظ بتاعها. */
const onDevice = {
  id: "inv-1",
  client_id: CLIENT,
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل أ",
  subtotal: 1000,
  discount: 0,
  total: 1000,
  paid_amount: 0,
  created_at: "2026-12-25T18:00:00+02:00",
  invoice_items: [],
} as unknown as Invoice;

const queuedRow = {
  localId: CLIENT,
  local: true,
  kind: "invoice",
  createdAt: 1,
  invoice: { ...onDevice, id: undefined } as never,
  items: [],
} as unknown as QueuedInvoice;

const purchase = {
  id: "pinv-1",
  invoice_type: "purchase",
  party_id: "s1",
  party_name: "مورد أ",
  subtotal: 600,
  discount: 0,
  total: 600,
  paid_amount: 0,
  created_at: "2026-12-25T18:05:00+02:00",
  invoice_items: [],
} as unknown as Invoice;

const build = (invoices: Invoice[], queue: QueuedInvoice[]) =>
  partyBalanceMapOf({
    server: undefined as never,
    serverInvoices: invoices,
    serverPayments: [],
    customers: [customer],
    suppliers: [supplier],
    counts: null,
    queue,
    writes: [],
  });

const customerBalance = (map: ReturnType<typeof build>) =>
  displayedBalance(map, "customer", "c1", 0, undefined);

describe("رصيد الطرف ما يتضاعفش", () => {
  it("نفس الفاتورة على الجهاز وفي الطابور = ١٫٠٠٠ مش ٢٫٠٠٠", () => {
    expect(customerBalance(build([onDevice], [queuedRow]))).toBe(1000);
  });

  it("إضافة فاتورة شراء لمورد ما بتغيّرش رصيد العميل", () => {
    const before = customerBalance(build([onDevice], [queuedRow]));
    const after = customerBalance(build([onDevice, purchase], [queuedRow]));
    expect(after).toBe(before);
    expect(after).toBe(1000);
  });
});

/**
 * **ناحية المورد** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: فاتورة شراء آجل ٢٠٠ اتحفظت فعلًا، والقايمة
 * والكشف قالوا ٠ للمورد). صف الجهاز كان بلا `party_id` وصف الطابور شايله — فتوحيد الصفين بمفتاح
 * الحفظ خلّى الصف اللي بيتحسب هو اللي بلا طرف.
 */
describe("فاتورة شراء آجل بتوصل لرصيد المورد", () => {
  it("صف الجهاز بلا طرف + صف الطابور فيه طرف ⇒ الفاتورة بتتحسب على المورد", () => {
    const devicePurchase = {
      ...purchase,
      client_id: "L-PU-00003",
      party_id: null,
    } as unknown as Invoice;
    const queuedPurchase = {
      localId: "L-PU-00003",
      local: true,
      kind: "invoice",
      createdAt: 2,
      invoice: { ...purchase, id: undefined } as never,
      items: [],
    } as unknown as QueuedInvoice;
    const map = build([devicePurchase], [queuedPurchase]);
    // ٤٠٠ افتتاحي المورد + ٦٠٠ فاتورة الشراء — المهم إن الفاتورة بقت محسوبة على الطرف.
    expect(displayedBalance(map, "supplier", "s1", 0, undefined)).toBe(1000);
  });
});

/**
 * **رصيد المورد لما الفاتورة تكون في الطابور بس** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع: فاتورة شراء ٢٠٠
 * في الكاش وقايمة الموردين «المستحق ٠»).
 *
 * الاختبار ده بيثبت إن الخريطة نفسها بتحسب المورد صح لو الصف وصلها (من القايمة أو من الطابور) —
 * يعني الصفر مش عيب في حساب الرصيد، عيب في المستند اللي ما وصلش للخريطة.
 */
describe("رصيد المورد من الطابور", () => {
  it("فاتورة شراء في الطابور بس ⇒ المورد ٢٠٠", () => {
    const queuedPurchase = {
      localId: "L-PU-00003",
      local: true,
      kind: "invoice",
      createdAt: 3,
      invoice: { ...purchase, id: undefined } as never,
      items: [],
    } as unknown as QueuedInvoice;
    const map = build([], [queuedPurchase]);
    // ٤٠٠ افتتاحي المورد + ٦٠٠ شراء من الطابور
    expect(displayedBalance(map, "supplier", "s1", 0, undefined)).toBe(1000);
  });
});
