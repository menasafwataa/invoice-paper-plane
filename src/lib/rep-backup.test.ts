import { describe, expect, it } from "vitest";
import { repBackupOf } from "./backup";

const ME = "u-rep";
const backup = {
  customers: [
    { id: "c1", name: "عميل بتاعي", created_by: ME },
    { id: "c2", name: "عميل حد تاني", created_by: "u-other" },
    { id: "c3", name: "عميل مش متعامل معاه" },
  ],
  suppliers: [{ id: "s1", name: "مورد الشركة" }],
  products: [{ id: "p1", name: "صنف", cost: 100 }],
  invoices: [
    { id: "i1", party_id: "c1", created_by: ME },
    { id: "i2", party_id: "c2", created_by: "u-other" },
  ],
  invoice_items: [
    { id: "it1", invoice_id: "i1" },
    { id: "it2", invoice_id: "i2" },
  ],
  payments: [
    { id: "pay1", party_id: "c1", created_by: ME },
    { id: "pay2", party_id: "c2", created_by: "u-other" },
  ],
  expenses: [{ id: "e1", created_by: ME }, { id: "e2", created_by: "u-other" }],
  cheques: [{ id: "ch1", created_by: ME }],
  _meta: { complete: true, missing: [] },
};

describe("نسخة المندوب", () => {
  const rep = repBackupOf(backup as unknown as Record<string, unknown>, ME);

  it("فواتيره وسنداته ومصروفاته وشيكاته بس", () => {
    expect((rep['invoices'] as Array<{ id: string }>).map((r) => r.id)).toEqual(["i1"]);
    expect((rep['payments'] as Array<{ id: string }>).map((r) => r.id)).toEqual(["pay1"]);
    expect((rep['expenses'] as Array<{ id: string }>).map((r) => r.id)).toEqual(["e1"]);
    expect((rep['cheques'] as Array<{ id: string }>).map((r) => r.id)).toEqual(["ch1"]);
  });

  it("بنود فواتيره بس", () => {
    expect((rep['invoice_items'] as Array<{ id: string }>).map((r) => r.id)).toEqual(["it1"]);
  });

  it("عملاؤه اللي تعامل معاهم بس — مش قايمة الشركة", () => {
    expect((rep['customers'] as Array<{ id: string }>).map((r) => r.id)).toEqual(["c1"]);
  });

  it("مفيش موردين ولا أصناف ولا تكاليف ولا أرصدة شركة", () => {
    expect(rep['suppliers']).toBeUndefined();
    expect(rep['products']).toBeUndefined();
    expect(rep['app_settings']).toBeUndefined();
  });

  it("الصفوف اللي مالهاش مالك بتتشال، والعدد بيظهر في الميتا (شفافية مش استثناء)", () => {
    const withOrphans = {
      invoices: [{ id: "i1", created_by: ME }, { id: "i9" }, { id: "i8", created_by: null }],
      _meta: {},
    };
    const scoped = repBackupOf(withOrphans as unknown as Record<string, unknown>, ME);
    expect((scoped["invoices"] as Array<{ id: string }>).map((r) => r.id)).toEqual(["i1"]);
    expect((scoped["_meta"] as { omitted_no_owner?: number }).omitted_no_owner).toBe(2);
  });

  it("بيقول في الميتا إنها نسخة مندوب — عشان ما تتقراش على إنها نسخة الشركة", () => {
    expect((rep['_meta'] as { scope?: string }).scope).toBe("rep");
    expect((rep['_meta'] as { rep?: string }).rep).toBe(ME);
  });
});
