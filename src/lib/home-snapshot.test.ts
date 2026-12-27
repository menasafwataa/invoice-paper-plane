import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **لقطة الرئيسية** (٢٧ ديسمبر ٢٠٢٦): مينا عايز البرنامج يفتح في ثانية. اللقطة دي هي اللي بتخلي
 * الرئيسية ترسم رقم بدل ما تستنى قراءة بيانات الجهاز كلها.
 *
 * المهم في التست: الشكل الغلط ما يعرضش رقم — يرجع `null` فالشاشة تحسب حي. لقطة مكسورة تساوي
 * صفر غلط، وصفر غلط أسوأ من شرطة.
 */
vi.mock("./scope", () => ({
  cacheScope: (userId: string | null) => `company-${userId ?? "none"}`,
  scopeUser: () => "u1",
}));

const { forgetHomeSnapshot, readHomeSnapshot, snapshotIsFresh, writeHomeSnapshot } = await import("./home-snapshot");

const sample = {
  day: { sales: 1200, returns: 200, net: 1000 },
  month: { sales: 8100, returns: 100, net: 8000 },
  customers: { owed: 5000, credit: 300, net: 4700 },
  suppliers: { owed: 900, credit: 0, net: 900 },
};

describe("لقطة الرئيسية", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("بتتكتب وتتقرا زي ما هي", () => {
    writeHomeSnapshot({ ...sample, at: 1_700_000_000_000 });
    const read = readHomeSnapshot();
    expect(read).not.toBeNull();
    expect(read!.day).toEqual(sample.day);
    expect(read!.month).toEqual(sample.month);
    expect(read!.customers).toEqual(sample.customers);
    expect(read!.suppliers).toEqual(sample.suppliers);
    expect(read!.at).toBe(1_700_000_000_000);
  });

  it("مفيش لقطة ⇒ null (الشاشة تحسب حي، مش صفر)", () => {
    expect(readHomeSnapshot()).toBeNull();
  });

  it("لقطة مكسورة أو ناقصة ⇒ null مش أرقام مخترعة", () => {
    localStorage.setItem("home-snapshot-v1:company-u1", "{not json");
    expect(readHomeSnapshot()).toBeNull();
    localStorage.setItem("home-snapshot-v1:company-u1", JSON.stringify({ day: { sales: 5 } }));
    expect(readHomeSnapshot()).toBeNull();
    localStorage.setItem("home-snapshot-v1:company-u1", JSON.stringify({ at: "x" }));
    expect(readHomeSnapshot()).toBeNull();
  });

  it("قيم مش أرقام بتتحول لصفر بدل NaN", () => {
    localStorage.setItem(
      "home-snapshot-v1:company-u1",
      JSON.stringify({ at: 1, day: { sales: "٥", returns: null, net: 10 }, month: {}, customers: {}, suppliers: {} }),
    );
    const read = readHomeSnapshot()!;
    expect(read.day.sales).toBe(0);
    expect(read.day.returns).toBe(0);
    expect(read.day.net).toBe(10);
    expect(read.month.net).toBe(0);
  });

  it("النسيان بيمسحها", () => {
    writeHomeSnapshot(sample);
    expect(readHomeSnapshot()).not.toBeNull();
    forgetHomeSnapshot();
    expect(readHomeSnapshot()).toBeNull();
  });

  it("الأقدم من يوم مش حديث", () => {
    const now = 1_700_000_000_000;
    expect(snapshotIsFresh({ ...sample, at: now - 1000 }, now)).toBe(true);
    expect(snapshotIsFresh({ ...sample, at: now - 25 * 60 * 60 * 1000 }, now)).toBe(false);
  });
});
