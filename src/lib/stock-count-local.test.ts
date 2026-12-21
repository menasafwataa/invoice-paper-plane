// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import { rememberLocalProductQty, rememberLocalProductQtys } from "./local-products";
import type { Product } from "./types";

const UID = "u1";
const rows = [
  { id: "p1", name: "شاي", qty: 100 },
  { id: "p2", name: "سكر", qty: 50 },
  { id: "p3", name: "بن", qty: 10 },
] as unknown as Product[];

const seed = () =>
  writeOfflineEntry(UID, "products", { data: rows, savedAt: Date.now(), queryKey: ["products"] } as never);

describe("اعتماد الجرد على الجهاز", () => {
  beforeEach(async () => {
    localStorage.clear();
    resetOfflineCacheForTests();
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
  });

  it("الكميات المعدودة بتتكتب وتتقرا تاني، والباقي ما بيتغيّرش", async () => {
    await seed();
    const changed = await rememberLocalProductQtys(UID, new Map([["p1", 95], ["p3", 4]]));
    expect(changed).toBe(2);
    const after = await readOfflineEntry<Product[]>("products", UID);
    expect(after?.find((p) => p.id === "p1")?.qty).toBe(95);
    expect(after?.find((p) => p.id === "p3")?.qty).toBe(4);
    expect(after?.find((p) => p.id === "p2")?.qty).toBe(50);
  });

  it("الصنف اللي كميته زي ما هي ما بيتكتبش", async () => {
    await seed();
    expect(await rememberLocalProductQtys(UID, new Map([["p1", 100]]))).toBe(0);
  });

  it("القايمة مش على الجهاز: بيرمي، مش بيقول تم", async () => {
    await expect(rememberLocalProductQtys(UID, new Map([["p1", 95]]))).rejects.toThrow();
  });

  it("الصنف مش في القايمة: بيرمي", async () => {
    await seed();
    await expect(rememberLocalProductQtys(UID, new Map([["nope", 95]]))).rejects.toThrow();
  });

  it("من غير مستخدم: بيرمي", async () => {
    await expect(rememberLocalProductQty("", "p1", 95)).rejects.toThrow();
  });

  it("قايمة كبيرة: القراءة والكتابة مرة واحدة، مش صنف صنف", async () => {
    const many = Array.from({ length: 390 }, (_, i) => ({ id: `x${i}`, name: `صنف ${i}`, qty: 10 })) as unknown as Product[];
    await writeOfflineEntry(UID, "products", { data: many, savedAt: Date.now(), queryKey: ["products"] } as never);
    const counts = new Map(Array.from({ length: 9 }, (_, i) => [`x${i}`, 3 + i * 2] as const));
    const started = performance.now();
    const changed = await rememberLocalProductQtys(UID, counts);
    const took = performance.now() - started;
    expect(changed).toBe(9);
    expect(took).toBeLessThan(1_000);
    const after = await readOfflineEntry<Product[]>("products", UID);
    expect(after?.filter((p) => Number(p.qty) !== 10).length).toBe(9);
  });
});

describe("مسار الاعتماد في الشاشة (نصي)", () => {
  const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/inventory.tsx"), "utf8");

  it("الحفظ في try/finally: الزرار بيفك في كل الحالات", () => {
    expect(src).toContain("} finally {\n      setSaving(false);\n    }");
  });

  const body = src.split("\n").filter((l) => !/^\s*import\b/.test(l)).join("\n");

  it("مفيش كتابة على قايمة الأصناف جوه onChange أو مع كل ضغطة", () => {
    const handlers = body.split("onChange").slice(1);
    expect(handlers.length).toBeGreaterThan(0);
    for (const h of handlers) {
      expect(h.slice(0, 400)).not.toContain("rememberLocalProductQtys");
    }
  });

  it("كتابة واحدة لقايمة الأصناف عند الاعتماد بمهلة ٢٠ ثانية", () => {
    const loose = body.match(/rememberLocalProductQtysLoose\(/g) ?? [];
    const strict = body.match(/\brememberLocalProductQtys\(/g) ?? [];
    expect(loose.length).toBe(1);
    expect(strict.length).toBe(1);
    const i = body.indexOf("rememberLocalProductQtysLoose(");
    const window = body.slice(i, i + 400);
    expect(window).toContain("new Map(changes.map");
    expect(window).toContain("20_000");
    expect(window).not.toContain("8_000");
  });
});
