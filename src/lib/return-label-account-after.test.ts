import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **المرتجع إشعار دائن، مش فاتورة عليها باقي** (٣٠ ديسمبر ٢٠٢٦، عيب ٢٨): سطر الرقم كان عنوانه
 * «الباقي من الفاتورة:» على المرتجع كمان، ورقم موجب تحت العنوان ده بيتقري «العميل عليه فلوس».
 * العنوان بقى «رصيد الحساب بعد المرتجع:» على المرتجع بس؛ الرقم والاتجاه والورق زي ما هما.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

describe("عنوان سطر الرصيد على المرتجع", () => {
  it("المرتجع بيقول «رصيد الحساب بعد المرتجع»، والفاتورة بتفضل «الباقي من الفاتورة»", () => {
    expect(SRC).toContain('isReturnDoc ? t("رصيد الحساب بعد المرتجع:") : t("الباقي من الفاتورة:")');
  });

  it("الرقم نفسه ما اتغيّرش: نفس المتغيّر ونفس اتجاه اللون", () => {
    const at = SRC.indexOf('t("رصيد الحساب بعد المرتجع:")');
    expect(at).toBeGreaterThan(0);
    const line = SRC.slice(at, SRC.indexOf("\n", at));
    expect(line).toContain("remainingForBlock");
    expect(line).toContain('remainingForBlock > 0 ? "text-destructive-deep" : ""');
  });
});
