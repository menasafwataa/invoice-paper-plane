// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests, writeOfflineEntry, writeOfflineEntryOnly } from "./offline-cache";

const within = async <T,>(p: Promise<T>, ms: number): Promise<T | "timeout"> =>
  Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);

describe("كتابة صف على جهاز من غير IndexedDB", () => {
  beforeEach(() => {
    localStorage.clear();
    resetOfflineCacheForTests();
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: "u1" } }));
  });

  it("writeOfflineEntryOnly بتحفظ الصف وبترجع", async () => {
    expect(typeof indexedDB).toBe("undefined");
    const done = await within(
      writeOfflineEntryOnly("u1", "invoice:1", { data: { id: "1" }, savedAt: Date.now() } as never),
      2_000,
    );
    expect(done).not.toBe("timeout");
    expect((await readOfflineEntry<{ id: string }>("invoice:1", "u1"))?.id).toBe("1");
  });

  it("writeOfflineEntry بتحفظ الصف وبترجع، وما بتلفّش على نفسها", async () => {
    const done = await within(
      writeOfflineEntry("u1", "invoice:2", { data: { id: "2" }, savedAt: Date.now() } as never),
      2_000,
    );
    expect(done).not.toBe("timeout");
    expect((await readOfflineEntry<{ id: string }>("invoice:2", "u1"))?.id).toBe("2");
  });

  it("كتابة عشرة صفوف ورا بعض ما بتتراكمش", async () => {
    for (let i = 0; i < 10; i += 1) {
      await writeOfflineEntryOnly("u1", `invoice:${i}`, { data: { id: String(i) }, savedAt: Date.now() } as never);
    }
    const all = await Promise.all(
      Array.from({ length: 10 }, (_, i) => readOfflineEntry<{ id: string }>(`invoice:${i}`, "u1")),
    );
    expect(all.map((e) => e?.id)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  });
});
