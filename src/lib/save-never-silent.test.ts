import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **`save` ما ترجعش من غير رسالة** (١٩ ديسمبر ٢٠٢٦).
 *
 * عرض السعر كان بيقف على حوار «الكمية أكبر من المتوفر»، ولما الحوار يتقفل `save` بترجع **من غير أي
 * رسالة**: الصفحة تفضل مكانها، مفيش توست، ومفيش مستند على السيرفر ولا على الجهاز. المستخدم بيفتكر
 * إنه حفظ — ده فقد شغل بثقة زائفة.
 *
 * القاعدة: كل `askConfirm` في `save` اللي بيتقفل بيرجع **بتوست يقول السبب**.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

function saveBody(): string {
  /**
   * ٣١ ديسمبر ٢٠٢٦: حوارات التأكيد بقت جوه `saveInner` (مسجّل الحفظ نفسه)، و`const save = () => {`
   * اللي بعدها مجرد غلاف بيحرس الدخول. الحارس على المسار اللي بيسأل ويرجع، مش على الغلاف.
   */
  const start = SRC.indexOf("  const saveInner = async () => {");
  expect(start).toBeGreaterThan(0);
  const end = SRC.indexOf("  const save = () => {", start);
  return SRC.slice(start, end > start ? end : start + 14000);
}

describe("حفظ الفاتورة/العرض", () => {
  it("كل حوار تأكيد في save بيقفله توست قبل الرجوع", () => {
    const body = saveBody();
    const sites = [...body.matchAll(/askConfirm\(/g)].map((m) => m.index ?? -1).filter((i) => i >= 0);
    expect(sites.length).toBeGreaterThanOrEqual(4);
    for (const at of sites) {
      // نافذة كافية للحوار + اللي بعده
      const window = body.slice(at, at + 900);
      const ret = window.indexOf("return;");
      expect(ret, `askConfirm في موضع ${at} مش بيرجع`).toBeGreaterThan(0);
      expect(window.slice(0, ret), `askConfirm في موضع ${at} بيرجع من غير توست`).toContain("toast.");
    }
  });
});
