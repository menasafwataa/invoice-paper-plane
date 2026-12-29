import { describe, expect, it, vi } from "vitest";

/**
 * ٤٤٠: استرجاع الأصناف بس من ملف النسخة الاحتياطية — والكتابة على بيانات مينا محتاجة موافقته.
 * الاختبارات دي بتحمي القواعد: ضمّ بالمعرّف، الموجود يكسب، مفيش حذف، ومفيش صف بلا معرّف.
 */
vi.mock("./offline-cache", () => ({
  writeOfflineEntry: vi.fn(async () => undefined),
}));

import { writeOfflineEntry } from "./offline-cache";
import { fileProductRows, planProductsRestore, writeProductsRestore } from "./products-restore";

const row = (id: string, name = `صنف ${id}`) => ({ id, name });

describe("planProductsRestore", () => {
  it("الموجود بالمعرّف بيتخطى، والناقص بس هو اللي بيتضاف", () => {
    const plan = planProductsRestore([row("a"), row("b"), row("c")], [row("a")]);
    expect(plan).toMatchObject({ device: 1, file: 3, add: 2, keep: 1 });
  });

  it("ملف فيه نفس أصناف الجهاز ⇒ صفر إضافة (مفيش كتابة زيادة)", () => {
    const plan = planProductsRestore([row("a"), row("b")], [row("a"), row("b")]);
    expect(plan.add).toBe(0);
    expect(plan.keep).toBe(2);
  });

  it("صف بلا معرّف ما بيتحسبش إضافة ولا يتكرر", () => {
    const plan = planProductsRestore([{ name: "بلا معرّف" }, row("a"), row("a")], []);
    expect(plan.add).toBe(1);
    expect(plan.noId).toBe(1);
  });

  it("أول ٣ أسماء جديدة بتتعرض لمينا", () => {
    const plan = planProductsRestore([row("a", "بلح"), row("b", "تمر"), row("c", "لوز"), row("d", "جوز")], []);
    expect(plan.addNames).toEqual(["بلح", "تمر", "لوز"]);
  });

  it("ملف مش فيه products ⇒ خطة فاضية، مش خطأ", () => {
    expect(fileProductRows({ invoices: [] })).toEqual([]);
    expect(planProductsRestore([], [row("a")])).toMatchObject({ device: 1, file: 0, add: 0 });
  });
});

describe("writeProductsRestore", () => {
  it("بيضيف بس، وما بيشيلش صف موجود", async () => {
    const device = [row("a", "الموجود")];
    const res = await writeProductsRestore("u1", [row("a", "اسم قديم"), row("b", "جديد")], device);
    expect(res).toMatchObject({ ok: true, before: 1, after: 2, added: 1, kept: 1 });
    const calls = (writeOfflineEntry as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const written = calls[0] ?? [];
    const rows = ((written[2] ?? {}) as { data: Array<{ id: string; name: string }> }).data;
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    // الموجود على الجهاز بيكسب: الاسم القديم اللي في الملف ما بيكتبش فوقه.
    expect(rows[0]?.name).toBe("الموجود");
    // مفيش allowShrink: حارس «ما ينقصش» شغال.
    expect(written[3]).toBeUndefined();
  });

  it("فشل الكتابة بيترجع بالسبب، مش بيعدّي في صمت", async () => {
    (writeOfflineEntry as unknown as { mockImplementationOnce: (fn: () => Promise<void>) => void }).mockImplementationOnce(
      async () => {
        throw new Error("quota");
      },
    );
    const res = await writeProductsRestore("u1", [row("b")], []);
    expect(res).toMatchObject({ ok: false, before: 0, error: "quota" });
  });
});
