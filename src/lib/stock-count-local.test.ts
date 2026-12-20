// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import { rememberLocalProductQty } from "./local-products";
import type { Product } from "./types";

const UID = "u1";
const rows = [
  { id: "p1", name: "شاي", qty: 100 },
  { id: "p2", name: "سكر", qty: 50 },
] as unknown as Product[];

describe("اعتماد الجرد على الجهاز", () => {
  beforeEach(async () => {
    localStorage.clear();
    resetOfflineCacheForTests();
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
  });

  it("الكمية المعدودة بتتكتب في قايمة الأصناف على الجهاز، والقراءة بعدها بترجعها", async () => {
    await writeOfflineEntry(UID, "products", { data: rows, savedAt: Date.now(), queryKey: ["products"] } as never);
    await rememberLocalProductQty(UID, "p1", 95);
    const after = await readOfflineEntry<Product[]>("products", UID);
    expect(after?.find((p) => p.id === "p1")?.qty).toBe(95);
    expect(after?.find((p) => p.id === "p2")?.qty).toBe(50);
  });

  it("القايمة مش على الجهاز: بيرمي، مش بيقول تم", async () => {
    await expect(rememberLocalProductQty(UID, "p1", 95)).rejects.toThrow();
  });

  it("الصنف مش في القايمة: بيرمي", async () => {
    await writeOfflineEntry(UID, "products", { data: rows, savedAt: Date.now(), queryKey: ["products"] } as never);
    await expect(rememberLocalProductQty(UID, "nope", 95)).rejects.toThrow();
  });

  it("من غير مستخدم: بيرمي", async () => {
    await expect(rememberLocalProductQty("", "p1", 95)).rejects.toThrow();
  });
});

describe("الربط بمسار الاعتماد (نصي)", () => {
  it("الحفظ المحلي بينادي الكتابة على قايمة الأصناف", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/write-queue.ts"), "utf8");
    expect(src).toContain('import { rememberLocalProductQty } from "./local-products";');
    expect(src).toContain("await rememberLocalProductQty(uidLocal, w.args.id, w.args.qty);");
  });
});
