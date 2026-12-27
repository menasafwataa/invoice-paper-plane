import { describe, expect, it, vi } from "vitest";
import { arabicCount, formatDate, formatDateLong, formatDayKey, formatDateTime, formatTime, formatMoney, isRealDay, moneyWithCurrency, parseNumber, round2 } from "./format";
import { buildReport } from "./accounting";

describe("parseNumber", () => {
  it("reads plain and decimal numbers", () => {
    expect(parseNumber("12.5")).toBe(12.5);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("١٢٫٥")).toBe(12.5);
    expect(parseNumber("")).toBe(0);
    expect(parseNumber("abc")).toBe(0);
  });
  it("treats comma groups of 3 as thousands, not decimals", () => {
    expect(parseNumber("1,500")).toBe(1500);
    expect(parseNumber("1,234,567")).toBe(1234567);
    expect(parseNumber("١٬٥٠٠")).toBe(1500);
    expect(parseNumber("1,500.75")).toBe(1500.75);
  });
});

describe("round2", () => {
  it("removes float noise", () => {
    expect(round2(0.1 * 3)).toBe(0.3);
    expect(round2(1.005)).toBe(1.01);
    expect(round2(19.999)).toBe(20);
  });
});

describe("report collections", () => {
  it("adds customer receipt vouchers to cash in", () => {
    const r = buildReport([], [], [], "all", new Date(), [
      { id: "p1", party_type: "customer", party_id: "c", party_name: "x", amount: 300, notes: null, created_at: "2026-11-10T10:00:00Z" } as never,
      { id: "p2", party_type: "supplier", party_id: "s", party_name: "y", amount: 100, notes: null, created_at: "2026-11-10T10:00:00Z" } as never,
    ]);
    expect(r.collections).toBe(300);
    expect(r.supplierPaid).toBe(100);
    expect(r.cashIn).toBe(300);
  });
});

import { agingBuckets } from "./accounting";
import { toCsv } from "./csv";

const mk = (o: Record<string, unknown>) => ({ id: Math.random().toString(36), number: null, invoice_type: "credit_sale", party_id: "c1", party_name: "x", party_phone: null, subtotal: 0, discount: 0, total: 0, paid_amount: 0, notes: null, stock_applied: true, created_at: "2026-01-01T00:00:00Z", ...o }) as never;
const pay = (amount: number, at: string) => ({ id: Math.random().toString(36), party_type: "customer", party_id: "c1", party_name: "x", amount, notes: null, created_at: at }) as never;

describe("agingBuckets", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  it("buckets unpaid invoices by age", () => {
    const a = agingBuckets("c1", 0, [
      mk({ total: 100, created_at: "2026-11-25T00:00:00Z" }),
      mk({ total: 200, created_at: "2026-10-10T00:00:00Z" }),
      mk({ total: 300, created_at: "2026-09-10T00:00:00Z" }),
      mk({ total: 400, created_at: "2026-05-01T00:00:00Z" }),
    ], [], "customer", now);
    expect([a.d0_30, a.d31_60, a.d61_90, a.over90, a.owed]).toEqual([100, 200, 300, 400, 1000]);
  });
  it("applies payments to the oldest debt first", () => {
    const a = agingBuckets("c1", 0, [
      mk({ total: 400, created_at: "2026-05-01T00:00:00Z" }),
      mk({ total: 100, created_at: "2026-11-25T00:00:00Z" }),
    ], [pay(450, "2026-11-28T00:00:00Z")], "customer", now);
    expect(a.over90).toBe(0);
    expect(a.d0_30).toBe(50);
    expect(a.owed).toBe(50);
  });
  it("opening balance is the oldest debt, overpayment becomes credit, returns reduce debt", () => {
    const a = agingBuckets("c1", 500, [mk({ invoice_type: "sale_return", total: 100 })], [pay(600, "2026-11-28T00:00:00Z")], "customer", now);
    expect(a.owed).toBe(0);
    expect(a.credit).toBe(200);
  });
});

describe("toCsv", () => {
  it("quotes cells, keeps Arabic, escapes quotes and formulas", () => {
    const c = toCsv([["اسم", "قيمة"], ['a"b', 5], ["=SUM(A1)", "-3"]]);
    expect(c.startsWith("\uFEFF\"اسم\",\"قيمة\"")).toBe(true);
    expect(c).toContain('"a""b"');
    expect(c).toContain("\"'=SUM(A1)\"");
    expect(c).toContain('"-3"');
  });
});

describe("formatters", () => {
  it("prints the same text the old per-call path printed", () => {
    const d = new Date("2026-11-30T20:00:00Z");
    expect(formatMoney(12345.678)).toBe((12345.678).toLocaleString("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }));
    // 20:00Z on the 30th is 22:00 in Cairo, still the 30th: day/month/year, one shape everywhere.
    expect(formatDate("2026-11-30T20:00:00Z")).toBe("30/11/2026");
    expect(formatDateTime("2026-11-30T20:00:00Z")).toBe(
      `30/11/2026 ${d.toLocaleTimeString("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" })}`,
    );
  });

  it("builds one formatter per locale instead of one per call", async () => {
    const RealNumber = Intl["NumberFormat"];
    const RealDate = Intl["DateTimeFormat"];
    let money = 0;
    let dates = 0;
    class CountingNumber extends RealNumber {
      constructor(locale?: string | string[], opts?: Intl.NumberFormatOptions) {
        super(locale as string, opts);
        money++;
      }
    }
    class CountingDate extends RealDate {
      constructor(locale?: string | string[], opts?: Intl.DateTimeFormatOptions) {
        super(locale as string, opts);
        dates++;
      }
    }
    const intl = Intl as unknown as Record<string, unknown>;
    intl["NumberFormat"] = CountingNumber;
    intl["DateTimeFormat"] = CountingDate;
    try {
      vi.resetModules();
      const mod = await import("./format");
      for (let i = 0; i < 100; i++) {
        mod.formatMoney(i * 12.5);
        mod.formatDate("2026-11-30T20:00:00Z");
        mod.formatDateTime("2026-11-30T20:00:00Z");
      }
      expect(money).toBeLessThanOrEqual(1);
      expect(dates).toBeLessThanOrEqual(2);
    } finally {
      intl["NumberFormat"] = RealNumber;
      intl["DateTimeFormat"] = RealDate;
    }
  });
});

/**
 * Arabic-Indic digits typed on an Arabic keyboard are the same number: the shop types ١٥٠٠ and
 * means 1500. This is the one thing the digit cleanup could break, so it is pinned here.
 */
describe("Arabic-Indic digits in an amount", () => {
  it("reads ١٥٠٠ as 1500", () => {
    expect(parseNumber("١٥٠٠")).toBe(1500);
  });

  it("reads a plain ١٢ as 12", () => {
    expect(parseNumber("١٢")).toBe(12);
  });

  it("reads ١٢٫٥ with an Arabic decimal separator as 12.5", () => {
    expect(parseNumber("١٢٫٥")).toBe(12.5);
  });
});

/**
 * A shop whose settings have no currency yet printed «0 undefined» on the custody screen: the word
 * "undefined" where the unit of money belongs. The number is the money; the unit is a currency or
 * nothing.
 */
describe("money with a currency", () => {
  it("ends with the currency when the shop has one", () => {
    expect(moneyWithCurrency(1500, { currency: "ج.م" })).toBe("1,500 ج.م");
  });

  it("falls back to the Egyptian pound when the shop has not picked a currency", () => {
    // «undefined» was the bug; a bare «1,500» was the next complaint. The program is Egyptian, so a
    // shop with no currency shows ج.م, and a shop that picked one keeps its own.
    expect(moneyWithCurrency(0, { currency: null })).toBe("0 ج.م");
    expect(moneyWithCurrency(0, null)).toBe("0 ج.م");
    expect(moneyWithCurrency(0, { currency: "   " })).toBe("0 ج.م");
    expect(moneyWithCurrency(1500, { currency: "ر.س" })).toBe("1,500 ر.س");
  });
});

/**
 * السالب بفاصلة آلاف — كان بيتقري ربع الرقم (`-1,500` → −1.5) في **كل خانة فلوس** في البرنامج،
 * لأن اختبار فاصلة الآلاف كان بيتم على النص وهو لسه فيه الإشارة (١٨ ديسمبر ٢٠٢٦).
 */
describe("parseNumber with a negative thousands number", () => {
  it("keeps the thousands separator on a negative number", () => {
    expect(parseNumber("-1,500")).toBe(-1500);
    expect(parseNumber("-2,000.50")).toBe(-2000.5);
    expect(parseNumber("-١٬٥٠٠")).toBe(-1500);
  });

  it("reads an accounting negative in parentheses", () => {
    expect(parseNumber("(1,500)")).toBe(-1500);
  });

  it("still reads plain numbers the same way", () => {
    expect(parseNumber("1,500")).toBe(1500);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("-50")).toBe(-50);
  });
});

describe("a value that is not a date", () => {
  it("prints nothing instead of taking the screen down", () => {
    // `Intl.format` throws RangeError on an Invalid Date, so one row with a missing date used to
    // crash the whole screen behind the app's English error page.
    for (const bad of ["", "abc", "2026-13-45", null as unknown as string, undefined as unknown as string]) {
      expect(formatDate(bad)).toBe("");
      expect(formatDateTime(bad)).toBe("");
    }
    // `new Date(null)` is the epoch, so a missing date printed «01/01/1970» instead of nothing.
    expect(formatDate(null as unknown as string)).toBe("");
    expect(formatDateLong(null as unknown as string)).toBe("");
    expect(formatTime(null as unknown as string)).toBe("");
  });
});

describe("a long date", () => {
  it("is the Cairo day, and a day key keeps its own day", () => {
    expect(formatDateLong("2026-12-18")).toBe(formatDateLong("2026-12-18T00:00:00Z"));
    expect(formatDateLong("2026-12-14T22:30:00Z")).toBe(formatDateLong("2026-12-15T10:00:00Z"));
  });
});

describe("a day key", () => {
  it("prints as the day it names, not as the phone's instant", () => {
    expect(formatDayKey("2026-12-18")).toBe("18/12/2026");
    expect(formatDayKey("2026-01-01")).toBe("01/01/2026");
    expect(formatDayKey("")).toBe("");
  });
});

describe("the time alone", () => {
  it("is Cairo's clock", () => {
    expect(formatTime("2026-12-14T22:30:00Z")).toBe(
      new Date("2026-12-14T22:30:00Z").toLocaleTimeString("ar-EG-u-nu-latn", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Africa/Cairo",
      }),
    );
    expect(formatTime("")).toBe("");
  });
});

describe("a day that exists", () => {
  it("accepts real days and refuses the rest", () => {
    expect(isRealDay("2026-12-18")).toBe(true);
    expect(isRealDay("2028-02-29")).toBe(true);
    expect(isRealDay("2026-02-31")).toBe(false);
    expect(isRealDay("2026-13-45")).toBe(false);
    expect(isRealDay("2026-12-18T10:00:00Z")).toBe(false);
    expect(isRealDay("")).toBe(false);
  });
});

/**
 * **«2 فاتورتين بيع»** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: الصياغة كانت غلط في ملخص الفواتير).
 *
 * المثنّى في العربي هو الاتنين، فما بيتكتبش قبله رقم. والجمع بيتحكم بآخر رقمين: ٣–١٠ جمع كثرة،
 * والباقي مفرد (١١ فاتورة، ١٠٠ فاتورة، ١٠٣ فواتير).
 */
describe("عدد بالعربي", () => {
  const count = (n: number) => arabicCount(n, "فاتورة", "فاتورتين", "فواتير");

  it("الاتنين بتيجي مثنّى من غير رقم قبلها", () => {
    expect(count(2)).toBe("فاتورتين");
  });

  it("الواحد والكتر من عشرة بالمفرد", () => {
    expect(count(1)).toBe("1 فاتورة");
    expect(count(11)).toBe("11 فاتورة");
    expect(count(99)).toBe("99 فاتورة");
  });

  it("من تلاتة لعشرة بجمع الكثرة", () => {
    expect(count(3)).toBe("3 فواتير");
    expect(count(10)).toBe("10 فواتير");
  });

  it("المية والمية وتلاتة بيتبعوا آخر رقمين", () => {
    expect(count(100)).toBe("100 فاتورة");
    expect(count(103)).toBe("103 فواتير");
    expect(count(102)).toBe("102 فاتورة");
  });

  it("السالب بيتحسب بقيمته المطلقة، والصفر مفرد", () => {
    expect(count(-2)).toBe("فاتورتين");
    expect(count(0)).toBe("0 فاتورة");
  });

  it("بينفع مع كلمات تانية بنفس القاعدة", () => {
    const docs = (n: number) => arabicCount(n, "مستند", "مستندين", "مستندات");
    expect(docs(2)).toBe("مستندين");
    expect(docs(4)).toBe("4 مستندات");
    expect(docs(12)).toBe("12 مستند");
  });
});
