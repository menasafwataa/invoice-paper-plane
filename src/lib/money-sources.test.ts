import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A guard against the defect class that produced -39,765 for a customer whose balance is zero.
 *
 * Two rules, checked on the source itself, because the mistake is not a wrong formula - every
 * formula was right. It was a screen that worked a money figure out from a whole-company list that
 * never finishes downloading, and a screen that added a device-side opening balance to a server
 * figure. Both look completely ordinary in a diff, so they are caught here instead.
 */

const SRC = join(process.cwd(), "src");

/** Lists that hold the whole company's history: too big to finish on a weak connection. */
const WHOLE_LISTS = ["invoicesQuery(", "paymentsQuery(", "expensesQuery(", "invoiceItemsQuery(", "invoiceHeadersQuery("];

/** Functions that turn those lists into a money figure. */
const MONEY = ["partyBalance(", "balanceFromMap(", "agingBuckets(", "statementRows("];

/** Reading the queue's own writes and folding them into a figure: only where that is the design. */
const PENDING_HOOKS = ["usePendingPayments", "usePendingInvoices", "usePendingExpenses"];

/**
 * Files allowed to break a rule, each with the reason. Adding one is a deliberate act: it is the
 * only place the pattern may live, and it has to say why.
 */
const ALLOWED: Record<string, string> = {
  // The one place a balance is composed: it decides whether the opening balance may be added.
  "lib/accounting.ts": "defines partyBalance/balanceFromMap/displayedBalance",
  // The one place queued writes are folded into figures, for every screen.
  "lib/pending.ts": "the single merge point for queued writes",
  // Collections keeps its old on-phone aging only while party_aging() is not installed; the money
  // it shows comes from the server (party_aging + party_balances) in every other case.
  "routes/_authenticated/collections.tsx": "aging fallback while the SQL is not installed",
  // تذكيرات النهاردة بتحسب من مستندات الجهاز بنفس `agingBuckets` ونفس مصدر التحصيلات — شاشة تانية
  // على نفس القاعدة، مش مصدر تالت للحساب.
  "routes/_authenticated/reminders.tsx": "same device-document aging as collections",
  // The invoice item price history is a per-party query, not a company-wide list, and it is not a
  // balance; it is allowed to read items for one party.
  "routes/_authenticated/new-invoice.tsx": "per-party price history, no balance maths on lists",
  // **مرجع تست، مش مصدر في البرنامج** (٢٨ ديسمبر ٢٠٢٦): `partyBalance` اتشالت من `accounting.ts`
  // لأنها كانت نسخة تالتة من الحساب، والملف ده بيعرّفها تاني لـ٩ ملفات تست بنفس دوال الشاشات
  // (`balanceFromMap` على `partyBalanceMap`) — يعني التستات بتقيس السلوك الحالي، مش نسخة قديمة منه.
  "lib/party-balance-reference.ts": "test-only reference that calls the current functions",
  // **سندات الفاتورة على صفحتها** (٢٤ ديسمبر ٢٠٢٦): الصفحة بتعرض «المدفوع» و«الباقي» لفاتورة
  // واحدة، فلازم تشوف سندها اللي لسه في الطابور. الطي نفسه بيحصل في `pending.ts` —
  // `applyQueuedPaymentWrites` و`paymentsOfInvoiceParty` — والشاشة بتجمّع مخرجاتهم بس. الاستيراد
  // هو اللي التست بيمسكه، مش حساب تاني في الشاشة.
  "routes/_authenticated/invoice.$id.tsx": "invoice page folds its own queued vouchers through pending.ts",

  /* Known debt, listed so it is visible rather than silent. Each one is an audit item still open. */
  // A9: the voucher's remaining balance is worked out from the payments list. PR 5 removes it.
  "routes/_authenticated/payments.tsx": "A9 - voucher balance from the list, PR 5",
  // These show queued rows inside lists they display (an invoice he just saved must appear), which
  // is the right thing. None of them turns a queued row into a balance: that is `pending.ts`.
  "routes/_authenticated/index.tsx": "lists queued invoices as rows",
  "routes/_authenticated/invoices.tsx": "lists queued invoices as rows",
  "routes/_authenticated/profits.tsx": "period totals include queued invoices",
  "routes/_authenticated/reports.tsx": "period totals include queued invoices",
  "routes/_authenticated/statement.$kind.$id.tsx": "statement shows queued vouchers as rows",
  "routes/_authenticated/uncosted.tsx": "queued invoices are included in the list",
  "routes/_authenticated/profit-rank.tsx": "queued invoices are included in the ranking",
  "routes/_authenticated/visits.tsx": "queued sales count as visits",
  // Cash per rep: the server adds it up and queued vouchers are folded in on top, because money
  // handed over on this phone has not reached the server yet. One figure, one place, by design.
  "routes/_authenticated/custody.tsx": "queued vouchers folded into cash per rep",
};

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

const files = sources(SRC).map((path) => ({
  path,
  rel: path.slice(SRC.length + 1),
  text: readFileSync(path, "utf8"),
}));

/** A file that does not read the whole company, or does not turn it into money, is fine. */
const offenders = (needles: string[], alsoNeedles: string[]) =>
  files
    .filter((f) => !ALLOWED[f.rel])
    .filter((f) => needles.some((n) => f.text.includes(n)) && alsoNeedles.some((n) => f.text.includes(n)))
    .map((f) => f.rel);

describe("money never comes from a whole-company list", () => {
  it("no screen adds up money from the full invoice/payment/expense lists", () => {
    expect(offenders(WHOLE_LISTS, MONEY)).toEqual([]);
  });

  it("every balance goes through displayedBalance, never balanceFromMap directly", () => {
    const direct = files
      .filter((f) => !ALLOWED[f.rel])
      .filter((f) => /balanceFromMap\(/.test(f.text))
      .map((f) => f.rel);
    expect(direct).toEqual([]);
  });

  it("queued writes are folded into a figure in one place only", () => {
    const importers = files
      .filter((f) => !ALLOWED[f.rel])
      .filter((f) => /import[^;]*\b(usePendingPayments|usePendingInvoices|usePendingExpenses)\b/s.test(f.text))
      .map((f) => f.rel);
    expect(importers).toEqual([]);
  });

  it("the allow-list only names files that exist", () => {
    for (const rel of Object.keys(ALLOWED)) {
      expect(files.some((f) => f.rel === rel), rel).toBe(true);
    }
  });
});
