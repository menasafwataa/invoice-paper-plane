import { describe, expect, it } from "vitest";
import { saveErrorKind, saveErrorMessage } from "./save-errors";

describe("server refusals in the user's words", () => {
  it("names the cause instead of one blanket message", () => {
    expect(saveErrorKind("23502")).toBe("missingValue");
    expect(saveErrorMessage("missingValue")).toMatch(/ناقصه قيمة مطلوبة/);
    expect(saveErrorMessage(saveErrorKind("42501"))).toMatch(/مش مسموح/);
    // **مفيش SQL ولا أسماء جداول في وش صاحب المحل** (٢٣ ديسمبر ٢٠٢٦): جملة واحدة يروح بيها للدعم.
    expect(saveErrorMessage(saveErrorKind("42P01"))).toMatch(/كلّم الدعم/);
    expect(saveErrorMessage(saveErrorKind("PGRST205"))).toMatch(/كلّم الدعم/);
    expect(saveErrorMessage(saveErrorKind("PGRST202"))).toMatch(/كلّم الدعم/);
    expect(saveErrorMessage(saveErrorKind("42P01"))).not.toMatch(/SQL/);
    expect(saveErrorMessage(saveErrorKind("23503"))).toMatch(/مربوط بحاجة/);
  });

  it("keeps a duplicate a duplicate", () => {
    expect(saveErrorKind("23505")).toBe("duplicate");
  });

  it("says nothing technical for a code nobody has met yet", () => {
    expect(saveErrorKind("XX000")).toBe("unknown");
    // الكود الخام بقى في الكونسول: «تعذر الحفظ (XX000)» في الشاشة اسم تقني مش سبب.
    expect(saveErrorMessage("unknown", "XX000")).toBe("تعذر الحفظ — جرّب تاني، ولو اتكررت كلّم الدعم");
    // A P0001 from our own function: the server's sentence is the only thing that names the cause.
    expect(saveErrorMessage("unknown", "P0001", "رقم الفاتورة مش في النطاق المحجوز")).toBe(
      "تعذر الحفظ: رقم الفاتورة مش في النطاق المحجوز",
    );
    expect(saveErrorMessage("unknown", null)).toBe("تعذر الحفظ — جرّب تاني، ولو اتكررت كلّم الدعم");
  });
});

describe("a database behind the app", () => {
  it("names the missing column instead of a bare refusal", () => {
    expect(saveErrorKind("PGRST204")).toBe("missingColumn");
    expect(saveErrorMessage("missingColumn", "PGRST204")).toContain("مش جاهز");
  });
});
