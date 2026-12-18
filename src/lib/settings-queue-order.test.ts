import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: Array<Record<string, unknown>> = [];
vi.mock("@/lib/data", () => ({ saveSettings: async (p: Record<string, unknown>) => { calls.push(p); } }));

import { queueSettings, flushSettings, readPendingSettings } from "./settings-sync";

const store = new Map<string, string>();
beforeEach(() => {
  calls.length = 0;
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe("طابور الإعدادات", () => {
  it("حفظين بسرعة: الأحدث يفضل في الطابور لو الأقدم وصل بعده", async () => {
    queueSettings("u1", { store_name: "قديم" });
    queueSettings("u1", { store_name: "جديد" });
    // الإرسال الأول بياخد نسخة القيمة اللي وقتها (قديم)، وبعدين الأحدث يتبعت.
    await flushSettings("u1");
    await flushSettings("u1");
    expect(calls.map((c) => c["store_name"])).toEqual(["جديد"]);
    expect(readPendingSettings("u1")).toBeNull();
  });
});
