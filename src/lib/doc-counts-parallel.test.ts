import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * **`doc_counts` ما تفشلش بسبب السقف المشترك** (١٩ ديسمبر ٢٠٢٦): العدّان (`invoices` و`payments`)
 * كانوا بيتنفّذوا **واحد ورا التاني** جوه `withOfflineFallback` بسقف واحد (`FIGURE_WAIT_MS`). العدّ
 * الأول لو خد السقف كله، التاني بيطلع من غير وقت والخطوة تتسجّل فاشلة كل مرة.
 */
const src = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");

describe("عدّ المستندات", () => {
  it("العدّين بيتنفّذوا بالتوازي", () => {
    expect(src).toContain('await Promise.all([countOf("invoices"), countOf("payments")])');
  });

  it("مفيش رجوع للتنفيذ التسلسلي", () => {
    expect(stripComments(src)).not.toContain('{ invoices: await countOf("invoices"), payments: await countOf("payments") }');
  });
});
