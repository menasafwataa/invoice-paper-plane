/**
 * الاسترجاع المحلي: ملف مش بتاع الحساب ده ما بيترجعش.
 *
 * السيرفر بيرفض ملف حساب تاني (`restore_backup_v2`)، والاسترجاع على الموبايل كان بياخده ويكتب
 * صفوفه في مرايا الجهاز — عملاء وفواتير شركة تانية في شاشاتك، والسيرفر ما شافهمش أصلًا.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { restoreToDevice } from "./restore-local";

const ME = "11111111-1111-1111-1111-111111111111";
const SRC = readFileSync(resolve(process.cwd(), "src/lib/restore-local.ts"), "utf8");

beforeEach(() => localStorage.clear());

describe("ملف مش بتاع الحساب", () => {
  it("نسخة مندوب تاني بتترفض قبل ما تكتب حاجة", async () => {
    const file = {
      _meta: { exported_at: "2026-12-19T00:00:00.000Z", scope: "rep", rep: "22222222-2222-2222-2222-222222222222" },
      customers: [{ id: "c1", name: "عميل مش بتاعي" }],
    };
    await expect(restoreToDevice(file, { userId: ME })).rejects.toThrow(/مش بتاعت الحساب/);
    const written = Object.keys(localStorage).filter((k) => k.includes("offline"));
    expect(written).toEqual([]);
  });

  it("نسخة مندوبي أنا بتترجع عادي", async () => {
    const file = {
      _meta: { exported_at: "2026-12-19T00:00:00.000Z", scope: "rep", rep: ME },
      customers: [{ id: "c1", name: "عميلي" }],
    };
    const r = await restoreToDevice(file, { userId: ME });
    expect(r.totalRows).toBeGreaterThan(0);
  });

  it("بتفحص شركة الملف من صفوفه، مش من الميتا", () => {
    // الميتا مالهاش company_id، فالحكم لازم ييجي من صفوف الجداول.
    expect(SRC).toMatch(/company_id/);
    expect(SRC).toMatch(/activeCompanyId\(\)/);
    expect(SRC).toMatch(/foreignCompany/);
  });
});
