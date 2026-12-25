import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { auditInvoicesWithoutParty, partyAuditLine } from "./party-audit";
import type { Invoice, Party } from "./types";

/**
 * حارس «فواتير بلا طرف» (٢٠ ديسمبر ٢٠٢٦): مسار التعديل كان ممكن يحفظ `party_id = null` لو الفورم
 * اتبنى قبل ما الفاتورة توصل.
 */
const inv = (id: string, partyName: string | null, partyId: string | null = null) =>
  ({ id, number: id, party_name: partyName, party_id: partyId, invoice_type: "credit_sale", total: 100 }) as unknown as Invoice;
const party = (id: string, name: string) => ({ id, name }) as unknown as Party;

describe("فحص الفواتير بلا طرف", () => {
  it("بيعدّ اللي اسمه بيطابق طرف واحد بس كـ«ينفع يترجع»", () => {
    const audit = auditInvoicesWithoutParty(
      [inv("1", "عميل تجريبي ١"), inv("2", "هانز جبرة")],
      [party("p1", "عميل تجريبي ١"), party("p2", "هانز جبرة")],
    );
    expect(audit.missing).toHaveLength(2);
    expect(audit.repairable).toHaveLength(2);
    expect(audit.ambiguous).toHaveLength(0);
  });

  it("الاسم المكرر أو الغايب = محتاج مراجعة، مش بنلمسه", () => {
    const audit = auditInvoicesWithoutParty(
      [inv("1", "أحمد"), inv("2", "مش موجود")],
      [party("p1", "أحمد"), party("p2", "أحمد")],
    );
    expect(audit.repairable).toHaveLength(0);
    expect(audit.ambiguous).toHaveLength(2);
  });

  it("فاتورة من غير اسم = نقدي بطبيعتها، مش عيب", () => {
    const audit = auditInvoicesWithoutParty([inv("1", null)], []);
    expect(audit.missing).toHaveLength(0);
    expect(audit.cashLike).toBe(1);
  });

  it("الفاتورة اللي ليها طرف ما بتتحسبش", () => {
    const audit = auditInvoicesWithoutParty([inv("1", "أحمد", "p1")], [party("p1", "أحمد")]);
    expect(audit.missing).toHaveLength(0);
  });

  it("السطر بيتقرا بالأرقام", () => {
    const audit = auditInvoicesWithoutParty([inv("1", "أحمد"), inv("2", "؟")], [party("p1", "أحمد")]);
    expect(partyAuditLine(audit, 10732)).toBe("2 / 10732 · 1 ينفع يترجع · 1 محتاج مراجعة");
    expect(partyAuditLine(auditInvoicesWithoutParty([], []), 10)).toBe("0 / 10");
  });
});

describe("مفيش مسار حفظ بيكتب طرف فاضي على فاتورة ليها طرف", () => {
  const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
  it("الحفظ بيحتفظ بطرف الفاتورة", () => {
    expect(src).toContain("party_id: partyId ?? editing?.party_id ?? null,");
  });
});
