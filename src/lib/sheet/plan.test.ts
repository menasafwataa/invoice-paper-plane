import { describe, expect, it } from "vitest";
import { buildSheetPlan, phoneKey, rowsToWrite, type ExistingRow } from "./plan";
import type { SheetRow } from "./table";

const rows = (data: string[][]): SheetRow[] =>
  data.map((cells, i) => ({ rowNumber: i + 2, cells }));

const customer = (over: Partial<ExistingRow> & { name: string }): ExistingRow => ({ id: over.name, ...over });

const base = {
  headers: ["الاسم", "الموبايل", "الرصيد"],
  mapping: ["name", "phone", "opening_balance"] as Array<string | null>,
  categories: [] as Array<{ id: string; name: string }>,
  isAdmin: true,
};

describe("خطة الاستيراد", () => {
  it("بتحسب مفتاح الموبايل بآخر ٩ أرقام", () => {
    expect(phoneKey("+20 101 234 5678")).toBe(phoneKey("01012345678"));
    expect(phoneKey("0101-234-5678")).toBe("012345678");
    expect(phoneKey("123")).toBeNull();
  });

  it("صف جديد، وصف موجود بالموبايل بصيغة تانية = تحديث، وصف بنفس البيانات = متخطى", () => {
    const plan = buildSheetPlan({
      ...base,
      kind: "customers",
      rows: rows([
        ["أحمد علي", "+201012345678", "100"],
        ["عميل جديد", "01099999999", ""],
        ["أحمد علي", "01012345678", "100"],
      ]),
      existing: [customer({ name: "احمد علي", phone: "01012345678", opening_balance: 100 })],
    });
    expect(plan.rows[0]?.action).toBe("skip");
    expect(plan.rows[0]?.reason).toMatch(/نفس البيانات/);
    expect(plan.rows[1]?.action).toBe("create");
    expect(plan.rows[2]?.action).toBe("skip");
    expect(plan.stats).toMatchObject({ create: 1, update: 0, skip: 2, error: 0 });
  });

  it("بتقول الحقول اللي هتتغير في الصف الموجود", () => {
    const plan = buildSheetPlan({
      ...base,
      kind: "customers",
      rows: rows([["أحمد علي", "01012345678", "250"]]),
      existing: [customer({ name: "أحمد علي", phone: "01012345678", opening_balance: 100 })],
    });
    expect(plan.rows[0]?.action).toBe("update");
    expect(plan.rows[0]?.changes).toEqual(["الرصيد الافتتاحي"]);
  });

  it("المندوب: الرصيد الافتتاحي بيتشال وبيتعلم", () => {
    const plan = buildSheetPlan({
      ...base,
      kind: "customers",
      isAdmin: false,
      rows: rows([["أحمد", "01012345678", "500"]]),
      existing: [],
    });
    expect(plan.rows[0]?.action).toBe("create");
    expect((plan.rows[0]?.values as { opening_balance?: number }).opening_balance).toBeUndefined();
    expect(plan.warnings[0]).toMatch(/الرصيد الافتتاحي وحد الائتمان/);
  });

  it("الأصناف بتتطابق بالاسم الأول وبعدها بالكود", () => {
    const plan = buildSheetPlan({
      kind: "products",
      headers: ["الصنف", "الكود", "سعر البيع"],
      mapping: ["name", "code", "sale_price"],
      rows: rows([
        ["سكر كيلو", "SKU-1", "30"],
        ["شاي", "SKU-2", "50"],
      ]),
      existing: [
        { id: "p1", name: "سكر كيلو", code: "SKU-1", sale_price: 25 },
        { id: "p2", name: "شاي بالقرنفل", code: "SKU-2", sale_price: 50 },
      ],
      isAdmin: true,
    });
    expect(plan.rows[0]?.action).toBe("update");
    expect(plan.rows[0]?.changes).toEqual(["سعر البيع"]);
    // الاسم مختلف، فالتطابق بالكود: الاسم هيتغير كمان
    expect(plan.rows[1]?.action).toBe("update");
    expect(plan.rows[1]?.changes).toEqual(["اسم الصنف"]);
  });

  it("صفوف الإجمالي والصفوف المكررة في الملف بتتخطى بسببها", () => {
    const plan = buildSheetPlan({
      ...base,
      kind: "customers",
      rows: rows([
        ["أحمد", "01012345678", ""],
        ["أحمد", "01012345678", ""],
        ["الإجمالي", "", "100"],
      ]),
      existing: [],
    });
    expect(plan.rows[0]?.action).toBe("create");
    expect(plan.rows[1]?.reason).toMatch(/مكرر مع صف 2/);
    expect(plan.rows[2]?.reason).toMatch(/إجمالي/);
    expect(plan.stats.create).toBe(1);
  });

  it("رقم مش رقم: الصف بيترفض برقمه والملف كله بيقف", () => {
    const plan = buildSheetPlan({
      ...base,
      kind: "customers",
      rows: rows([
        ["سليم", "01012345678", ""],
        ["غلط", "01099999999", "مش رقم"],
      ]),
      existing: [],
    });
    expect(plan.rows[1]?.action).toBe("error");
    expect(plan.problems.join(" ")).toMatch(/صف 3/);
    expect(plan.problems.join(" ")).toMatch(/مش رقم/);
    expect(rowsToWrite(plan)).toHaveLength(1);
  });

  it("من غير عمود اسم: مفيش استيراد", () => {
    const plan = buildSheetPlan({
      ...base,
      kind: "customers",
      mapping: [null, "phone", null],
      rows: rows([["أحمد", "01012345678", ""]]),
      existing: [],
    });
    expect(plan.problems.join(" ")).toMatch(/عمود الاسم/);
  });

  it("القسم بيتقارن بالاسم مش بالمعرّف", () => {
    const plan = buildSheetPlan({
      kind: "products",
      headers: ["الصنف", "القسم"],
      mapping: ["name", "category"],
      rows: rows([["سكر", "بقالة"]]),
      existing: [{ id: "p1", name: "سكر", category_id: "c1" }],
      categories: [{ id: "c1", name: "بقالة" }],
      isAdmin: true,
    });
    expect(plan.rows[0]?.action).toBe("skip");
  });

  it("الأرقام بالعربي والفواصل بتتقري صح", () => {
    const plan = buildSheetPlan({
      kind: "products",
      headers: ["الصنف", "الكمية", "سعر البيع"],
      mapping: ["name", "qty", "sale_price"],
      rows: rows([["سكر", "١٬٢٥٠", "25,5"]]),
      existing: [],
      isAdmin: true,
    });
    const values = plan.rows[0]?.values as { qty?: number; sale_price?: number };
    expect(values.qty).toBe(1250);
    expect(values.sale_price).toBe(25.5);
  });
});
