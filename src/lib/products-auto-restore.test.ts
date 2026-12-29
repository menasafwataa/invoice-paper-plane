import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ٤٤١: الأصناف بترجع لوحدها لو ضاعت — أصناف بس، بضمّ بالمعرّف، بنسخة أمان، وبسطر بيقول اللي حصل.
 */
const products = { rows: [] as Array<{ id: string; name: string }> };
const backups: Array<{ id: string; name: string; createdTime: string; size: number }> = [];
const fileRows = { rows: [] as Array<{ id: string; name: string }> };

vi.mock("./read-all", () => ({
  readAll: async () => products.rows,
  currentUid: async () => "u1",
}));
vi.mock("./backup", () => ({
  listLocalBackups: async () => backups,
  readLocalBackup: async () => new File(["{}"], "b.json", { type: "application/json" }),
  readBackupFile: async () => ({ products: fileRows.rows }),
}));
vi.mock("./products-restore", async (orig) => {
  const real = await orig<typeof import("./products-restore")>();
  return { ...real, writeProductsRestore: vi.fn(async (_u: string, file: Array<{ id: string; name: string }>, device: unknown[]) => {
    const ids = new Set(device.map((r) => String((r as { id?: string }).id)));
    const added = file.filter((r) => !ids.has(r.id));
    products.rows = [...(device as Array<{ id: string; name: string }>), ...added];
    return { ok: true, before: device.length, after: products.rows.length, added: added.length, kept: device.length };
  }) };
});

import { autoRestoreProducts } from "./products-auto-restore";

const mk = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, name: `صنف ${from + i}` }));

describe("autoRestoreProducts", () => {
  beforeEach(() => {
    backups.length = 0;
    products.rows = [];
    fileRows.rows = [];
    localStorage.clear();
  });

  it("٦ أصناف على الجهاز و٣٩١ في النسخة ⇒ بيرجّعهم ويكتب السطر", async () => {
    products.rows = mk(6);
    fileRows.rows = mk(391);
    backups.push({ id: "b1", name: "b1", createdTime: "2026-12-28T17:28:39.000Z", size: 1 });
    const out = await autoRestoreProducts(true);
    expect(out.restored).toBe(true);
    expect(out.before).toBe(6);
    expect(out.after).toBe(391);
    expect(out.line).toBe("رجّعت الأصناف: من 6 لـ391");
  });

  it("نسخة أمان من الحالة القديمة بتتحفظ قبل الكتابة", async () => {
    products.rows = mk(6);
    fileRows.rows = mk(391);
    backups.push({ id: "b1", name: "b1", createdTime: "x", size: 1 });
    await autoRestoreProducts(true);
    const safety = Object.keys(localStorage).filter((k) => k.startsWith("products-safety-v1:"));
    expect(safety.length).toBe(1);
    expect(JSON.parse(localStorage.getItem(safety[0]!) ?? "[]")).toHaveLength(6);
  });

  it("فرق صغير (٣٨٩ من ٣٩١) مش مدعاة كتابة", async () => {
    products.rows = mk(389);
    fileRows.rows = mk(391);
    backups.push({ id: "b1", name: "b1", createdTime: "x", size: 1 });
    const out = await autoRestoreProducts(true);
    expect(out.restored).toBe(false);
    expect(out.line).toBeNull();
  });

  it("مفيش نسخة احتياطية ⇒ ساكت (مفيش تحذير على الشاشات)", async () => {
    /**
     * ٢٩ ديسمبر ٢٠٢٦: الشريط الأحمر كان بيظهر على كل شاشة لأي مستخدم جديد ما عملش نسخة — تحذير
     * قبل ما يعمل أي حاجة. الحالة دي مش خطأ: مفيش حاجة ضاعت، وشاشة النسخ هي اللي بتقولها.
     */
    products.rows = mk(6);
    const out = await autoRestoreProducts(true);
    expect(out.restored).toBe(false);
    expect(out.line).toBeNull();
  });

  it("النسخة نفسها مفيهاش أصناف ⇒ بيقول كده", async () => {
    products.rows = mk(6);
    backups.push({ id: "b1", name: "b1", createdTime: "x", size: 1 });
    const out = await autoRestoreProducts(true);
    expect(out.line).toContain("مفيهاش أصناف");
  });

  it("بيشتغل مرة واحدة في الجلسة (force بيتخطى)", async () => {
    products.rows = mk(6);
    fileRows.rows = mk(391);
    backups.push({ id: "b1", name: "b1", createdTime: "x", size: 1 });
    const first = await autoRestoreProducts(true);
    expect(first.restored).toBe(true);
    const second = await autoRestoreProducts(true);
    expect(second.restored).toBe(false);
  });
});
