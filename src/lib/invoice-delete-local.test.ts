import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **حذف فاتورة محفوظة على الجهاز** (٢٠ ديسمبر ٢٠٢٦، مينا: مرتجع شراء ١٠٧٦٥ — زرار «حذف» ظاهر ومش
 * بيعمل حاجة).
 *
 * في الشركة ذات المستخدم الواحد كل فاتورة اتعملت بعد التحول للمحلي بتفضل في الطابور بعلامة `local`،
 * فشرط `isLocal` كان بيفضل صح عليها للأبد: الزرار `disabled` عليها، وما كانش فيه أي مسار بيمسحها من
 * الجهاز. الحذف لازم يشتغل على كل فاتورة محفوظة؛ اللي يمنعه: إنها بتتحذف دلوقتي (busy).
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
const from = SRC.indexOf("const doDelete = async");
const end = SRC.indexOf("const deleteText", from);
const doDelete = SRC.slice(from, end > from ? end : SRC.length);

describe("حذف فاتورة على الجهاز", () => {
  it("زرار الحذف مش مقفول على الفاتورة المحلية", () => {
    expect(stripComments(SRC)).not.toContain("disabled={busy || isLocal}");
    expect(SRC).toContain('<Button variant="destructive" className="h-14 flex-col gap-1 text-xs" onClick={() => setConfirm(true)} disabled={busy}>');
  });

  it("الحذف بيمسحها من الطابور ومن الميرور ومن الكاش", () => {
    expect(doDelete).toContain("if (isLocal) {");
    const local = doDelete.slice(doDelete.indexOf("if (isLocal) {"));
    expect(local).toContain("discardPending(localInvoice.localId ?? invoice.id)");
    expect(local).toContain("forgetInvoice(qc, invoice.id)");
    expect(local).toContain("forgetInvoiceInMirror(deviceUid, invoice.id)");
    expect(local).toContain("refreshAfterInvoiceChange(qc)");
  });

  it("الفاتورة اللي عليها مرتجع ما زالت بتسأل وتوضح (مفيش منع)", () => {
    expect(doDelete).not.toContain("if (hasReturns) {");
    expect(SRC).toContain("هيتمسحوا معاها كمان");
  });
});
