import { describe, expect, it } from "vitest";
import { voucherCreatedAt } from "./voucher-date";
import { cairoDay } from "./cairo-time";

const now = new Date("2026-12-22T09:15:30+02:00");

describe("تاريخ السند", () => {
  it("لو اليوم ما اتغيّرش، مفيش تاريخ بيتكتب — وقت الحفظ هو التاريخ", () => {
    expect(voucherCreatedAt(cairoDay(now), now)).toBeUndefined();
  });

  it("يوم تاني: بيتغيّر اليوم والوقت بيفضل زي وقت الحفظ", () => {
    const iso = voucherCreatedAt("2026-12-10", now);
    expect(iso).toBeDefined();
    expect(cairoDay(new Date(iso!))).toBe("2026-12-10");
    expect(new Date(iso!).getHours()).toBe(now.getHours());
    expect(new Date(iso!).getMinutes()).toBe(now.getMinutes());
  });

  it("تاريخ فاضي أو غلط ما بيكتبش حاجة", () => {
    expect(voucherCreatedAt("", now)).toBeUndefined();
    expect(voucherCreatedAt("not-a-date", now)).toBeUndefined();
  });
});
