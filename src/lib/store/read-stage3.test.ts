/**
 * **المرحلة ٣ — القراءة، مش موصولة** (٢٨ ديسمبر ٢٠٢٦): الدالة بترجّع `undefined` لأي اسم مش من
 * الجداول المهاجرة، فما بتغيّرش سلوك أي شاشة. والافتراضي في `readDual` هو القديم.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDual, readEntryFromStore } from "./read";

describe("قراءة المرحلة ٣", () => {
  it("اسم مش مهاجر بيرجّع undefined", async () => {
    expect(await readEntryFromStore("settings:owner")).toBeUndefined();
    expect(await readEntryFromStore("anything")).toBeUndefined();
  });

  it("الافتراضي في readDual هو القديم", async () => {
    const out = await readDual("invoices", async () => ["legacy"]);
    expect(out).toEqual(["legacy"]);
  });

  it("ومفيش شاشة موصولة بيها لسه", () => {
    const routes = readFileSync(join(process.cwd(), "src/lib/store/read.ts"), "utf8");
    expect(routes).toContain("مش موصّل");
    const cache = readFileSync(join(process.cwd(), "src/lib/offline-cache.ts"), "utf8");
    expect(cache).not.toContain("readEntryFromStore");
  });
});
