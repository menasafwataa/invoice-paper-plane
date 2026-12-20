// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock("./offline-cache", () => ({
  readOfflineEntry: async (key: string) => store.get(key),
  writeOfflineEntry: async (_userId: string, key: string, entry: { data: unknown }) => {
    store.set(key, entry.data);
  },
}));

import { LOCAL_DB_BLOCKED_KEY, localDbBlocked, localDbReady, markLocalDbBlocked } from "./local-db-flags";

describe("محاولة واحدة للترقية على الجهاز", () => {
  beforeEach(() => {
    store.clear();
  });

  it("الفشل بيتسجل في مفتاح لوحده، وما بيتقريش كأنه نجاح", async () => {
    expect(await localDbBlocked("user-1")).toBe(false);
    expect(await localDbReady("user-1")).toBe(false);
    await markLocalDbBlocked("user-1", { reason: "diffs", diffs: 3 });
    expect(await localDbBlocked("user-1")).toBe(true);
    expect(await localDbReady("user-1")).toBe(false);
    expect(store.get(LOCAL_DB_BLOCKED_KEY)).toMatchObject({ version: 1, reason: "diffs", diffs: 3 });
  });

  it("الخطأ كمان بيتسجل، والعلامة بتفضل", async () => {
    await markLocalDbBlocked("user-1", { reason: "error" });
    expect(await localDbBlocked("user-1")).toBe(true);
    expect(await localDbBlocked("user-1")).toBe(true);
  });

  it("من غير مستخدم ما بيتكتبش حاجة", async () => {
    await markLocalDbBlocked("", { reason: "error" });
    expect(store.size).toBe(0);
  });
});
