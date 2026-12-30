import type { Invoice, Party, Payment, Product } from "../types";

/**
 * **بذرة قياس: سند قبض مربوط بفاتورة** (٣٠ ديسمبر ٢٠٢٦، قايمة مراجع المراجع بالحرف).
 *
 * ليه: بيانات مينا فيها **٣٬٩٢٣ سند من ٣٬٩٢٤ بلا `invoice_id`** — مفيش ولا سند مربوط بفاتورة. فسقف
 * ردّ الكاش (`2c2cfbb4`) مينفعش يتقاس عليها: أي قياس بيقع على «مفيش ربط» وبيعدّي كأنه صح.
 * البذرة دي بتعمل الحالة اللي ما بتوجدش عنده، **في الهارنس بس** — مفيش أي كتابة على بياناته.
 *
 * القايمة اللي اتبنت عليها (كل بند في مكانه):
 *  ١. عميل `customers.id` = `invoices.party_id` بالظبط.
 *  ٢. فاتورة آجل ٥٠٠ مدفوع منها ٣٠٠.
 *  ٣. فاتورة شراء ٣٢٠ مدفوعة ٠ — عشان يتقاس إن المدفوع ما بيسحبش سندات حد تاني.
 *  ٤. سند مربوط: `invoice_id` + `party_id` + `party_type: "customer"` + `method` + `amount`.
 *  ٥. حالة `paid_amount > total` زي L-CR-16715: إجمالي ٤٬١٠٥ ومدفوع ٧٬٤٢٥.
 *  ٦. صنف بكمية في المخزن عشان سطر المرتجع يتحل.
 *  ٨. (زيادة، ٣٠ ديسمبر ٢٠٢٦) سندات طرف غير مربوطة ٤٠٠ على فاتورة آجل ٥٠٠ ⇒ مدفوع ٤٠٠ وباقي
 *     ١٠٠ = رصيد الطرف.
 *  ٧. (زيادة، ٣٠ ديسمبر ٢٠٢٦) فاتورة نقدي قديمة ٥٠٠ بـ`paid_amount = 0` و`payment_recorded` غير
 *     محدد — الحالة مش موجودة في بيانات مينا خالص: كل النقدي اللي `paid_amount` بتاعه صفر إجماليه
 *     صفر كمان. القاعدة: النقدي القديم بلا `payment_recorded` = مدفوع بالكامل.
 */

const at = "2026-12-29T10:00:00.000Z";

/** ١. العميل — نفس المعرّف اللي الفواتير بتشاور عليه. */
export const seedCustomerId = "seed-party-1";
export const seedCustomer = {
  id: seedCustomerId,
  name: "عميل القياس (بذرة)",
  party_type: "customer",
  opening_balance: 0,
  phone: null,
  created_at: at,
} as unknown as Party;

/** ٦. الصنف: كمية في المخزن + سعر شراء معروف (التكلفة جاية من فاتورة الشراء تحت). */
export const seedProduct = {
  id: "seed-prod-1",
  name: "صنف القياس (بذرة)",
  unit: "قطعة",
  qty: 50,
  cost_price: 40,
  sale_price: 100,
  created_at: at,
} as unknown as Product;

/** ٣. فاتورة شراء ٣٢٠ مدفوعة ٠ — وفيها سطر الصنف (٨ × ٤٠ = ٣٢٠) فتكلفته معروفة. */
export const seedPurchase = {
  id: "seed-purchase-1",
  number: "PU-SEED-1",
  invoice_type: "purchase",
  party_id: null,
  party_name: "مورد (بذرة)",
  subtotal: 320,
  discount: 0,
  total: 320,
  paid_amount: 0,
  payment_recorded: true,
  created_at: "2026-12-01T09:00:00.000Z",
  invoice_items: [
    {
      id: "seed-purchase-line-1",
      invoice_id: "seed-purchase-1",
      product_id: "seed-prod-1",
      product_name: "صنف القياس (بذرة)",
      qty: 8,
      price: 40,
      cost_price: 40,
      total: 320,
    },
  ],
} as unknown as Invoice;

/** ٢. فاتورة الآجل ٥٠٠ اللي اتدفع منها ٣٠٠ بسند مربوط (٤). */
export const seedInvoice = {
  id: "seed-invoice-1",
  number: "CR-SEED-1",
  invoice_type: "credit_sale",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  subtotal: 500,
  discount: 0,
  total: 500,
  paid_amount: 0,
  payment_recorded: false,
  created_at: at,
  invoice_items: [
    {
      id: "seed-line-1",
      invoice_id: "seed-invoice-1",
      product_id: "seed-prod-1",
      product_name: "صنف القياس (بذرة)",
      qty: 5,
      price: 100,
      cost_price: 40,
      total: 500,
    },
  ],
} as unknown as Invoice;

/** ٤. السند المربوط: ٣٠٠ على الفاتورة دي، بنفس الأعمدة اللي البرنامج بيكتبها. */
export const seedVoucher = {
  id: "seed-payment-1",
  party_type: "customer",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  invoice_id: "seed-invoice-1",
  direction: "in",
  amount: 300,
  method: "نقدي",
  created_at: at,
} as unknown as Payment;

/**
 * ٥. حالة `paid_amount > total` — نسخة من L-CR-16715: إجمالي ٤٬١٠٥ ومدفوع ٧٬٤٢٥.
 * المدفوع هنا مكتوب على الفاتورة نفسها (مش بسند)، زي ما الصف القديم متسجّل عند مينا.
 */
export const seedOverpaidInvoice = {
  id: "seed-invoice-2",
  number: "CR-SEED-2",
  invoice_type: "credit_sale",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  subtotal: 4105,
  discount: 0,
  total: 4105,
  paid_amount: 7425,
  payment_recorded: true,
  created_at: "2026-12-20T10:00:00.000Z",
  invoice_items: [],
} as unknown as Invoice;

/** ٧. نقدي قديم ٥٠٠: `paid_amount` صفر و`payment_recorded` مش مكتوب ⇒ مدفوع بالكامل. */
export const seedLegacyCashInvoice = {
  id: "seed-invoice-3",
  number: "CS-SEED-3",
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "بيع نقدي (بذرة)",
  subtotal: 500,
  discount: 0,
  total: 500,
  paid_amount: 0,
  created_at: "2025-03-14T10:00:00.000Z",
  invoice_items: [],
} as unknown as Invoice;

/**
 * ٩. (٣٠ ديسمبر ٢٠٢٦، دليل مراجع المراجع) فاتورتين وسند واحد: شراء ٣٢٠ مدفوعة ٠ لمورد، وآجل ٢٠٠
 * للعميل عليها سند ٢٠٠. شاشة فاتورة الشراء كانت بتوري «مدفوع ٠» فوق و«مدفوع ٢٠٠ · باقي ١٢٠» في
 * بلوك حساب المورد — رقمين في نفس الصفحة.
 */
export const seedSupplierId = "seed-supplier-1";
export const seedSupplier = {
  id: seedSupplierId,
  name: "مورد القياس (بذرة)",
  party_type: "supplier",
  opening_balance: 0,
  phone: null,
  created_at: at,
} as unknown as Party;

export const seedPurchaseWithParty = {
  ...seedPurchase,
  id: "seed-purchase-2",
  number: "PU-SEED-2",
  party_id: seedSupplierId,
  party_name: "مورد القياس (بذرة)",
} as unknown as Invoice;

export const seedCustomerInvoice200 = {
  id: "seed-invoice-4",
  number: "CR-SEED-4",
  invoice_type: "credit_sale",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  subtotal: 200,
  discount: 0,
  total: 200,
  paid_amount: 0,
  payment_recorded: false,
  created_at: "2026-12-29T11:00:00.000Z",
  invoice_items: [],
} as unknown as Invoice;

export const seedCustomerVoucher200 = {
  id: "seed-payment-200",
  party_type: "customer",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  invoice_id: "seed-invoice-4",
  direction: "in",
  amount: 200,
  method: "نقدي",
  created_at: "2026-12-29T11:00:00.000Z",
} as unknown as Payment;

/** ٨. سندات طرف غير مربوطة: ٢٥٠ + ١٥٠ = ٤٠٠ بتتوزّع على فاتورة الطرف. */
export const seedPartyVoucherA = {
  id: "seed-payment-a",
  party_type: "customer",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  invoice_id: null,
  direction: "in",
  amount: 250,
  method: "نقدي",
  created_at: "2026-12-27T10:00:00.000Z",
} as unknown as Payment;

export const seedPartyVoucherB = {
  id: "seed-payment-b",
  party_type: "customer",
  party_id: seedCustomerId,
  party_name: "عميل القياس (بذرة)",
  invoice_id: null,
  direction: "in",
  amount: 150,
  method: "إنستا باي",
  created_at: "2026-12-28T10:00:00.000Z",
} as unknown as Payment;

/** الأرقام اللي المفروض تطلع من البذرة — أي قياس بيخالفها يبقى البذرة اتغيّرت أو الحساب اتغيّر. */
export const seedExpected = {
  /** ٢. */
  total: 500,
  paid: 300,
  remaining: 200,
  /** ٣. */
  purchaseTotal: 320,
  purchasePaid: 0,
  /** ٤. */
  voucherAmount: 300,
  /** ٥. */
  overpaidTotal: 4105,
  overpaidPaid: 7425,
  overpaidExtra: 3320,
  /** ٦. */
  productQty: 50,
  costPrice: 40,
  /** ٧. */
  legacyCashTotal: 500,
  legacyCashPaid: 500,
  /** ٨. */
  partyVouchers: 400,
  afterPartyVouchersRemaining: 100,
} as const;

export const seedRows = () => ({
  parties: [seedCustomer],
  products: [seedProduct],
  invoices: [seedPurchase, seedInvoice, seedOverpaidInvoice, seedLegacyCashInvoice],
  payments: [seedVoucher],
});
