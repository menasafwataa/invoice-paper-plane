import { describe, expect, it, vi } from "vitest";

/**
 * **المعاملة اللي بتتقفل بعد نجاح الطلب مش «نجحت»** (٢٢ ديسمبر ٢٠٢٦).
 *
 * `tx()` كانت بتحل الوعد من `req.onsuccess`؛ والطلب بينجح قبل ما المعاملة تتعهد على القرص. معاملة
 * بتتقفل بعد كده كانت بترجّع نتيجة نجاح ⇒ النسخة تتقال محفوظة وهي مش موجودة ⇒ محو الحساب يمسح
 * اللي مالوش نسخة.
 *
 * الاختبار بيحاكي IndexedDB: الطلب بينجح، وبعدها المعاملة بتتقفل (`onabort`) — والوعد لازم يرفض.
 */

class FakeRequest<T> {
  result!: T;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

let abortAfterSuccess = false;

function fakeIndexedDb() {
  const store = new Map<string, unknown>();
  const db = {
    close: () => undefined,
    objectStoreNames: { contains: () => true },
    createObjectStore: () => undefined,
    transaction: () => {
      const t: {
        objectStore: () => {
          getAll: () => FakeRequest<unknown[]>;
          put: () => FakeRequest<unknown>;
        };
        oncomplete: (() => void) | null;
        onabort: (() => void) | null;
        onerror: (() => void) | null;
        error: Error | null;
      } = {
        objectStore: () => ({
          getAll: () => {
            const req = new FakeRequest<unknown[]>();
            setTimeout(() => {
              req.result = [...store.values()];
              req.onsuccess?.();
              if (abortAfterSuccess) {
                t.error = new Error("quota exceeded");
                t.onabort?.();
              } else {
                t.oncomplete?.();
              }
            }, 0);
            return req;
          },
          put: () => new FakeRequest<unknown>(),
        }),
        oncomplete: null,
        onabort: null,
        onerror: null,
        error: null,
      };
      return t;
    },
  };
  return {
    open: () => {
      const req = new FakeRequest<typeof db>();
      setTimeout(() => {
        req.result = db;
        req.onsuccess?.();
      }, 0);
      return Object.assign(req, { onupgradeneeded: null });
    },
  };
}

describe("حفظ النسخة على الجهاز", () => {
  it("معاملة اتقفلت بعد نجاح الطلب = فشل، مش حفظ", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDb());
    abortAfterSuccess = true;
    const { listLocalBackups } = await import("./backup");
    await expect(listLocalBackups()).rejects.toThrow();
    vi.unstubAllGlobals();
  }, 30_000);

  it("معاملة خلصت بسلام = بترجع النتيجة", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDb());
    abortAfterSuccess = false;
    const { listLocalBackups } = await import("./backup");
    await expect(listLocalBackups()).resolves.toEqual([]);
    vi.unstubAllGlobals();
  }, 30_000);
});
