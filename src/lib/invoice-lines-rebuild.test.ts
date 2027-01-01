import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { editSaveGate, paidAmountOnSave, rebuildLinesSummary, rebuildStockEffect } from "./invoice-edit-save";

/**
 * **فاتورة محفوظة من غير بنود** (٢٨ ديسمبر ٧٠٧٢، البوابة: ٨٣١ فاتورة في ملف مينا زي L-CR-66729).
 * الحفظ عليها كان مقفول للأبد، فمفيش طريقة يصلّحها من البرنامج.
 *
 * القاعدة اللي التست بيحرسها: القفل بيفتح **بس** بتأكيد صريح من المستخدم بعد ما يشوف الأرقام، ومفيش
 * رقم على الفاتورة بيتغيّر قبل كده، والمخزون ما بيتحركش مرتين لو الحركة مسجّلة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("قفل الحفظ على فاتورة بلا بنود", () => {
  const base = { editRequested: true, loaded: true, missingParty: false, missingItems: true };

  it("من غير تأكيد: مقفول، والسبب «items»", () => {
    expect(editSaveGate(base)).toEqual({ blocked: true, why: "items" });
  });

  it("بتأكيد المستخدم: بيفتح", () => {
    expect(editSaveGate({ ...base, linesRebuilt: true })).toEqual({ blocked: false, why: null });
  });

  it("التأكيد ما بيفتحش قفل العميل ولا التحميل", () => {
    expect(editSaveGate({ ...base, missingParty: true, linesRebuilt: true }).why).toBe("party");
    expect(editSaveGate({ ...base, loaded: false, linesRebuilt: true }).why).toBe("loading");
  });

  it("فاتورة مش ناقصة ما بتتأثرش بالعلم", () => {
    expect(editSaveGate({ editRequested: false, loaded: false, missingParty: false, missingItems: false, linesRebuilt: true })).toEqual({ blocked: false, why: null });
  });
});

describe("أرقام شاشة إعادة الإدخال", () => {
  it("الإجمالي الحالي والمدفوع والمقترح والفرق والباقي", () => {
    const s = rebuildLinesSummary({ currentTotal: 1015, currentPaid: 400, proposedTotal: 1200 });
    expect(s).toEqual({ currentTotal: 1015, currentPaid: 400, proposedTotal: 1200, difference: 185, remaining: 800 });
  });

  it("بتقرّب لخانتين ومش بتعدّل الأرقام الداخلة", () => {
    const s = rebuildLinesSummary({ currentTotal: 100.005, currentPaid: 0.004, proposedTotal: 100.004 });
    expect(s.currentTotal).toBe(100.01);
    expect(s.currentPaid).toBe(0);
    expect(s.proposedTotal).toBe(100);
    expect(s.difference).toBe(-0.01);
  });
});

describe("المخزون عند إعادة الإدخال: ما بيتحركش", () => {
  it("حركة مسجّلة قبل كده ⇒ ما يتحركش", () => {
    expect(rebuildStockEffect({ stockApplied: true, units: 12 })).toEqual({ movesStock: false, units: 12, why: "applied-before" });
  });

  it("مفيش حركة مسجّلة ⇒ برضه ما يتحركش، لأن العلامة مش بتفرّق المستورد من المصنوع", () => {
    // كل الـ٣٧٥ فاتورة عندها stock_applied: false (accounting.ts:1408-1420)، فمفيش علامة مؤكدة.
    expect(rebuildStockEffect({ stockApplied: false, units: 12 })).toEqual({ movesStock: false, units: 12, why: "not-certain" });
  });

  it("مفيش كميات ⇒ مفيش حركة", () => {
    expect(rebuildStockEffect({ stockApplied: false, units: 0 })).toEqual({ movesStock: false, units: 0, why: "no-units" });
  });
});

describe("المدفوع المحفوظ ما يتغيّرش في إعادة الإدخال", () => {
  const editing = { paid_amount: 6887, invoice_type: "credit_sale" };

  it("من غير تجميد: النقدي المدفوعة بالكامل بتتحرك مع الإجمالي (السلوك القديم زي ما هو)", () => {
    const paid = paidAmountOnSave({
      isReturn: false,
      editing: { paid_amount: 50, invoice_type: "cash_sale" },
      paidNow: 50,
      kind: "cash",
      total: 70,
      editingTotal: 50,
    });
    expect(paid).toBe(70);
  });

  it("بالتجميد: المدفوع المحفوظ بيفضل زي ما هو مهما كان الإجمالي الجديد", () => {
    const paid = paidAmountOnSave({
      isReturn: false,
      editing,
      paidNow: 0,
      kind: "credit",
      total: 480,
      editingTotal: 6887,
      freezePaid: true,
    });
    expect(paid).toBe(6887);
  });

  it("لو المستخدم كتب المدفوع بإيده، كتابته بتكسب حتى مع التجميد", () => {
    const paid = paidAmountOnSave({
      isReturn: false,
      editing,
      paidNow: 0,
      kind: "credit",
      total: 480,
      editingTotal: 6887,
      freezePaid: true,
      editedPaid: 300,
    });
    expect(paid).toBe(300);
  });
});

describe("الشاشة بتحترم القاعدة دي", () => {
  it("الحفظ مفتوح بس بعد تأكيد ووجود بنود", () => {
    expect(SRC).toContain("const linesRebuilt = linesUnknown && rebuildConfirmed && items.length > 0;");
    expect(SRC).toContain("linesRebuilt,");
  });

  it("التأكيد بيحصل بزرار صريح بعد عرض الأرقام", () => {
    expect(SRC).toContain('t("أدخل بنود الفاتورة دي")');
    expect(SRC).toContain('t("الإجمالي الحالي:")');
    expect(SRC).toContain('t("المدفوع الحالي:")');
    expect(SRC).toContain('t("الإجمالي من بنودك:")');
    expect(SRC).toContain("setRebuildConfirmed(true)");
  });

  it("المخزون ما بيتحركش من إعادة الإدخال", () => {
    expect(SRC).toContain("if (linesRebuilt && !rebuildStock.movesStock) {");
    expect(SRC).toContain('t("المخزون مش هيتحرك من التعديل ده — أرقام المخزون زي ما هي.")');
  });

  it("المدفوع بيتجمّد من زرار التأكيد بس، وقبل تعريف أي حالة شاشة", () => {
    expect(SRC).toContain("freezePaid: rebuildFreeze()");
    expect(SRC.indexOf("const rebuildFrozen = useRef(false);")).toBeLessThan(SRC.indexOf("const computePaid = () =>"));
    expect(SRC).toContain("rebuildFrozen.current = true;");
  });
});

/**
 * **التجميد ما بيتسربش لفاتورة تانية** (٢٨ ديسمبر ٢٠٢٦، مراجع الفلوس): الشاشة ما بتتبنيش من جديد لما
 * تتغيّر الفاتورة (`key={id ?? order ?? "new"}` و`id = copy ?? return_of` من غير `edit`)، فـ`ref` بيتحط
 * `true` عند التأكيد وما بيرجعش لوحده. لو ساب، فاتورة نقدي عادية كانت تتحفظ بمدفوع قديم.
 */
describe("تجميد المدفوع ما بيتسربش", () => {
  it("التجميد فعّال بس في تعديل فاتورة بلا بنود", () => {
    expect(SRC).toContain("rebuildFrozen.current && !!edit && (editing?.invoice_items?.length ?? 0) === 0");
  });

  it("مسار الحفظ بيستخدم نفس الشرط، مش الـref لوحده", () => {
    // ٢٩ ديسمبر ٢٠٢٦: النقدي مدفوع بالكامل دايمًا، والتجميد ما بيلمسش المدفوع.
    expect(SRC).toContain('finalType === "cash_sale"');
    expect(SRC).toContain("round2(Math.max(round2(total), round2(Number(editing?.paid_amount) || 0)))");
    expect(SRC).not.toContain("!rebuildFrozen.current ? round2(total)");
  });

  it("تغيير الفاتورة بيصفّر التجميد والتأكيد", () => {
    const at = SRC.indexOf("const [rebuildAsk, setRebuildAsk] = useState(false);");
    const after = SRC.slice(at, at + 400);
    expect(after).toContain("rebuildFrozen.current = false;");
    expect(after).toContain("setRebuildConfirmed(false);");
    expect(after).toContain("}, [edit]);");
  });
});
