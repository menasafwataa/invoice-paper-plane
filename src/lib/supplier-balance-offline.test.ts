import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");
const PENDING = readFileSync(resolve(process.cwd(), "src/lib/pending.ts"), "utf8");

/**
 * أرصدة الموردين أوفلاين (٢٠ ديسمبر ٢٠٢٦): الرقم بيتحسب على الجهاز من الرصيد الافتتاحي + فواتير
 * الشراء + سندات الصرف، لكن البوابة كانت على `party_balances` (RPC السيرفر) — أوفلاين كل الأرصدة
 * «غير متاح». القاعدة: «غير متاح» بس لما مستندات الجهاز ناقصة.
 */
describe("أرصدة الموردين على الجهاز", () => {
  it("البوابة على المستندات مش على جدول أرصدة السيرفر", () => {
    // تلات نداءات بره الشرط (خطّافات شرطية كانت بتكسر الرندر) — نفس المعنى: البوابة على
    // مستندات الجهاز التلاتة.
    expect(SCREEN).toContain('const invoicesNotLoaded = useNotLoaded("invoices");');
    expect(SCREEN).toContain('const paymentsNotLoaded = useNotLoaded("payments");');
    expect(SCREEN).toContain('const kindNotLoaded = useNotLoaded(kind);');
    expect(SCREEN).toContain("const balancesMissing = !isLocalOnly() && (invoicesNotLoaded || paymentsNotLoaded || kindNotLoaded);");
    expect(stripComments(SCREEN)).not.toContain('const balancesMissing = useNotLoaded("party_balances");');
  });

  it("حساب الجهاز بيشمل الموردين والرصيد الافتتاحي", () => {
    expect(PENDING).toContain("devicePartyBalances({ customers: withOpening(customers), suppliers: withOpening(suppliers), invoices: serverInvoices, payments: serverPayments })");
    expect(PENDING).toContain("withOpening: true");
  });
});
