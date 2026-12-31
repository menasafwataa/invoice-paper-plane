// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyCountedQuantities } from "./count-apply";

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

  it("صنف مش في الميرور ⇒ بيتحسب في الطابور مش فاشل، والموجود بيتكتب", async () => {
    /**
     * **الصنف اللي مش في الميرور مش «مش موجود»** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٤٤): الصنف الجديد بيتكتب في
     * طابور الكتابة (`owrites-v1`) قبل الميرور، فاعتباره فاشل كان بيرجّع الجرد كله ويخلّي الشاشة
     * تعرض الكميات القديمة. القاعدة: مش في الميرور ⇒ الطابور شايله، والشاشة بتحسبه من هناك
     * (`local-products.ts:131-155`). اللي بيتكتب فعلًا في الميرور هو الصنف الموجود، وده اللي بيتأكد.
     */
    const out = await applyCountedQuantities(UID, new Map([["p1", 0], ["p3", 0]]), names);
    expect(out.saved.sort()).toEqual(["p1", "p3"]);
    expect(out.failed).toEqual([]);
    const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS_ENTRY as never);
    expect(saved?.find((p) => p.id === "p1")?.qty).toBe(0);
  });

  it("**كتابة بطيئة بتكمل** — مفيش مهلة على القرص (٢١ ديسمبر ٢٠٢٦)", async () => {
    // السجل الحقيقي عند مينا: «الحفظ خد وقت أطول من المسموح» بعد ٢١ ثانية، والكمية اتكتبت ٠.
    slow.delayMs = 250;
    try {
      const out = await applyCountedQuantities(UID, new Map([["p1", 0]]), names);
      expect(out.saved).toEqual(["p1"]);
      expect(out.timedOut).toBe(false);
      const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS_ENTRY as never);
      expect(saved?.find((p) => p.id === "p1")?.qty).toBe(0);
    } finally {
      slow.delayMs = 0;
    }
  });

  it("مفيش مهلة افتراضية على القرص — كل كتابة بتكمل", async () => {
    const out = await applyCountedQuantities(UID, new Map([["p1", 1]]), names);
    expect(out.saved).toEqual(["p1"]);
  });
});
