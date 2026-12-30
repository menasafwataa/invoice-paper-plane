import { describe, expect, it } from "vitest";
import { localRestoreLine } from "./local-restore-line";
import type { LocalRestoreResult } from "./restore-local";

/**
 * **تلخيص الاسترجاع المحلي ما يطمّنش على غير حق** (٢٠ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بتطلع «البيانات رجعت على الموبايل» أخضر لما `complete` تبقى true، وتحتها في نفس
 * اللحظة بلوك أحمر «مش مطابق — دي الفروق». `complete` معناها الجداول موجودة في الملف، مش إن اللي
 * اتكتب هو اللي في الملف. التلخيص الأخضر لـ`verified` بس.
 */
const result = (over: Partial<LocalRestoreResult>): LocalRestoreResult => ({
  written: [],
  missing: [],
  absentFromFile: [],
  skipped: [],
  totalRows: 0,
  complete: true,
  fileNumbers: { rows: {}, money: {}, totalRows: 0 },
  deviceNumbers: { rows: {}, money: {}, totalRows: 0 },
  diffs: [],
  verified: true,
  notLanded: [],
  failed: [],
  cleaned: {},
  ...over,
});

describe("تلخيص الاسترجاع على الموبايل", () => {
  it("مطابق فعلًا ⇒ نجاح", () => {
    expect(localRestoreLine(result({}))).toBe("verified");
  });

  it("الملف ناقص جدول ⇒ «الملف مش شايل»، مش نجاح", () => {
    expect(localRestoreLine(result({ complete: false, missing: ["cheques"], verified: false }))).toBe("missing");
  });

  it("كامل بس الأرقام مختلفة ⇒ «مش مطابقة»، مش نجاح", () => {
    // الحالة اللي كانت بتطمن غلط: كل الجداول موجودة، والكتابة ما طابقتش الملف.
    expect(localRestoreLine(result({ complete: true, verified: false, diffs: ["invoices: 10 ≠ 8"] }))).toBe("differs");
  });
});
