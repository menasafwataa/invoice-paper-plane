import { describe, expect, it } from "vitest";
import { anchoredChain, lastCountAnchor } from "./stock-chain-anchor";

/**
 * **السلسلة من آخر جرد** (٣٠ ديسمبر ٢٠٢٦) — أرقام من ملف مينا نفسه.
 * «جولدن كونو ٥ ج»: مخزّن ٠، مستندات ٩٦٣٫٦، آخر جرد ٠ في ٢٢ ديسمبر.
 * الطريقة القديمة (المخزّن − كل الحركات) بتطلع افتتاحي **‎-٩٦٣٫٦**؛ الجديدة بتبدأ من الجرد.
 */
describe("سلسلة الحركة من آخر جرد", () => {
  const at = (iso: string) => Date.parse(iso);

  it("الافتتاحي رقم جرد حقيقي، والمستندات اللي قبله ما بتتحسبش", () => {
    const anchor = { at: at("2026-12-22T00:37:22.828Z"), qty: 0 };
    const events = [
      { at: at("2026-10-01T00:00:00Z"), effect: 25 },
      { at: at("2026-10-02T00:00:00Z"), effect: -25 },
      { at: at("2026-12-20T00:00:00Z"), effect: 963.6 },
    ];
    const chain = anchoredChain(0, events, anchor);
    expect(chain.opening).toBe(0);
    expect(chain.openingFromCount).toBe(true);
    expect(chain.closing).toBe(0);
    expect(chain.unexplained).toBe(0);
  });

  it("الحركة اللي بعد الجرد بتتحسب، واللي في نفس لحظته لأ", () => {
    const anchor = { at: at("2026-12-22T00:00:00Z"), qty: 74 };
    const events = [
      { at: at("2026-12-22T00:00:00Z"), effect: 40 },
      { at: at("2026-12-27T10:00:00Z"), effect: -10 },
      { at: at("2026-12-27T10:04:00Z"), effect: -5 },
    ];
    const chain = anchoredChain(74, events, anchor);
    expect(chain.opening).toBe(74);
    expect(chain.closing).toBe(59);
    expect(chain.unexplained).toBe(15);
  });

  it("من غير جرد: نفس الحساب القديم بالحرف (المخزّن − الحركات)", () => {
    const chain = anchoredChain(10, [{ at: 1, effect: -4 }, { at: 2, effect: 2 }], null);
    expect(chain.openingFromCount).toBe(false);
    expect(chain.opening).toBe(12);
    expect(chain.closing).toBe(10);
    expect(chain.unexplained).toBe(0);
  });

  it("آخر جرد بيكسب، والصف بلا رقم ما بيتاخدش", () => {
    const rows = [
      { kind: "count", created_at: "2026-12-20T00:00:00Z", qty: 5 },
      { kind: "count", created_at: "2026-12-22T00:00:00Z", qty: 9 },
      { kind: "count", created_at: "2026-12-25T00:00:00Z", qty: null },
      { kind: "manual", created_at: "2026-12-26T00:00:00Z", qty: 3 },
      { kind: "count", created_at: "2026-12-19T00:00:00Z", applied_at: "2026-12-27T00:00:00Z", qty: 7 },
    ];
    expect(lastCountAnchor(rows)?.qty).toBe(7);
    expect(lastCountAnchor([{ kind: "manual", created_at: "2026-12-26T00:00:00Z", qty: 3 }])).toBeNull();
    expect(lastCountAnchor(null)).toBeNull();
  });
});
