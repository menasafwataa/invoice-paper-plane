import { describe, expect, it } from "vitest";
import { shownSendProblem } from "./offline-errors";

/**
 * The words on a stuck invoice.
 *
 * The Arabic sentence is worked out when a save fails. A row parked by an older build kept the
 * server's own English instead - `new row violates row-level security policy for table "invoices"
 * (42501)` - and the app drew it as it was. It is worked out again when the row is drawn.
 */
describe("what a failed row says on screen", () => {
  it("turns the server's English refusal into the app's words", () => {
    const stored = 'new row violates row-level security policy for table "invoices" (42501)';
    expect(shownSendProblem(stored)).toBe("السيرفر مش سامح للحساب ده يكتب الفاتورة — محتاجة صلاحية");
  });

  it("keeps a sentence the app itself wrote", () => {
    expect(shownSendProblem("الفاتورة متسجلة قبل كده")).toBe("الفاتورة متسجلة قبل كده");
  });

  it("has nothing to say about an empty error", () => {
    expect(shownSendProblem(undefined)).toBeNull();
    expect(shownSendProblem("   ")).toBeNull();
  });

  it("says «الحركة» on a voucher or an item, not «الفاتورة»", () => {
    expect(shownSendProblem("new row violates row-level security policy for table \"payments\" (42501)", "movement")).toBe(
      "السيرفر مش سامح للحساب ده يكتب الحركة — محتاجة صلاحية",
    );
  });

  it("never leaves a raw English exception on the screen", () => {
    const words = shownSendProblem("TypeError: Failed to fetch");
    expect(words).toBe("مستنية النت — هتتبعت لوحدها");
  });
});
