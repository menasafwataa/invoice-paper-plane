import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **٣٠٨ — سجل الحركة بيتكتب على الجهاز** (٢٣ ديسمبر ٢٠٢٦).
 *
 * `activity_log` على السيرفر بيتكتب بـtrigger. في الوضع المحلي مفيش سيرفر، فالسجل كان فاضل فاضي
 * والشاشة تقول «مفيش حركة» بعد ما المستخدم حفظ فاتورة. الاختبار بيسأل: بعد الحفظ، فيه سطر في السجل؟
 */
const store: Record<string, unknown[]> = {};
vi.mock("./offline-cache", () => ({
  readOfflineEntry: vi.fn(async (key: string) => store[key]),
  writeOfflineEntryOnly: vi.fn(async (_uid: string, key: string, entry: { data: unknown[] }) => {
    store[key] = entry.data;
  }),
}));
vi.mock("./auth-session", () => ({ storedUserId: () => "u1" }));

const { logActivity, describeWrite } = await import("./activity-log");

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

const settle = () => new Promise((r) => setTimeout(r, 20));

describe("سجل الحركة على الجهاز", () => {
  it("فاتورة اتحفظت ← سطر في السجل برقمها", async () => {
    logActivity("invoice", { number: "CS-12", payload: { total: 105 } });
    await settle();
    const rows = (store["activity"] ?? []) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: "invoices", action: "create", entity_label: "CS-12", actor: "u1" });
  });

  it("سند قبض ومصروف كمان بيتسجلوا", async () => {
    logActivity("payment", { number: "RC-3" });
    logActivity("expense", { name: "بنزين" });
    await settle();
    const rows = (store["activity"] ?? []) as Array<Record<string, unknown>>;
    expect(rows.map((r) => r["entity"])).toEqual(["expenses", "payments"]);
  });

  it("والحذف بيتسجل كحذف مش كإنشاء", () => {
    expect(describeWrite("payment_delete", { number: "RC-3" })).toMatchObject({ entity: "payments", action: "delete" });
  });
});
