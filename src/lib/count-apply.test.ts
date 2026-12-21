// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COUNT_APPLY_DEADLINE_MS, applyCountedQuantities } from "./count-apply";

const slow = vi.hoisted(() => ({ delayMs: 0 }));
vi.mock("./local-products", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./local-products")>();
  return {
    ...actual,
    rememberLocalProductQtysLoose: async (...args: Parameters<typeof actual.rememberLocalProductQtysLoose>) => {
      if (slow.delayMs > 0) await new Promise((r) => setTimeout(r, slow.delayMs));
      return actual.rememberLocalProductQtysLoose(...args);
    },
  };
});
import { PRODUCTS_ENTRY } from "./local-products";
import { readSavedListLoose, writeOfflineEntry } from "./offline-cache";

const UID = "u-apply";
const names = new Map([["p1", "كبدة"], ["p2", "بامية"], ["p3", "صنف ناقص"]]);

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("sb-apply-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
  await writeOfflineEntry(UID, PRODUCTS_ENTRY as never, {
    data: [
      { id: "p1", name: "كبدة", qty: -27 },
      { id: "p2", name: "بامية", qty: 4 },
    ],
    savedAt: 1,
    queryKey: ["products"],
  } as never);
});

describe("كتابة كميات الجرد: سلوك المهلة والفشل الجزئي", () => {
  it("كلهم موجودين ⇒ اتكتبوا، ومفيش فاشل", async () => {
    const out = await applyCountedQuantities(UID, new Map([["p1", 0], ["p2", 9]]), names);
    expect(out.saved.sort()).toEqual(["p1", "p2"]);
    expect(out.failed).toEqual([]);
    expect(out.timedOut).toBe(false);
  });

  it("صنف مش في القائمة ⇒ فاشل باسمه، والباقي بيتكتب", async () => {
    const out = await applyCountedQuantities(UID, new Map([["p1", 0], ["p3", 0]]), names);
    expect(out.saved).toEqual(["p1"]);
    expect(out.failed).toEqual([{ id: "p3", name: "صنف ناقص", reason: "missing" }]);
    const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS_ENTRY as never);
    expect(saved?.find((p) => p.id === "p1")?.qty).toBe(0);
  });

  it("كتابة بطيئة أطول من المهلة ⇒ فشل بالمهلة، ما بترميش، والأسماء موجودة", async () => {
    slow.delayMs = 60;
    try {
      const out = await applyCountedQuantities(UID, new Map([["p1", 0]]), names, { deadlineMs: 5 });
      expect(out.timedOut).toBe(true);
      expect(out.saved).toEqual([]);
      expect(out.failed[0]).toMatchObject({ id: "p1", name: "كبدة", reason: "timeout" });
    } finally {
      slow.delayMs = 0;
    }
  });

  it("المهلة الافتراضية ٢٠ ثانية، والكتابة البطيئة العادية بتنجح تحتها", async () => {
    expect(COUNT_APPLY_DEADLINE_MS).toBe(20_000);
    slow.delayMs = 60;
    try {
      const out = await applyCountedQuantities(UID, new Map([["p1", 0]]), names);
      expect(out.timedOut).toBe(false);
      expect(out.saved).toEqual(["p1"]);
    } finally {
      slow.delayMs = 0;
    }
  });
});
