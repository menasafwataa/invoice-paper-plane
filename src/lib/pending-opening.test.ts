import { beforeEach, describe, expect, it } from "vitest";
import { readPendingOpenings, rememberPendingOpening, settlePendingOpenings } from "./pending-opening";

/**
 * القيمة المعلّقة تفضل معروضة بعد ما الطابور يفضى، لحد ما الصف يتحدّث من السيرفر (٢٠ ديسمبر ٢٠٢٦).
 *
 * من غيرها: المستخدم كتب ١٠٠، الرقم بقى ٣٠٠ لحظة، وبعد ما الدورة شالت السطر من الطابور رجع ٢٠٠ —
 * شاشة بتتراجع قدامه.
 */
describe("الرصيد الافتتاحي المعلّق", () => {
  beforeEach(() => localStorage.clear());

  it("القيمة اللي كتبها المستخدم بتتحفظ وتُقرأ", () => {
    rememberPendingOpening("u1", "c1", 100);
    expect(readPendingOpenings("u1").get("c1")).toBe(100);
  });

  it("الصف اللي لسه بالقيمة القديمة ما بيمسحش القيمة المعلّقة", () => {
    rememberPendingOpening("u1", "c1", 100);
    settlePendingOpenings("u1", [{ id: "c1", opening_balance: 0 }]);
    expect(readPendingOpenings("u1").get("c1")).toBe(100);
  });

  it("الصف لما يوصل بنفس القيمة، المعلّقة بتتشال", () => {
    rememberPendingOpening("u1", "c1", 100);
    settlePendingOpenings("u1", [{ id: "c1", opening_balance: 100 }]);
    expect(readPendingOpenings("u1").has("c1")).toBe(false);
  });
});
