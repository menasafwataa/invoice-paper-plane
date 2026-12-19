import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * التنقل ما يقراش النسخة كلها من جديد لو مفيش جديد (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا طلب التنقل أقل من ثانية. القياس على ٣٨ ألف فاتورة (بنش `nav-speed.bench.test.ts`):
 * قراءة الميرور **٧٧ مللي** وقراءة قايمة الفواتير **٤٩ مللي** في كل نداء — مش لأن الـparse
 * غلط، لأن كل نداء كان بيقرا النص/السجل الكبير من التخزين تاني، حتى لو الشاشة عايزة سطر واحد
 * أو مفيش أي حاجة اتغيّرت.
 *
 * الحارس بيمسك القراءة نفسها: بعد قراءة واحدة ناجحة، النداء اللي بعده بنفس الحالة **مايلمسش**
 * سجل الميرور ولا سجل القايمة من التخزين. لو رجع حد يشيل البطاقة الصغيرة أو بصمة الكتابة،
 * الاختبار ده بيفشل.
 */
vi.mock("./scope", () => ({ cacheScope: () => "company-1" }));

const UID = "u-warm";
const VERSION = "ocache-v2";

type Get = (key: unknown) => unknown;
let gets: unknown[] = [];
const originalGet = IDBObjectStore.prototype.get;
beforeEach(() => {
  gets = [];
  IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: unknown) {
    gets.push(key);
    return originalGet.call(this, key as IDBValidKey) as unknown as IDBRequest;
  } as unknown as typeof IDBObjectStore.prototype.get;
});
afterEach(() => {
  IDBObjectStore.prototype.get = originalGet;
});

const row = (i: number) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  number: String(1000 + i),
  total: 1200,
  created_at: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString(),
  invoice_items: [
    { id: `22222222-0000-4000-8000-${String(i).padStart(12, "0")}`, product_id: "p1", qty: 1, price: 1200, total: 1200 },
  ],
});

const seed = () => {
  localStorage.setItem(`${VERSION}:epoch:${UID}`, "epoch-1");
  localStorage.setItem(`${VERSION}:lines-nonce:${UID}`, "nonce-1");
  localStorage.setItem(
    "sb-ocache-auth-token",
    JSON.stringify({ user: { id: UID }, access_token: "t", refresh_token: "r", expires_at: 9e9 }),
  );
};

const linesKeys = () => (k: unknown) => typeof k === "string" && k.includes(":lines:");
const entryKeys = () => (k: unknown) => typeof k === "string" && !k.includes("rev") && !k.includes(":lines");

describe("النداء التاني ما بيقراش النسخة الكبيرة تاني", () => {
  it("الميرور: قراءة ساخنة من غير أي قراءة لأجزاء الميرور", async () => {
    seed();
    vi.resetModules();
    const m = (await import("./offline-cache")) as typeof import("./offline-cache");
    const rows = Array.from({ length: 50 }, (_, i) => row(i));
    await m.writeLinesMirror(UID, rows as never, null);

    // إعادة تحميل: الكاش في الذاكرة ضاع، فأول قراءة بتحتاج النص.
    vi.resetModules();
    const after = (await import("./offline-cache")) as typeof import("./offline-cache");
    const cold = await after.readLinesMirror(UID);
    expect(cold?.rows.length).toBe(50);

    gets = [];
    const warm = await after.readLinesMirror(UID);
    expect(warm).toBe(cold);
    expect(gets.filter(linesKeys())).toEqual([]);
  });

  it("الميرور: نسخة جديدة بتوصل في النداء اللي بعد الكتابة", async () => {
    seed();
    vi.resetModules();
    const m = (await import("./offline-cache")) as typeof import("./offline-cache");
    await m.writeLinesMirror(UID, Array.from({ length: 3 }, (_, i) => row(i)) as never, null);
    expect((await m.readLinesMirror(UID))?.rows.length).toBe(3);

    await m.writeLinesMirror(UID, Array.from({ length: 7 }, (_, i) => row(i)) as never, null);
    expect((await m.readLinesMirror(UID))?.rows.length).toBe(7);
  });

  it("الميرور: نسخة شركة تانية ما بتتخدمش من الكاش", async () => {
    seed();
    vi.resetModules();
    const m = (await import("./offline-cache")) as typeof import("./offline-cache");
    await m.writeLinesMirror(UID, Array.from({ length: 3 }, (_, i) => row(i)) as never, null);
    expect((await m.readLinesMirror(UID))?.rows.length).toBe(3);
    // الشركة اتغيّرت: الكاش اللي في الذاكرة بتاع شركة تانية.
    localStorage.setItem(`${VERSION}:epoch:${UID}`, "epoch-2");
    expect(await m.readLinesMirror(UID)).toBeUndefined();
  });

  it("قايمة الفواتير: قراءة ساخنة من غير قراءة سجل القايمة", async () => {
    seed();
    vi.resetModules();
    const m = (await import("./offline-cache")) as typeof import("./offline-cache");
    await m.writeOfflineEntry(UID, "invoices", { data: [{ id: "i1" }, { id: "i2" }], savedAt: 1 });

    vi.resetModules();
    const after = (await import("./offline-cache")) as typeof import("./offline-cache");
    const cold = await after.readOfflineEntry<{ id: string }[]>("invoices", UID);
    expect(cold?.length).toBe(2);

    gets = [];
    const warm = await after.readOfflineEntry<{ id: string }[]>("invoices", UID);
    expect(warm).toBe(cold);
    expect(gets.filter(entryKeys())).toEqual([]);
  });

  it("قايمة الفواتير: الكتابة بتظهر في القراءة اللي بعدها", async () => {
    seed();
    vi.resetModules();
    const m = (await import("./offline-cache")) as typeof import("./offline-cache");
    await m.writeOfflineEntry(UID, "invoices", { data: [{ id: "i1" }], savedAt: 1 });
    expect((await m.readOfflineEntry<{ id: string }[]>("invoices", UID))?.length).toBe(1);

    await m.writeOfflineEntry(UID, "invoices", { data: [{ id: "i1" }, { id: "i2" }, { id: "i3" }], savedAt: 2 });
    expect((await m.readOfflineEntry<{ id: string }[]>("invoices", UID))?.length).toBe(3);
  });
});
