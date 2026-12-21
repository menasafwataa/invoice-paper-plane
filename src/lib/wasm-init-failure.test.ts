import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * **فشل تهيئة محرك القاعدة ما يكسرش شاشة** (٢١ ديسمبر ٢٠٢٦، مينا).
 *
 * على تليفونه الـWebView رمى `Aborted(both async and sync fetching of the wasm failed)`، والخطأ
 * طلع لحد الشاشة. المطلوب: الفشل بيتسجل بكود `wasm-init` في سجل الأخطاء، والجلسة بترجع `null`
 * من غير ما أي استثناء يطلع للشاشة — يعني الشاشة بتكمل من الكاش/الذاكرة.
 *
 * الحارس ده سلوكي: بيموّت المحرك نفسه (مش بيقارن كود)، وبيقيس اللي الشاشة بتاخده فعلًا.
 */
vi.mock("sql.js/dist/sql-wasm-inline.js", () => ({
  default: () => {
    throw new Error("Aborted(both async and sync fetching of the wasm failed)");
  },
}));

const { loadSql } = await import("./local-db");
const { readCrashLog, clearCrashLog } = await import("./crash-log");
const { getLocalDbSession, resetLocalDbSessionForTests, firstPageFromDb } = await import("./local-db-session");

const emptySnapshot = { invoices: [], invoice_items: [], customers: [], suppliers: [], payments: [], products: [] };

describe("فشل تهيئة الـwasm", () => {
  beforeEach(() => {
    clearCrashLog();
    resetLocalDbSessionForTests();
  });

  it("الخطأ بيترمي واضح ومكتوب في سجل الأخطاء بكود wasm-init", async () => {
    await expect(loadSql()).rejects.toThrow(/local database engine could not start/);

    const log = readCrashLog();
    expect(log.length).toBeGreaterThan(0);
    expect(log.some((entry) => entry.message.startsWith("wasm-init:"))).toBe(true);
  });

  it("الجلسة بترجع null من غير ما استثناء يطلع للشاشة", async () => {
    const session = getLocalDbSession("user-wasm-fail", { snapshot: emptySnapshot });

    // مفيش throw: الشاشة بتاخد null وبتكمل بالطريقة القديمة (الذاكرة).
    const client = await session.client();
    expect(client).toBeNull();
    expect(session.current()).toBeNull();
    expect(await firstPageFromDb("user-wasm-fail")).toBeNull();
  });
});
