import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **ترحيل الطابور مقفول في بناء الرجوع** (٢٠ ديسمبر ٢٠٢٦، مينا: البرنامج بيقفل لوحده).
 *
 * الترحيل كان بيشتغل مع كل فتحة على مئات المستندات (كل واحد ببنوده) — شغل متزامن على الـmain
 * thread وقفزة ذاكرة في أسوأ لحظة. الطابور بيفضل زي ما هو، والصفوف القديمة بتتعامل زي الأول.
 */
const COMPACT = readFileSync(resolve(process.cwd(), "src/lib/local-queue-compact.ts"), "utf8");
const LAYOUT = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");

describe("ترحيل الطابور", () => {
  it("العلم مقفول", () => {
    expect(COMPACT).toContain("export const COMPACT_ON_START = false;");
  });

  it("والنداء عند الفتح محكوم بالعلم", () => {
    expect(LAYOUT).toContain("if (!COMPACT_ON_START) return undefined;");
    expect(LAYOUT.indexOf("if (!COMPACT_ON_START)")).toBeLessThan(LAYOUT.indexOf("await compactLocalQueue("));
  });

  it("والطابور لسه بيتقري زي الأول", () => {
    const pending = readFileSync(resolve(process.cwd(), "src/lib/pending.ts"), "utf8");
    expect(pending).toContain("export function pendingAsInvoices(");
  });
});
