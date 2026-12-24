import { describe, expect, it } from "vitest";
import { stockAlert } from "./types";
import { stockAlertLabel } from "./stock-alert";

/**
 * **«الرصيد مش متسجل» بدل «خلص من المخزون»** (٢٤ ديسمبر ٢٠٢٦، طلب مينا).
 * عرض بس: مفيش رقم بيتغيّر، والبيع بيمشي زي ما هو.
 */
const p = (o: Record<string, unknown>) => ({ qty: 0, min_qty: 0, cost_price: 5, ...o }) as never;

describe("رسالة الرصيد", () => {
  it("صنف عمره ما اتسجل له رصيد → «الرصيد مش متسجل»", () => {
    expect(stockAlert(p({ qty_recorded: false }))).toBe("unrecorded");
    expect(stockAlertLabel("unrecorded")).toBe("الرصيد مش متسجل");
  });

  it("صنف له رصيد متسجل ووصل صفر → «خلص من المخزون»", () => {
    expect(stockAlert(p({ qty_recorded: true }))).toBe("out");
    expect(stockAlertLabel("out")).toBe("خلص من المخزون");
  });

  it("من غير العلامة (شاشة ما بتبعتهاش): السلوك القديم «خلص»", () => {
    expect(stockAlert(p({}))).toBe("out");
  });

  it("المتوقف ما بياخدش رسالة", () => {
    expect(stockAlert(p({ stopped_at: "2026-12-01", qty_recorded: false }))).toBeNull();
  });

  it("اللي عنده رصيد فوق الصفر ما بيتأثرش", () => {
    expect(stockAlert(p({ qty: 5, min_qty: 3, qty_recorded: false }))).toBeNull();
    expect(stockAlert(p({ qty: 2, min_qty: 3, qty_recorded: false }))).toBe("low");
  });
});
