import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const BACKUP = readFileSync(resolve(process.cwd(), "src/lib/backup.ts"), "utf8");
const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/backup.tsx"), "utf8");
const start = BACKUP.indexOf("async function restoreOnce");
const once = BACKUP.slice(start, BACKUP.indexOf("restoreSteps(prepared)", start) + 40);

/**
 * الفحص ما اتنفذش ⇒ الاسترجاع يقف.
 *
 * `dropAlreadyThere` بترجّع `null` لما قراءة السندات اللي على الحساب تفشل. قبل كده كان معناه
 * «كمّل بالملف كامل» — يعني سندات مكررة من غير ما حد يقول. دلوقتي: وقوف + قرار صريح من المستخدم.
 */
describe("الاسترجاع لما فحص السندات يفشل", () => {
  it("null = وقف، إلا لو المستخدم طلب يكمّل بنفسه", () => {
    expect(BACKUP).toContain("export class VoucherCheckUnavailableError extends Error");
    expect(once).toContain("if (!already && !opts.proceedWithoutVoucherCheck) throw new VoucherCheckUnavailableError();");
    // الفحص قبل أي كتابة
    expect(once.indexOf("VoucherCheckUnavailableError()")).toBeLessThan(once.indexOf("restoreSteps(prepared)"));
  });

  it("القرار الصريح بيتنقل للنداء الداخلي كمان", () => {
    expect(BACKUP).toContain("const first = await restoreOnce(file, onProgress, opts);");
    expect(BACKUP).toContain("const second = await restoreOnce(fresh.data, onProgress, opts);");
    expect(BACKUP).toContain("opts: { proceedWithoutVoucherCheck?: boolean } = {},");
  });

  it("الشاشة بتقوله السبب وب تسيبه يكملش بالافتراضي", () => {
    expect(SCREEN).toContain("if (e instanceof VoucherCheckUnavailableError) {");
    expect(SCREEN).toContain("setAskNoCheck(parsed);");
    expect(SCREEN).toContain("كمّل على مسؤوليتي");
    expect(SCREEN).toContain("proceedWithoutVoucherCheck: true");
  });
});
