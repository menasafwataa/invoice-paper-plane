import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergePartyInvoices } from "./data";

/**
 * **كشف الطرف كان بيقرا ١٥ فاتورة من ١٦٤** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على كشف شنودة ادور):
 * `party_invoices:<id>` بتتكتب من الصفوف اللي اتحفظت على الجهاز بس، والقراءة بترجّعها قبل السيرفر.
 * القاعدة: رد السيرفر + نسخة الجهاز العامة، بلا تكرار بالـid — نفس اللي `partyPaymentsQuery` بتعمله.
 */
const inv = (id: string, party_id: string, total = 100) => ({ id, party_id, total }) as never;

describe("كشف الطرف: نسخة الجهاز بتتضم لرد السيرفر", () => {
  it("١٤٩ من السيرفر + ١٥ على الجهاز = ١٦٤ (مش ١٥)", () => {
    const server = Array.from({ length: 149 }, (_, i) => inv(`s${i}`, "p1"));
    const local = Array.from({ length: 15 }, (_, i) => inv(`l${i}`, "p1"));
    expect(mergePartyInvoices(server, local, "p1")).toHaveLength(164);
  });

  it("فاتورة على الجهاز مش في رد السيرفر بتتضم", () => {
    const out = mergePartyInvoices([inv("a", "p1")], [inv("b", "p1")], "p1");
    expect(out.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("مفيش تكرار بنفس الـid", () => {
    const out = mergePartyInvoices([inv("a", "p1")], [inv("a", "p1"), inv("b", "p1")], "p1");
    expect(out.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("صفوف طرف تاني ما تدخلش من الناحيتين", () => {
    const out = mergePartyInvoices([inv("a", "p1"), inv("x", "p2")], [inv("y", "p2")], "p1");
    expect(out.map((r) => r.id)).toEqual(["a"]);
  });

  it("قوايم فاضية أو مش موجودة ما تكسرش", () => {
    expect(mergePartyInvoices(null, null, "p1")).toEqual([]);
    expect(mergePartyInvoices(undefined, [], "p1")).toEqual([]);
  });

  it("فلترة المندوب بتحصل بعد الدمج في partyInvoicesQuery", () => {
    const src = readFileSync(new URL("./data.ts", import.meta.url), "utf8");
    const start = src.indexOf("export const partyInvoicesQuery");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf("staleTime", start));
    const mergeAt = body.indexOf("mergePartyInvoices(");
    const repAt = body.indexOf("filterRowsForRep(");
    expect(mergeAt).toBeGreaterThan(-1);
    expect(repAt).toBeGreaterThan(-1);
    expect(mergeAt).toBeLessThan(repAt);
  });
});
