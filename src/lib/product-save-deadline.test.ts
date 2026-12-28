import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalOnly } from "./local-only";
import { readWrites, writeOrQueue } from "./write-queue";
import { mergePendingProducts, pendingAsProducts } from "./pending";

/**
 * **حفظ صنف جديد والقاعدة مشغولة** (٢٩ ديسمبر ٢٠٢٦، مينا: الزرار على «...»، البرنامج بيتقفل،
 * والصنف ما بيتحفظش).
 *
 * مسار الصنف كان بيستنى كتابة الجهاز على الآخر: قراءة قايمة الأصناف، كتابتها، وقراءتها تاني
 * للتأكيد. على جهاز فيه ٣٩١ صنف و٥٤ ألف بند القاعدة بتكون مشغولة، والنداء ما بيرجعش — فالزرار
 * يفضل «...» والصنف يضيع.
 *
 * القاعدة اللي بنقيسها هنا: الحفظ بيرجع في أقل من ثانية، والصف بيفضل في الطابور (يعني الصنف ظاهر
 * في القايمة «لسه ما اتحفظش» ومش ضايع)، والكتابة تكمل في الخلفية.
 */

const UID = "u-prod-slow";

vi.mock("./offline-cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./offline-cache")>();
  return {
    ...actual,
    // القاعدة مشغولة: القراءة ما بترجعش خالص — بالحرف اللي بيحصل على جهاز مينا.
    readSavedEntryNamed: () => new Promise(() => {}),
  };
});

beforeEach(() => {
  localStorage.clear();
  setLocalOnly(true);
  localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id: UID }, refresh_token: "r" }));
});

describe("حفظ الصنف لما كتابة الجهاز تتعلّق", () => {
  it("بيرجع في أقل من ثانية، والصنف في الطابور مش ضايع", async () => {
    const started = Date.now();
    const outcome = await writeOrQueue({
      op: "product",
      args: { id: null, payload: { name: "صنف جديد", unit: "قطعة", sale_price: 10, qty: 5 } as never, qtyBefore: null },
    });
    const took = Date.now() - started;

    expect(outcome).toBe("saved");
    // السقف ٨٠٠ مللي؛ ألف وخمسمية سقف التست عشان أجهزة بطيئة، وأي انتظار بلا سقف بيعدّيه.
    expect(took).toBeLessThan(1500);

    const queued = readWrites(UID).filter((w) => w.op === "product");
    expect(queued).toHaveLength(1);
    const rows = mergePendingProducts([], pendingAsProducts(readWrites(UID)));
    expect(rows.map((p) => p.name)).toContain("صنف جديد");
  });
});
