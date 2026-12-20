import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * Both faces Mena saw — «الصفحة دي محتاجة نت» and «تعذر تحميل الصفحة» — were the same defect: the
 * invoice screen would not paint until the whole history arrived. A slow or failed history query
 * must cost the history, never the draft.
 */
const SOURCE = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");

describe("the invoice draft paints before the history", () => {
  it("ما بينزّلش تاريخ الشركة مع فتحة الشاشة (٢٠ ديسمبر ٢٠٢٦)", () => {
    // كان الـloader بيطلب قايمة الفواتير كلها (١٠٧٣٢) وقايمة السندات (٣٣٠٠) مع كل فتحة،
    // والشاشة بتقرا من الكاش بس أصلًا — ١٣٠٢ مللي لفتحة `/new-invoice` على جهاز مينا.
    // اللي بيهم الحارس: مفيش تنزيل للتاريخ في مسار الفتحة.
    expect(stripComments(SOURCE)).not.toContain("ensureQueryData(invoicesQuery())");
    expect(stripComments(SOURCE)).not.toContain("ensureQueryData(paymentsQuery())");
  });

  it("reads the history without suspending the screen on it", () => {
    // السطر اتغيّر مع إزالة الاشتراك في القايمة كلها (١١١e884): القراءة من الكاش مباشرة.
    expect(SOURCE).toContain("const invoices = qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? [];");
    expect(stripComments(SOURCE)).not.toContain("const invoices = useInvoicesWithPending();");
  });
});

describe("the draft opens without the lists the phone never downloaded", () => {
  it("treats every list the draft needs as best effort in the loader", () => {
    // Awaited, but never allowed to reject the loader: the route's error boundary would draw
    // «تعذر تحميل الصفحة» for a draft that only lacked one list.
    // عروض الأسعار اتشالت من الـloader كمان (بتتقرا لما الشاشة تحوّل عرض سعر).
    for (const q of ["promotionsQuery()", "settingsQuery()"]) {
      expect(SOURCE).toContain(`ensureQueryData(${q}).catch(`);
    }
    // The customer and supplier lists are not awaited at all: the name box is usable before they
    // land, so the loader only asks for them and moves on (Mena, 14 December 2026: the list must
    // not hold the invoice screen). A prefetch that is awaited here would be the same defect back.
    for (const q of ['partiesQuery("customers")', 'partiesQuery("suppliers")']) {
      expect(SOURCE).toContain(`void qc.prefetchQuery(${q})`);
    }
  });

  it("reads those lists without suspending the screen on them", () => {
    for (const q of [
      "promotionsQuery()",
      'partiesQuery("customers")',
      'partiesQuery("suppliers")',
      "settingsQuery()",
      "quotationsQuery()",
      "teamQuery()",
    ]) {
      expect(stripComments(SOURCE)).not.toContain(`useSuspenseQuery(${q})`);
    }
    // An empty list is the answer when the list is not on the phone: the draft still draws.
    // (٢٠ ديسمبر ٢٠٢٦: العروض بقت بتتقرا لما يبقى فيه بند — نفس القراءة غير المعلّقة، بس من
    // غير ما تتحمّل مع كل فتحة شاشة. الحارس اللي بيهمّه: مفيش `useSuspenseQuery` على أي قايمة.)
    expect(SOURCE).toContain("const { data: promos = [] } = useQuery({ ...promotionsQuery(), enabled: items.length > 0 });");
    // The two party lists carry what the queue still holds, so the picker has a customer made with
    // no connection. Still a plain read: the draft never waits on them.
    // Read with their state, not only their rows: the note under the name box has to know whether
    // the list was read before it says a customer is new. Still a plain read - the draft never
    // waits on them.
    expect(SOURCE).toContain('const customersQuery = useQuery(partiesQuery("customers"));');
    expect(SOURCE).toContain('const suppliersQuery = useQuery(partiesQuery("suppliers"));');
    expect(SOURCE).toContain("const serverCustomers = customersQuery.data ?? [];");
    expect(SOURCE).toContain("const serverSuppliers = suppliersQuery.data ?? [];");
    // عروض الأسعار بتتقرا لما الشاشة تحوّل عرض سعر بس (٢٠ ديسمبر ٢٠٢٦) — نفس القراءة غير المعلّقة.
    expect(SOURCE).toContain("const { data: quotations = [] } = useQuery({ ...quotationsQuery(), enabled: !!quote });");
    // Settings have no empty list to fall back to: a paper still needs a currency and a price mode.
    expect(SOURCE).toContain("const settings = storedSettings ?? EMPTY_SETTINGS;");
  });
});
