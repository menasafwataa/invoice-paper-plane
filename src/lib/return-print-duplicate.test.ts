import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import { setSyncIdsForTests } from "./sync-id-map";
import type { Invoice, Payment } from "./types";

/**
 * **مستند واحد = حركة واحدة، بالإقرار مش بالتخمين** (٢٢ ديسمبر ٢٠٢٦، مرتجع ١٠٧٥٩: ٣٥٧٠ بدل ٣٦٢٠).
 *
 * المستند اللي بيتعمل على التليفون بياخد معرّف من الجهاز، والسيرفر بيدّيه معرّف تاني. الربط بينهم
 * **إقرار مزامنة** بيكتبه البرنامج لحظة ما الطابور يقول «وصل» — مش استنتاج من النوع/الإجمالي/اليوم،
 * لأن ده كان هيدمج مرتجعين حقيقيين متساويين في نفس اليوم ويخفي مديونية.
 *
 * الاختبارين دول هما البوابة: نسختين لنفس المستند = مرة واحدة، ومستندين حقيقيين = مرتين.
 */
const oldSale = {
  id: "i-old",
  number: "10001",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 0,
  party_id: "c1",
  created_at: "2026-12-01T10:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

const serverReturn = {
  id: "srv-1",
  number: "10759",
  invoice_type: "sale_return",
  total: 50,
  paid_amount: 0,
  refund_cash: 0,
  party_id: "c1",
  created_at: "2026-12-21T10:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

/** نفس المرتجع كما اتعمل على التليفون: بلا رقم، ومعرّف من الجهاز. */
const deviceCopy = { ...serverReturn, id: "loc-1", number: null } as unknown as Invoice;

/** مرتجع تاني حقيقي، بنفس القيمة ونفس اليوم، ومعرّفه من الجهاز ولسه ما اترفعش. */
const secondReturn = { ...serverReturn, id: "loc-2", number: null, total: 30 } as unknown as Invoice;

const previousOf = (invoices: Invoice[]) => invoiceBalance(serverReturn, 0, invoices, [] as Payment[], "customer").previous;

describe("الحساب السابق على مطبوع المرتجع", () => {
  it("مستند واحد بنسختين ومعاه إقرار مزامنة ← يتحسب مرة واحدة: ١٠٠٠", () => {
    setSyncIdsForTests({ "loc-1": "srv-1" });
    expect(previousOf([oldSale, serverReturn, deviceCopy])).toBe(1000);
  });

  it("مرتجع تاني حقيقي في نفس اليوم ← يتحسب لوحده: ١٠٠٠ − ٣٠ = ٩٧٠", () => {
    // مفيش إقرار لـ`loc-2`: ده مستند تاني بجد، وبيتحسب.
    setSyncIdsForTests({ "loc-1": "srv-1" });
    expect(previousOf([oldSale, serverReturn, deviceCopy, secondReturn])).toBe(970);
  });

  it("ومفيش إقرار خالص ← ما بندمجش حاجة: ٩٥٠ (النسختين بيتحسبوا)", () => {
    setSyncIdsForTests({});
    expect(previousOf([oldSale, serverReturn, deviceCopy])).toBe(950);
  });
});
