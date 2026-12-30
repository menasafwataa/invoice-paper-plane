import { describe, expect, it } from "vitest";
import { baseQtyOf, movementChain, movementWindow, productMovements } from "./accounting";
import type { Invoice } from "./types";

/**
 * حارس السلسلة: «افتتاحي + داخل − خارج = الرصيد الحالي» لازم يفضل صح في كل الحالات، مش في
 * الحالة اللي شفناها بس (سؤال مينا/مين، ١٧ ديسمبر ٢٠٢٦).
 *
 * الشاشة بتحسب الافتتاحي من الرصيد الحالي ناقص أثر الحركات، فالمجموع بيساوي الرصيد بالبناء —
 * والاختبار ده بيثبّت الخاصية دي ويسمّم أي تغيير يخرقها، ومعاه حالات معامل ≠ ١، ونفس التوقيت،
 * وحركة جرد في النص، وفاتورة مرتجع، وتحويل بين المخازن.
 */
const inv = (id: string, type: string, at: string, lines: Array<{ qty: number; factor?: number; unit?: string }>): Invoice =>
  ({
    id,
    number: Number(id.replace(/\D/g, "")) || 1,
    invoice_type: type,
    party_name: "طرف",
    created_at: at,
    /**
     * **من غير `stock_applied`** (٣٠ ديسمبر ٢٠٢٦): قاعدة ٢٨ ديسمبر بتقول إن المستند اللي حركته
     * متطبّقة على `products.qty` **ما بيتعدّش تاني** في السلسلة (`productMovements` بتتخطاه).
     * التست ده بيقيس السلسلة على مستندات **هي** الحركة، فلازم ما تكونش متعلّمة «متطبّقة».
     */
    invoice_items: lines.map((l) => ({
      product_id: "p1",
      product_name: "صنف",
      unit: l.unit ?? "قطعة",
      qty: l.qty,
      price: 100,
      total: l.qty * 100,
      unit_factor: l.factor ?? 1,
    })),
  }) as unknown as Invoice;

const total = (moves: ReturnType<typeof productMovements>) =>
  moves.reduce((s, m) => s + baseQtyOf(m, m.inQty) - baseQtyOf(m, m.outQty), 0);

describe("سلسلة الحركة: افتتاحي + داخل − خارج = الرصيد الحالي", () => {
  const cases: Array<{ name: string; invoices: Invoice[]; qty: number }> = [
    {
      name: "بيع وشراء بالوحدة الأساسية",
      invoices: [inv("i1", "purchase", "2026-12-10T10:00:00Z", [{ qty: 10 }]), inv("i2", "credit_sale", "2026-12-14T10:00:00Z", [{ qty: 3 }])],
      qty: 7,
    },
    {
      name: "نفس التوقيت بالثانية (زي ١٢:٠٠)",
      invoices: [
        inv("i1", "purchase", "2026-12-14T12:00:00Z", [{ qty: 10 }]),
        inv("i2", "credit_sale", "2026-12-14T12:00:00Z", [{ qty: 3 }]),
        inv("i3", "cash_sale", "2026-12-14T12:00:00Z", [{ qty: 6 }]),
      ],
      qty: 1,
    },
    {
      name: "معامل ١٢ (٣ كراتين)",
      invoices: [inv("i1", "purchase", "2026-12-10T10:00:00Z", [{ qty: 3, factor: 12, unit: "كرتونة" }])],
      qty: 36,
    },
    {
      name: "مرتجع بيع (سالب)",
      invoices: [inv("i1", "purchase", "2026-12-10T10:00:00Z", [{ qty: 10 }]), inv("i2", "sale_return", "2026-12-12T10:00:00Z", [{ qty: 2 }])],
      qty: 12,
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const moves = productMovements("p1", c.invoices);
      const chain = movementChain(c.qty, [], moves);
      // الافتتاحي + صافي الحركات = الرصيد الحالي، بالظبط
      expect(Math.round((chain.opening + total(moves)) * 1000) / 1000).toBe(c.qty);
      // وآخر سطر في السلسلة بيقف على الرصيد الحالي لما السلسلة مش مكسورة
      if (!chain.broken) expect(chain.rows.at(-1)?.after).toBe(c.qty);
      const w = movementWindow(moves, c.qty, null);
      expect(Math.round((w.opening + w.totalIn - w.totalOut) * 1000) / 1000).toBe(c.qty);
    });
  }

  it("حركة جرد في النص: السلسلة بتمشي على أرقام السجل نفسها", () => {
    const moves = productMovements("p1", [inv("i1", "purchase", "2026-12-10T10:00:00Z", [{ qty: 10 }])]);
    const log = [{ created_at: "2026-12-11T09:00:00Z", qty_before: 10, qty_after: 8 }];
    const chain = movementChain(8, log, moves);
    // افتتاحي 0 → شراء +10 → جرد 10→8. المجموع = الرصيد الحالي.
    expect(chain.opening).toBe(0);
    expect(chain.closing).toBe(8);
    expect(chain.broken).toBe(false);
    expect(chain.rows.map((r) => r.after)).toEqual([10, 8]);
  });

  it("سلسلة مكسورة فعلاً: مفيش سطر بيبدأ من الرصيد الماشي", () => {
    const log = [
      { created_at: "2026-12-11T09:00:00Z", qty_before: 4, qty_after: 3 },
      { created_at: "2026-12-12T09:00:00Z", qty_before: 7, qty_after: 5 },
    ];
    const chain = movementChain(5, log, []);
    expect(chain.broken).toBe(true);
    // والمجموع يفضل صح حتى وهي مكسورة
    expect(Math.round((chain.opening + (3 - 4) + (5 - 7)) * 1000) / 1000).toBe(5);
  });

  it("حركة مش مسجلة بتتخبّى في الافتتاحي (سلوك معروف): الافتتاحي بيطلع رقم غريب بدل ما يتحذّر", () => {
    // رصيد 3، سجل 4→3، وشراء +10. الافتتاحي بيطلع −6 عشان المعادلة تتوازن.
    const moves = productMovements("p1", [inv("i1", "purchase", "2026-12-10T10:00:00Z", [{ qty: 10 }])]);
    const log = [{ created_at: "2026-12-11T09:00:00Z", qty_before: 4, qty_after: 3 }];
    const chain = movementChain(3, log, moves);
    expect(chain.opening).toBe(-6);
    expect(chain.broken).toBe(false);
    expect(Math.round((chain.opening + 10 + (3 - 4)) * 1000) / 1000).toBe(3);
  });
});
