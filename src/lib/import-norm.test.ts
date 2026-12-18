import { describe, expect, it } from "vitest";
import { importNorm, importPhoneKey } from "./import-norm";

/**
 * التطبيع لازم يطابق `import_norm` في القاعدة بالحرف، وإلا المعاينة والقاعدة بيتفقوش على
 * «جديد» و«تحديث» — وده اللي ضيّع ٩٠٠٠ جنيه من الأرصدة (مراجعة ٤/١٠٠).
 */
describe("importNorm", () => {
  it("turns ة into ه and ى into ي, like the database", () => {
    expect(importNorm("شركة الفتح")).toBe(importNorm("شركه الفتح"));
    expect(importNorm("مصطفى")).toBe(importNorm("مصطفي"));
  });

  it("folds the alef forms", () => {
    expect(importNorm("أحمد")).toBe(importNorm("احمد"));
    expect(importNorm("إبراهيم")).toBe(importNorm("ابراهيم"));
    expect(importNorm("آمنة")).toBe(importNorm("امنه"));
  });

  it("collapses whitespace and trims, in that order", () => {
    expect(importNorm("  محمد   أحمد  ")).toBe("محمد احمد");
  });

  it("keeps the alef maqsura away from the alef: ى is ي not ا", () => {
    // matchKey القديمة كانت بتحوّل ى لـا، فـ«مصطفى» ما كانتش تطابق «مصطفي».
    expect(importNorm("مصطفى")).not.toBe(importNorm("مصطفا"));
  });
});

describe("importPhoneKey", () => {
  it("matches the same number written three ways", () => {
    expect(importPhoneKey("01012345678")).toBe("012345678");
    expect(importPhoneKey("+201012345678")).toBe(importPhoneKey("01012345678"));
    expect(importPhoneKey("1012345678")).toBe(importPhoneKey("01012345678"));
  });

  it("returns null for something that is not a phone", () => {
    expect(importPhoneKey("123")).toBeNull();
    expect(importPhoneKey("")).toBeNull();
  });
});
