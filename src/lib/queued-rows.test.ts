import { describe, expect, it } from "vitest";
import { paymentRowFromWrite } from "./queued-rows";

/**
 * **سند القبض بيتحفظ والرصيد ما بيتحركش** (٢٥ ديسمبر ٢٠٢٦، vc280): الصف كان بيتقرا من
 * `args.payload` وهي فاضية للسندات (حقولها مسطّحة) — فيطلع بلا مبلغ ولا طرف.
 */
describe("صف السند من الطابور", () => {
  it("الحقول المسطّحة بتوصل للصف (مبلغ وطرف)", () => {
    const row = paymentRowFromWrite({
      clientId: "c1",
      args: { party_type: "customer", party_id: "p1", amount: 100, method: "نقدي" },
    });
    expect(row?.id).toBe("c1");
    expect(row?.party_id).toBe("p1");
    expect(row?.amount).toBe(100);
  });

  it("المعرّف من args لو موجود", () => {
    const row = paymentRowFromWrite({ clientId: "c1", args: { id: "real-id", amount: 5 } });
    expect(row?.id).toBe("real-id");
  });

  it("كتابة بلا args ما بتعملش صف", () => {
    expect(paymentRowFromWrite({ clientId: "c1" })).toBeNull();
  });
});
