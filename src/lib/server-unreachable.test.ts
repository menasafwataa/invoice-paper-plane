// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { invoiceSendProblem, isNetworkFailure, shownSendProblem, SERVER_UNREACHABLE_NOTE } from "./offline-errors";

/**
 * **حارس: السيرفر الواقع مش «رفض»** (٢٣ ديسمبر ٢٠٢٦، مينا شافها بعينه على كروت الفواتير).
 *
 * السيرفر بيرد 530 والجسم «error code: 1016» (Cloudflare مش لاقي الأصل). الرسالة دي مفيهاش أي كلمة
 * من كلمات الانقطاع، ومفيش كود PostgREST، فـ`isNetworkFailure` كانت بترجّع false ⇒ المستند كان
 * بيتعلّم «فشل الإرسال — محتاجة تدخلك»، والمحاولات بتزيد لحد `stuck`، والسبب عطل سيرفر مش غلطة
 * حد. القاعدة: «السيرفر مش موجود» = انقطاع، مش رفض، وما يزوّدش محاولات.
 */
describe("السيرفر الواقع بيتقري انقطاع", () => {
  it("«error code: 1016» انقطاع", () => {
    expect(isNetworkFailure({ message: "error code: 1016" })).toBe(true);
  });

  it("530 من غير كلام مفهوم انقطاع", () => {
    expect(isNetworkFailure({ status: 530, message: "error" })).toBe(true);
  });

  it("upstream_unreachable انقطاع", () => {
    expect(isNetworkFailure({ message: "upstream_unreachable" })).toBe(true);
  });

  it("رفض حقيقي بيفضل رفض", () => {
    expect(isNetworkFailure({ code: "42501", message: "permission denied for table invoices" })).toBe(false);
  });

  it("الشاشة بتقول السيرفر مش متاح، مش «فشل الإرسال»", () => {
    expect(invoiceSendProblem("error code: 1016")).toBe(SERVER_UNREACHABLE_NOTE);
    expect(shownSendProblem("error code: 1016")).toBe(SERVER_UNREACHABLE_NOTE);
  });
});
