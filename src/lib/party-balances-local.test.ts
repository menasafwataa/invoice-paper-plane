import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **«الرصيد غير متاح» على كل صف في الوضع المحلي** (٢٧ ديسمبر ٢٠٢٦، مينا).
 *
 * `balancesMissing` كان بيقرا علامات التنزيل من السيرفر (`useNotLoaded`)، والعلامات دي بتتنضّف بس من
 * مسارات التنزيل — ومفيش تنزيل في الوضع المحلي. فالعلم يفضل مرفوع، والرصيد يطلع «غير متاح» وهو
 * محسوب من مستندات الجهاز.
 */
const src = () => stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8"));

describe("أرصدة الأطراف في الوضع المحلي", () => {
  it("علامة السيرفر ما بتحبسش الأرصدة في الوضع المحلي", () => {
    const body = src();
    expect(body).toContain("const balancesMissing = !isLocalOnly() && (invoicesNotLoaded || paymentsNotLoaded || kindNotLoaded);");
  });

  it("الرصيد بيتحسب من مستندات الجهاز أولًا", () => {
    expect(src()).toContain("usePartyBalanceMapDeviceFirst({ deviceOnly: true })");
  });

  it("كل النداءات بره الشرط — مفيش خطّافات مشروطة", () => {
    const body = src();
    const at = body.indexOf("const invoicesNotLoaded");
    expect(at).toBeGreaterThan(0);
    expect(body.slice(at, at + 400)).not.toContain("balancesMissing ? useNotLoaded");
  });
});
