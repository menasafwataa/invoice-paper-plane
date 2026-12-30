import { describe, expect, it } from "vitest";
import { invoiceBalance, linkedPaidToInvoice, paidOnInvoice } from "../accounting";
import { paymentsOfInvoiceParty } from "../paid-allocation";
import {
  seedCustomer,
  seedExpected,
  seedInvoice,
  seedLegacyCashInvoice,
  seedOverpaidInvoice,
  seedPartyVoucherA,
  seedPartyVoucherB,
  seedCustomerInvoice200,
  seedCustomerVoucher200,
  seedPurchaseWithParty,
  seedSupplier,
  seedProduct,
  seedPurchase,
  seedVoucher,
} from "./seed-linked-voucher";

/**
 * **البذرة نفسها بتتقاس** (٣٠ ديسمبر ٢٠٢٦): بذرة بتتحسب غلط بتخلي كل قياس عليها غلط. التست ده
 * بيثبّت الستة بنود اللي القايمة طلبتهم، والأرقام اللي أي مراجع هيقيس عليها.
 */
describe("بذرة السند المربوط", () => {
  const invoices = [seedPurchase, seedInvoice, seedOverpaidInvoice, seedLegacyCashInvoice];
  const bal = invoiceBalance(seedInvoice, 0, invoices, [seedVoucher], "customer");

  it("١) العميل بنفس معرّف الفواتير", () => {
    expect(seedInvoice.party_id).toBe(seedCustomer.id);
    expect(seedPurchase.party_id).toBeNull();
    expect(seedOverpaidInvoice.party_id).toBe(seedCustomer.id);
  });

  it("٢) آجل ٥٠٠ مدفوع منها ٣٠٠ بسند مربوط ⇒ باقي ٢٠٠", () => {
    expect(Number(seedInvoice.total)).toBe(seedExpected.total);
    expect(Number(seedInvoice.paid_amount)).toBe(0); // الفلوس دخلت بسند، مش على العمود
    expect(linkedPaidToInvoice(seedInvoice.id, [seedVoucher], "customer")).toBe(seedExpected.paid);
    expect(bal.remaining).toBe(seedExpected.remaining);
    expect(bal.effect).toBe(seedExpected.total - seedExpected.paid);
  });

  it("٣) فاتورة شراء ٣٢٠ مدفوعة ٠ — مدفوعها ما بيسحبش سند العميل", () => {
    const purchaseBal = invoiceBalance(seedPurchase, 0, invoices, [seedVoucher], "supplier");
    expect(Number(seedPurchase.total)).toBe(seedExpected.purchaseTotal);
    expect(paidOnInvoice(seedPurchase)).toBe(seedExpected.purchasePaid);
    expect(linkedPaidToInvoice(seedPurchase.id, [seedVoucher], "supplier")).toBe(0);
    expect(purchaseBal.remaining).toBe(seedExpected.purchaseTotal);
  });

  it("٤) السند فيه الأعمدة الأربعة: invoice_id · party_id · party_type · method", () => {
    expect(seedVoucher.invoice_id).toBe(seedInvoice.id);
    expect(seedVoucher.party_id).toBe(seedCustomer.id);
    expect(seedVoucher.party_type).toBe("customer");
    expect(seedVoucher.method).toBeTruthy();
    expect(Number(seedVoucher.amount)).toBe(seedExpected.voucherAmount);
  });

  it("٥) paid_amount > total (زي L-CR-16715): ٤٬١٠٥ مدفوع ٧٬٤٢٥ ⇒ زيادة ٣٬٣٢٠ وباقي صفر", () => {
    const over = invoiceBalance(seedOverpaidInvoice, 0, invoices, [], "customer");
    expect(paidOnInvoice(seedOverpaidInvoice)).toBe(seedExpected.overpaidPaid);
    expect(over.remaining).toBe(0);
    expect(over.overpaid).toBe(seedExpected.overpaidExtra);
  });

  it("٦) الصنف له كمية في المخزن وسعر شراء معروف من فاتورة الشراء", () => {
    expect(seedProduct.qty).toBe(seedExpected.productQty);
    expect(Number(seedProduct.cost_price)).toBe(seedExpected.costPrice);
    expect(seedPurchase.invoice_items?.[0]?.product_id).toBe(seedProduct.id);
  });

  it("٧) نقدي قديم ٥٠٠ بـ paid_amount = 0 وبلا payment_recorded ⇒ مدفوع ٥٠٠ وباقي ٠", () => {
    const legacy = invoiceBalance(seedLegacyCashInvoice, 0, invoices, [], "customer");
    expect(Number(seedLegacyCashInvoice.paid_amount)).toBe(0);
    expect(seedLegacyCashInvoice.payment_recorded).toBeUndefined();
    expect(paidOnInvoice(seedLegacyCashInvoice)).toBe(seedExpected.legacyCashPaid);
    expect(legacy.remaining).toBe(0);
  });

  it("٨) آجل ٥٠٠ وسندات طرف غير مربوطة ٤٠٠ ⇒ مدفوع ٤٠٠ · باقي ١٠٠ = رصيد الطرف", () => {
    const vouchers = [seedPartyVoucherA, seedPartyVoucherB];
    const one = invoiceBalance(seedInvoice, 0, [seedInvoice], vouchers, "customer");
    expect(Number(seedPartyVoucherA.amount) + Number(seedPartyVoucherB.amount)).toBe(seedExpected.partyVouchers);
    expect(one.remaining).toBe(seedExpected.afterPartyVouchersRemaining);
    // رصيد الطرف = إجمالي الفاتورة − السندات، ونفس رقم الباقي لأنها الفاتورة الوحيدة.
    expect(one.current).toBe(seedExpected.afterPartyVouchersRemaining);
  });

  it("٨ب) السند المربوط بفاتورة تانية ما بينزلش على فاتورة الشراء (عيب ١٩)", () => {
    // السند ٣٠٠ مربوط بفاتورة الآجل، والفاتورتين في نفس القايمة. فاتورة الشراء ٣٢٠ لازم تفضل
    // مدفوعة ٠ وباقي ٣٢٠ — قبل الإصلاح كان السند بيتحوّل لسند «على الحساب» ويتوزّع عليها.
    const both = [seedPurchase, seedInvoice];
    const purchase = invoiceBalance(seedPurchase, 0, both, [seedVoucher], "supplier");
    expect(paidOnInvoice(seedPurchase)).toBe(0);
    expect(purchase.remaining).toBe(seedExpected.purchaseTotal);
    // والآجل ما اتغيّرش: السند المربوط لسه بينزل عليها هي بس.
    expect(invoiceBalance(seedInvoice, 0, both, [seedVoucher], "customer").remaining).toBe(seedExpected.remaining);
  });

  it("٩) فاتورتين وسند واحد: الشراء «مدفوع ٠ · باقي ٣٢٠» في المكانين", () => {
    // نفس قايمة السندات اللي شاشة فاتورة الشراء بتقراها (سندات طرف المورد + الطابور + المحلي،
    // بلا فلترة) — والإصلاح بيفلترها بطرف الفاتورة قبل الحساب.
    const raw = [seedCustomerVoucher200, seedVoucher, seedPartyVoucherA, seedPartyVoucherB];
    const supplierPayments = paymentsOfInvoiceParty(seedPurchaseWithParty, raw);
    const supplierInvoices = [seedPurchaseWithParty];
    const block = invoiceBalance(seedPurchaseWithParty, 0, supplierInvoices, supplierPayments, "supplier");
    // السطر اللي فوق (paid_amount الخام) صفر أصلًا، والبلوك لازم يقول نفس الكلام.
    expect(paidOnInvoice(seedPurchaseWithParty)).toBe(0);
    expect(block.effect).toBe(seedExpected.purchaseTotal);
    expect(block.remaining).toBe(seedExpected.purchaseTotal);
    expect(linkedPaidToInvoice(seedPurchaseWithParty.id, supplierPayments, "supplier")).toBe(0);
    // والسند ٢٠٠ لسه بينزل على فاتورة العميل بس.
    const customerPayments = paymentsOfInvoiceParty(seedCustomerInvoice200, raw);
    expect(invoiceBalance(seedCustomerInvoice200, 0, [seedCustomerInvoice200], customerPayments, "customer").remaining).toBe(0);
  });
});
