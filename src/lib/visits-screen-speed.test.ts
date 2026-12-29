import { describe, expect, it } from "vitest";
import { dayStart } from "./accounting";
import { normalizeArabicName } from "./arabic-name";
import { visitsScreenModel } from "./visits-screen";

/**
 * **شاشة الزيارات: نفس الأرقام، بحساب واحد** (٢٩ ديسمبر ٢٠٢٦).
 *
 * القياس على ١٠٬٠٠٠ زيارة و١٬٥٠٠ فاتورة و٢٠٥ عميل — نفس شكل بيانات مينا الحقيقية (١٠٬٨٣٢ فاتورة،
 * ٥٤٬٢٨٧ سطر). الشكل القديم (اللي كان جوّه الرسم) مكتوب هنا للقياس بس؛ المنتج بقى بينادي
 * `visitsScreenModel` وحده.
 */
type C = { id: string; name: string; phone?: string | null; active?: boolean | null };
type V = { id: string; customer_id: string | null; customer_name: string; visited_at: string };
type I = { invoice_type: string; party_id: string | null; created_at: string };

function data(nVisits: number, nInvoices: number, nCustomers: number) {
  const customers: C[] = Array.from({ length: nCustomers }, (_, i) => ({
    id: `c${i}`,
    name: `عميل ${i}`,
    phone: `0100${String(i).padStart(7, "0")}`,
    active: i % 20 !== 0,
  }));
  const visits: V[] = Array.from({ length: nVisits }, (_, i) => ({
    id: `v${i}`,
    customer_id: i % 17 === 0 ? null : `c${i % nCustomers}`,
    customer_name: `عميل ${i % nCustomers}`,
    visited_at: new Date(Date.UTC(2026, 11, 1 + (i % 28), 8 + (i % 12), i % 60)).toISOString(),
  }));
  const invoices: I[] = Array.from({ length: nInvoices }, (_, i) => ({
    invoice_type: i % 5 === 0 ? "return_sale" : i % 3 === 0 ? "credit_sale" : "cash_sale",
    party_id: i % 11 === 0 ? null : `c${(i * 7) % nCustomers}`,
    created_at: new Date(Date.UTC(2026, 11, 1 + (i % 28), 9 + (i % 10), i % 60)).toISOString(),
  }));
  return { customers, visits, invoices };
}

/** الشكل القديم بالحرف (كان جوّه `visits.tsx`). */
function oldModel(visits: V[], invoices: I[], customers: C[], win: { from: string; to: string } | null, search: string) {
  const inWindow = (iso: string) =>
    !win ||
    (new Date(iso).getTime() >= dayStart(win.from).getTime() &&
      new Date(iso).getTime() <= dayStart(win.to).getTime() + 86_400_000 - 1);
  const today = visits.filter((v) => inWindow(v.visited_at));
  const invoiceVisits = invoices.filter(
    (i) => (i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale") && i.party_id && inWindow(i.created_at),
  );
  const visitedIds = new Set([
    ...today.map((v) => v.customer_id).filter(Boolean),
    ...invoiceVisits.map((i) => i.party_id as string),
  ] as string[]);
  const lastVisitById = new Map<string, string>();
  const noteVisit = (id: string | null | undefined, when: string) => {
    if (!id) return;
    const cur = lastVisitById.get(id);
    if (!cur || when > cur) lastVisitById.set(id, when);
  };
  for (const v of today) noteVisit(v.customer_id, v.visited_at);
  for (const i of invoiceVisits) noteVisit(i.party_id, i.created_at);
  const s = search.trim().toLowerCase();
  const ns = normalizeArabicName(s);
  const matches = (name: string | null | undefined, phone?: string | null) =>
    !s || normalizeArabicName(`${name ?? ""} ${phone ?? ""}`).includes(ns);
  const activeCustomers = customers.filter((c) => c.active !== false);
  const remaining = activeCustomers.filter((c) => !visitedIds.has(c.id)).filter((c) => matches(c.name, c.phone));
  const done = activeCustomers
    .filter((c) => visitedIds.has(c.id))
    .filter((c) => matches(c.name, c.phone))
    .sort(
      (a, b) =>
        (lastVisitById.get(b.id) ?? "").localeCompare(lastVisitById.get(a.id) ?? "") ||
        a.name.localeCompare(b.name, "ar"),
    );
  const doneNames = new Set(done.map((c) => c.name));
  const orphanVisits = today
    .filter((v) => !v.customer_id || !customers.some((c) => c.id === v.customer_id))
    .filter((v) => !doneNames.has(v.customer_name))
    .filter((v) => matches(v.customer_name));
  const visitCountOf = (id: string) =>
    today.filter((v) => v.customer_id === id).length + invoiceVisits.filter((i) => i.party_id === id).length;
  // `whenText` بتنادي `visitCountOf` مرتين لكل سطر في قايمة «تمت زيارتهم».
  const counts = done.map((c) => [c.id, visitCountOf(c.id), visitCountOf(c.id)] as const);
  return {
    today: today.length,
    invoiceVisits: invoiceVisits.length,
    visitedIds: visitedIds.size,
    remaining: remaining.map((c) => c.id),
    done: done.map((c) => c.id),
    orphanVisits: orphanVisits.map((v) => v.id),
    visitedTotal: done.length + orphanVisits.length,
    lastVisitById: [...lastVisitById.entries()].sort(),
    counts,
  };
}

const win = { from: "2026-12-01", to: "2026-12-28" };

describe("visits screen model", () => {
  it("نفس الأرقام بالحرف زي الشكل القديم (مع بحث وبدون)", () => {
    const { customers, visits, invoices } = data(400, 120, 60);
    for (const search of ["", "عميل 3", "01000"]) {
      const a = oldModel(visits, invoices, customers, win, search);
      const m = visitsScreenModel({ visits, invoices, customers, win, search });
      expect({
        today: m.today.length,
        invoiceVisits: m.invoiceVisits.length,
        visitedIds: m.visitedIds.size,
        remaining: m.remaining.map((c) => c.id),
        done: m.done.map((c) => c.id),
        orphanVisits: m.orphanVisits.map((v) => v.id),
        visitedTotal: m.visitedTotal,
        lastVisitById: [...m.lastVisitById.entries()].sort(),
        counts: m.done.map((c) => [c.id, m.visitCountById.get(c.id) ?? 0, m.visitCountById.get(c.id) ?? 0] as const),
      }).toEqual(a);
    }
    // وبدون فترة خالص: كل حاجة.
    const m = visitsScreenModel({ visits, invoices, customers, win: null, search: "" });
    expect(m.today.length).toBe(visits.length);
  });

  it("أسرع من الشكل القديم على بيانات بحجم بيانات مينا", () => {
    const { customers, visits, invoices } = data(10000, 1500, 205);
    let t = Date.now();
    const a = oldModel(visits, invoices, customers, win, "");
    const oldMs = Date.now() - t;
    t = Date.now();
    const m = visitsScreenModel({ visits, invoices, customers, win, search: "" });
    const newMs = Date.now() - t;
    console.log(`visits model: old ${oldMs}ms → new ${newMs}ms`);
    expect(m.visitedTotal).toBe(a.visitedTotal);
    expect(m.remaining.length).toBe(a.remaining.length);
    expect(newMs).toBeLessThan(oldMs / 2);
  });
});
