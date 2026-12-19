import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { backupAccountId, isForeignBackup } from "./backup";

/**
 * **نسخة من حساب تاني مش «كانت موجودة عندك بالفعل»** (١٩ ديسمبر ٢٠٢٦).
 *
 * `id`s الصفوف عالمية على القاعدة. حساب جديد استرجع نسخة من حسابه القديم: الصفوف لسه موجودة في
 * الحساب القديم، فالحساب الجديد «اتخطى» كل حاجة، `total: 0`، والشاشة قالت «اتخطى ٤ سجل كان موجود
 * عندك بالفعل» — والحساب فاضي. والكود كان بيرجع بدري على `alreadyThere` **قبل** الترقيم، فمسار
 * إعادة إنشاء المعرّفات ما كانش بيوصل له أصلًا.
 *
 * الحارس: الملف بيقول هو طالع من أنهي حساب، والملف الغريب بيتخطى الاختصار ده.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/lib/backup.ts"), "utf8");

describe("نسخة حساب تاني", () => {
  it("الملف بيحمل معرّف الحساب اللي طلّعه", () => {
    expect(SRC).toContain("account_id: await currentAccountId()");
    expect(SRC).toContain("export function backupAccountId");
  });

  it("بيتعرف على الغريب، والملف القديم (بدون معرّف) مش غريب", () => {
    expect(isForeignBackup("a", "b")).toBe(true);
    expect(isForeignBackup("a", "a")).toBe(false);
    expect(isForeignBackup(null, "a")).toBe(false);
    expect(isForeignBackup("a", null)).toBe(false);
  });

  it("بيقرا المعرّف من _meta", () => {
    expect(backupAccountId({ _meta: { account_id: " u-1 " } })).toBe("u-1");
    expect(backupAccountId({ _meta: {} })).toBeNull();
    expect(backupAccountId({})).toBeNull();
  });

  it("الملف الغريب ما بياخدش اختصار «موجود بالفعل»", () => {
    expect(SRC).toContain("if (first.result.alreadyThere && !foreign) return withAlreadyThere(first.result);");
  });

  it("ولو ما اترجعش، الرسالة تقول «حساب تاني» مش «مفيش حاجة اتكتبت»", () => {
    expect(SRC).toContain('throw new Error(foreign ? "foreign backup restored nothing"');
    expect(SRC).toContain("النسخة دي لحساب تاني");
  });
});
