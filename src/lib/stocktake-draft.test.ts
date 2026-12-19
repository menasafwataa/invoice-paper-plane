import { beforeEach, describe, expect, it } from "vitest";
import { clearStocktakeDraft, readStocktakeDraft, saveStocktakeDraft } from "./stocktake-draft";

describe("مسودة الجرد", () => {
  beforeEach(() => localStorage.clear());

  it("بترجع الكميات اللي اتكتبت", () => {
    saveStocktakeDraft("u1", { "p1": 7, "p2": 9 }, { "p1": 40, "p2": 41 });
    const d = readStocktakeDraft("u1");
    expect(d?.counts).toEqual({ p1: 7, p2: 9 });
    expect(d?.bases).toEqual({ p1: 40, p2: 41 });
  });

  it("مسودة فاضية بتتمسح مش بتتخزن", () => {
    saveStocktakeDraft("u1", { p1: 7 }, { p1: 40 });
    saveStocktakeDraft("u1", {}, {});
    expect(readStocktakeDraft("u1")).toBeNull();
  });

  it("الاعتماد بيمسح المسودة", () => {
    saveStocktakeDraft("u1", { p1: 7 }, { p1: 40 });
    clearStocktakeDraft("u1");
    expect(readStocktakeDraft("u1")).toBeNull();
  });

  it("الوحدة اللي اتعدّ بيها الصنف بترجع مع الكمية", () => {
    saveStocktakeDraft("u1", { p1: 36 }, { p1: 40 }, { p1: "second" });
    expect(readStocktakeDraft("u1")?.units).toEqual({ p1: "second" });
  });

  it("مسودة قديمة من غير وحدة بترجع بالوحدة الأساسية", () => {
    localStorage.setItem("stocktake-draft-v1:u1", JSON.stringify({ counts: { p1: 7 }, bases: { p1: 40 }, at: 1 }));
    expect(readStocktakeDraft("u1")?.units).toEqual({});
  });

  it("مسودة مستخدم تاني ما بتتقراش", () => {
    saveStocktakeDraft("u1", { p1: 7 }, { p1: 40 });
    expect(readStocktakeDraft("u2")).toBeNull();
  });
});
