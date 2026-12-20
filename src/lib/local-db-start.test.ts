import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  localOnly: true,
  ready: false,
  invoices: 0,
  migrateCalls: 0,
  migrateFails: false,
  snapReads: 0,
  compared: true,
  blocked: false,
  blockedReason: "",
}));

vi.mock("./local-only", () => ({ isLocalOnly: () => state.localOnly }));

vi.mock("./local-db-flags", () => ({
  localDbReady: async () => state.ready,
  localDbBlocked: async () => state.blocked,
  markLocalDbBlocked: async (_userId: string, info: { reason: string }) => {
    state.blocked = true;
    state.blockedReason = info.reason;
  },
}));

vi.mock("./local-db-migrate", () => ({
  readDeviceSnapshot: async () => {
    state.snapReads += 1;
    return {
    invoices: Array.from({ length: state.invoices }, () => ({ id: "i" })),
    invoice_items: [],
    customers: [],
    suppliers: [],
    payments: [],
    products: [],
    };
  },
  localDbReady: async () => state.ready,
  localDbBlocked: async () => state.blocked,
  markLocalDbBlocked: async (_userId: string, info: { reason: string }) => {
    state.blocked = true;
    state.blockedReason = info.reason;
  },
  migrateToLocalDb: async () => {
    state.migrateCalls += 1;
    if (state.migrateFails) throw new Error("boom");
    return {
      built: true,
      compared: state.compared,
      backupName: "backup:pre-localdb:1",
      diffs: [],
      numbers: {},
      rows: { invoices: 1, lines: 0, parties: 0, payments: 0, products: 0 },
    };
  },
}));

import { readFileSync } from "node:fs";
import { resetLocalDbStartForTests, startLocalDbMigration } from "./local-db-start";

/**
 * الحارس: الترقية بتشتغل لوحدها مع بداية البرنامج، مرة واحدة، من غير ما توقف أي شاشة،
 * ومن غير ما تعمل أي حاجة على جهاز لسه ما نزّلش أو على شركة لسه على السيرفر.
 */
describe("بداية البرنامج: تشغيل الترقية", () => {
  beforeEach(() => {
    resetLocalDbStartForTests();
    state.localOnly = true;
    state.ready = false;
    state.invoices = 10;
    state.migrateCalls = 0;
    state.migrateFails = false;
    state.snapReads = 0;
    state.compared = true;
    state.blocked = false;
    state.blockedReason = "";
  });

  it("بتشتغل لما الجهاز عليه بيانات والشركة محلية", async () => {
    const report = await startLocalDbMigration("user-1");
    expect(state.migrateCalls).toBe(1);
    expect(report?.compared).toBe(true);
  });

  it("ما بتشتغلش على شركة لسه على السيرفر", async () => {
    state.localOnly = false;
    expect(await startLocalDbMigration("user-1")).toBeNull();
    expect(state.migrateCalls).toBe(0);
  });

  it("ما بتشتغلش تاني لو العلم موجود", async () => {
    state.ready = true;
    expect(await startLocalDbMigration("user-1")).toBeNull();
    expect(state.migrateCalls).toBe(0);
  });

  it("القاعدة جاهزة: نسخة الجهاز ما تتقراش خالص", async () => {
    state.ready = true;
    await startLocalDbMigration("user-1");
    expect(state.snapReads).toBe(0);
  });

  it("جهاز لسه ما نزّلش حاجة: مفيش بناء", async () => {
    state.invoices = 0;
    expect(await startLocalDbMigration("user-1")).toBeNull();
    expect(state.migrateCalls).toBe(0);
  });

  it("نَدَاءين في نفس اللحظة = بناء واحد", async () => {
    const [a, b] = await Promise.all([startLocalDbMigration("user-1"), startLocalDbMigration("user-1")]);
    expect(state.migrateCalls).toBe(1);
    expect(a).toBe(b);
  });

  it("لو الترقية وقعت البرنامج ما بيوقعش، والشاشات بتفضل على الطريقة القديمة", async () => {
    state.migrateFails = true;
    expect(await startLocalDbMigration("user-1")).toBeNull();
    expect(state.migrateCalls).toBe(1);
  });

  it("مقارنة فيها فرق: المحاولة بتتسجل، وما بتتكررش مع كل فتحة", async () => {
    state.compared = false;
    const first = await startLocalDbMigration("user-1");
    expect(first?.compared).toBe(false);
    expect(state.blocked).toBe(true);
    expect(state.blockedReason).toBe("diffs");
    resetLocalDbStartForTests();
    await startLocalDbMigration("user-1");
    expect(state.migrateCalls).toBe(1);
    expect(state.snapReads).toBe(1);
  });

  it("بناء وقع: المحاولة بتتسجل، وما بيعيدش البناء مع كل فتحة", async () => {
    state.migrateFails = true;
    await startLocalDbMigration("user-1");
    expect(state.blocked).toBe(true);
    expect(state.blockedReason).toBe("error");
    resetLocalDbStartForTests();
    await startLocalDbMigration("user-1");
    expect(state.migrateCalls).toBe(1);
  });

  it("جهاز جرّب وفشل: ما بيقراش نسخة الجهاز ولا بيبني تاني", async () => {
    state.blocked = true;
    expect(await startLocalDbMigration("user-1")).toBeNull();
    expect(state.snapReads).toBe(0);
    expect(state.migrateCalls).toBe(0);
  });
});

/**
 * الربط ببداية البرنامج — تأكيد نصي بس (مش تنفيذ): من غير السطر ده الترقية ما بتشتغلش أبدًا
 * على جهاز حقيقي، وكل الاختبارات اللي فوق هتعدّي وهي مش شغالة في البرنامج.
 */
describe("الربط ببداية البرنامج (نصي)", () => {
  const route = readFileSync("src/routes/_authenticated/route.tsx", "utf8");

  it("بداية البرنامج بتنادي الترقية", () => {
    expect(route).toContain('import { startLocalDbMigration } from "@/lib/local-db-start";');
    expect(route).toMatch(/void startLocalDbMigration\(user\.id\)/);
  });
});
