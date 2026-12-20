import { describe, expect, it } from "vitest";
import { newerThanFile, newerFileWarning } from "@/lib/backup";

const t = (s: string) => s;

describe("تحذير الاسترجاع لما على الجهاز أحدث من الملف", () => {
  const file = {
    invoices: [
      { id: "i1", created_at: "2026-12-01T10:00:00.000Z" },
      { id: "i2", created_at: "2026-12-05T10:00:00.000Z" },
    ],
    payments: [{ id: "p1", created_at: "2026-12-03T10:00:00.000Z" }],
  };

  it("بيحذّر ويعدّ المستندات الأحدث لو فيه حاجة على الجهاز بعد آخر مستند في الملف", () => {
    const device = {
      invoices: [
        { id: "i1", created_at: "2026-12-01T10:00:00.000Z" },
        { id: "i2", created_at: "2026-12-05T10:00:00.000Z" },
        { id: "i9", created_at: "2026-12-18T09:00:00.000Z" },
      ],
      payments: [
        { id: "p1", created_at: "2026-12-03T10:00:00.000Z" },
        { id: "p9", created_at: "2026-12-19T09:00:00.000Z" },
      ],
    };
    const r = newerThanFile(file, device);
    expect(r.fileDocs).toBe(3);
    expect(r.deviceDocs).toBe(5);
    expect(r.newer).toBe(2);
    const w = newerFileWarning(r, t);
    expect(w).toContain("الملف أقدم من شغلك");
    expect(w).toContain("الملف فيه 3 مستند");
    expect(w).toContain("على الجهاز 5 مستند");
    expect(w).toContain("2 مستند على الجهاز أحدث من الملف");
    // الاسترجاع بيرجع اللي ناقص بس (on conflict do nothing) — فالتحذير ما يقولش إنه هيمسح.
    expect(w).not.toContain("هيمسح");
  });

  it("ما بيحذّرش لو مفيش مستندات أحدث (الجهاز نفس الملف أو أقدم)", () => {
    const same = newerThanFile(file, {
      invoices: [{ id: "i1", created_at: "2026-12-01T10:00:00.000Z" }],
      payments: [{ id: "p1", created_at: "2026-12-03T10:00:00.000Z" }],
    });
    expect(same.newer).toBe(0);
    expect(newerFileWarning(same, t)).toBeNull();
  });

  it("المستند اللي في الملف ومش أحدث ما بيتحسبش جديد", () => {
    const r = newerThanFile(file, {
      invoices: [{ id: "i2", created_at: "2026-12-05T10:00:00.000Z" }],
      payments: [],
    });
    expect(r.newer).toBe(0);
  });
});
