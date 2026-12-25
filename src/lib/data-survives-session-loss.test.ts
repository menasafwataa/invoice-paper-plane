import { beforeEach, describe, expect, it } from "vitest";
import { forgetStoredSession, storedUserId } from "./auth-session";
import { offlineStorageKey, readOfflineEntry, resetOfflineCacheForTests, serializeSnapshot } from "./offline-cache";

/**
 * **ضياع الجلسة مش ضياع بيانات** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307: «لسه مفيش حساب على الجهاز ده» بعد ما
 * كان فيه شركة وبيانات).
 *
 * اللي المستخدم بيشوفه «البرنامج مسح كل حاجة» ممكن يكون جلسة اتشالت — والبيانات كلها لسه على الجهاز
 * تحت نفس معرّف المستخدم. التست ده بيثبّت الفرق: `forgetStoredSession` بتشيل الجلسة وبس، والقوايم
 * المحفوظة بتفضل مقروءة بالكامل. لو ده كسر يوم، ده إعلان ضياع بيانات حقيقي.
 */
const USER = "u-session-loss";

const invoice = {
  id: "inv-1",
  number: "00001",
  invoice_type: "cash_sale",
  party_id: "c1",
  party_name: "عميل",
  subtotal: 100,
  discount: 0,
  total: 100,
  paid_amount: 100,
  notes: null,
  created_at: "2026-12-24T10:00:00Z",
};

beforeEach(() => {
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("جلسة اتشالت والبيانات لسه", () => {
  it("القوايم المحفوظة بتفضل مقروءة بعد ما الجلسة تتمسح", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: [invoice], savedAt: 1 } } as never),
    );
    resetOfflineCacheForTests();
    localStorage.setItem("sb-local-auth-token", JSON.stringify({ user: { id: USER } }));
    expect(storedUserId()).toBe(USER);

    forgetStoredSession();

    expect(storedUserId()).toBeNull();
    const rows = await readOfflineEntry<typeof invoice[]>("invoices", USER);
    expect(rows).toHaveLength(1);
    expect(rows![0]!.id).toBe("inv-1");
  });

  it("والفاتورة نفسها بتتقرا بالمعرّف بعد مسح الجلسة", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: [invoice], savedAt: 1 } } as never),
    );
    resetOfflineCacheForTests();
    forgetStoredSession();
    const rows = await readOfflineEntry<typeof invoice[]>("invoices", USER);
    expect(rows?.find((r) => r.id === "inv-1")?.total).toBe(100);
  });
});
