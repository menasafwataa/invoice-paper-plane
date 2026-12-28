import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الفرع اللي الحركة بتتسجل عليه** (٢٨ ديسمبر ٢٠٢٦): مينا شاف فواتير وسندات اتسجلت بلا فرع،
 * فاختفت من التقارير والمخزون. السبب إن الفرع كان بيتقرا من نطاق الجلسة لوحده، وده بيرجع `null`
 * على جهاز ضاع نطاقه. الاختبارات دي بتثبت الترتيب: النشط، وبعده نسخة الفروع، وبعده الطابور —
 * وإن مفيش دليل يعني `null` مش تخمين.
 */
const state = vi.hoisted(() => ({
  active: null as string | null,
  branches: [] as Array<{ id: string; name: string; is_default?: boolean }>,
}));

vi.mock("./scope", async () => {
  const actual = await vi.importActual<typeof import("./scope")>("./scope");
  return {
    ...actual,
    activeBranchId: () => state.active,
    activeCompanyId: () => "c1",
    knownBranches: () => state.branches,
  };
});

import { lastBranchIn, resolveBranchId } from "./branch-stamp";
import { enqueueInvoice, readQueue } from "./offline-queue";
import type { NewInvoice } from "./data";
import type { InvoiceItem } from "./types";

const U = "u-branch-stamp";

const invoice = (total: number): NewInvoice =>
  ({
    invoice_type: "cash_sale",
    party_id: null,
    party_name: "x",
    subtotal: total,
    discount: 0,
    total,
    paid_amount: total,
    notes: null,
  }) as NewInvoice;

const items: InvoiceItem[] = [{ product_id: "p1", qty: 1, price: 10, total: 10 } as InvoiceItem];

beforeEach(() => {
  localStorage.clear();
  state.active = null;
  state.branches = [];
});

describe("resolveBranchId: كل درجة بتقرا دليل من الجهاز", () => {
  it("الفرع النشط بيكسب على أي حاجة تانية", () => {
    expect(resolveBranchId([{ branchId: "B" }], "A")).toBe("A");
  });

  it("لو النشط ضاع، أول فرع معروف على الجهاز للشركة", () => {
    state.branches = [
      { id: "B", name: "مدينة نصر" },
      { id: "A", name: "المعادي", is_default: true },
    ];
    expect(resolveBranchId([], null)).toBe("A");
  });

  it("ولو مفيش نسخة فروع، آخر فرع مكتوب على مستند في الطابور", () => {
    expect(resolveBranchId([{ branchId: "C" }, {}, { branchId: "D" }], null)).toBe("D");
  });

  it("مفيش أي دليل ⇒ null، مش تخمين", () => {
    expect(resolveBranchId([], null)).toBeNull();
    expect(resolveBranchId([{}], null)).toBeNull();
    expect(lastBranchIn(null)).toBeNull();
  });
});

describe("صف الفاتورة في الطابور", () => {
  it("بياخد الفرع من نسخة الفروع لما الفرع النشط مجهول — مش null", () => {
    state.branches = [{ id: "B", name: "مدينة نصر", is_default: true }];
    const saved = enqueueInvoice(U, invoice(10), items);
    expect(saved.stored).toBe(true);
    expect(readQueue(U)[0]?.branchId).toBe("B");
  });

  it("ولو مفيش نسخة فروع، بياخد فرع آخر صف في نفس الطابور", () => {
    state.branches = [{ id: "D", name: "فرع د", is_default: true }];
    enqueueInvoice(U, invoice(10), items);
    expect(readQueue(U)[0]?.branchId).toBe("D");
    // الجهاز فقد نسخته من الفروع بعد كده: الصف الجديد بيكمّل على اللي قبله.
    state.branches = [];
    // الإجمالي لازم يساوي مجموع البنود (`assertInvoiceHasItems`)، والقيمة مش موضوع التست.
    enqueueInvoice(U, invoice(10), items);
    const rows = readQueue(U);
    expect(rows).toHaveLength(2);
    expect(rows[1]?.branchId).toBe("D");
  });
});
