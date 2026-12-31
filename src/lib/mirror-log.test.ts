// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **كل كتابة ما اتكتبتش لازم تبان** (٢٧ ديسمبر ٢٠٢٦، الوالد): العيب عاش ٩ ساعات لأن الرفض كان
 * `console.warn` وخلاص. السجل ده بيثبت الاسم والسبب والعدد قبل/بعد.
 */
beforeEach(() => localStorage.clear());

describe("سجل المرآة", () => {
  it("بيسجل الرفض بسبب وعدد صفوف قبل/بعد", async () => {
    const { noteMirrorEvent, readMirrorLog } = await import("./mirror-log");
    noteMirrorEvent({ name: "invoices_full:owner", reason: "shorter", before: 10_676, after: 10_672 });
    const log = readMirrorLog();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ name: "invoices_full:owner", reason: "shorter", before: 10_676, after: 10_672 });
  });

  it("القايمة الأقصر من اللي على الجهاز بتترفض وبتتسجل، والحذف الصريح بيعدّي وبيتسجل", async () => {
    const { writeOfflineEntry, readOfflineEntry, offlineStorageKey, serializeSnapshot } = await import("./offline-cache");
    const { readMirrorLog } = await import("./mirror-log");
    const USER = "u-log";
    // القايمة محمية (invoice_items) وفيها ٣ صفوف على الجهاز.
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoice_items: { data: [{ id: 1 }, { id: 2 }, { id: 3 }], savedAt: Date.now() } }),
    );
    await writeOfflineEntry(USER, "invoice_items", { data: [{ id: 1 }], savedAt: Date.now() } as never);
    expect((await readOfflineEntry<unknown[]>("invoice_items", USER))?.length).toBe(3);
    /**
     * ٢٨ ديسمبر ٢٠٢٦: القايمة اللي صفوفها كائنات ما بترفضش ولا بتتكتب أقصر — بتتدمج، والسبب في
     * السجل بقى `merge-shorter` (`shorter` فضل للحالة اللي المخزّن فيها مش قايمة صفوف). اللي
     * بيتحرس زي ما هو: مفيش صف بيضيع، والحدث بيتسجل.
     */
    expect(readMirrorLog().some((e) => e.reason === "merge-shorter" && e.name === "invoice_items")).toBe(true);

    // الحذف الصريح: بيعدّي وبيتسجل مسموح.
    await writeOfflineEntry(USER, "invoice_items", { data: [{ id: 1 }], savedAt: Date.now() } as never, { allowShrink: true });
    expect((await readOfflineEntry<unknown[]>("invoice_items", USER))?.length).toBe(1);
    expect(readMirrorLog().some((e) => e.reason === "allowed-shrink" && e.name === "invoice_items")).toBe(true);
  });

  it("السجل ما بيكبرش بلا حد", async () => {
    const { noteMirrorEvent, readMirrorLog } = await import("./mirror-log");
    for (let i = 0; i < 80; i += 1) noteMirrorEvent({ name: `n${i}`, reason: "threw" });
    expect(readMirrorLog()).toHaveLength(60);
  });
});
