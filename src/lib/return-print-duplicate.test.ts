import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **الحساب السابق على مطبوع المرتجع: نسخة الجهاز بلا رقم** (٢٢ ديسمبر ٢٠٢٦، مرتجع ١٠٧٥٩ — فرق ٥٠).
 *
 * الإصلاح المسجّل (٢٠ ديسمبر) بيوحّد نسختين لنفس المستند بمفتاح «النوع + رقم المستند». **بس** النسخة
 * اللي اتعملت على التليفون بتبقى **بلا رقم** لحد ما السيرفر يدّيها رقم، فمفتاحها `id:...` ومفتاح نسخة
 * السيرفر `sale_return:10759` — يعني المستند الواحد بيتحسب مرتين، والفرق يبان في «الحساب السابق».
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

const printedReturn = {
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

/** نفس المرتجع كما اتعمل على التليفون: بلا رقم. */
const deviceCopy = { ...printedReturn, id: "loc-1", number: null } as unknown as Invoice;

const previousOf = (invoices: Invoice[]) => invoiceBalance(printedReturn, 0, invoices, [] as Payment[], "customer").previous;

describe("الحساب السابق على مطبوع المرتجع", () => {
  it("نسخة واحدة: ١٠٠٠", () => {
    expect(previousOf([oldSale, printedReturn])).toBe(1000);
  });

  /**
   * **عيب مفتوح، متسجّل مش متصلّح**: التست ده بيفشل دلوقتي (بيطلع ٩٥٠ بدل ١٠٠٠) — وده المطلوب إثباته.
   * متساب `skip` لحد ما مينا يوافق على تغيير الرقم، وبعدها بيتشال الـ`skip` وهو الحارس.
   */
  it.skip("نسخة الجهاز بلا رقم + نسخة السيرفر: المفروض برضه ١٠٠٠ — حاليًا ٩٥٠ (بيتخصم مرتين)", () => {
    expect(previousOf([oldSale, printedReturn, deviceCopy])).toBe(1000);
  });
});
