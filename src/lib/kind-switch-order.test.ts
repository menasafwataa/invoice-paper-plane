import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * The نقدي/آجل switch used to be attempted last, after the invoice row was already written, and its
 * failure was swallowed. A save then "succeeded" while the type stayed as it was: a cash invoice kept
 * the old due date, or a credit invoice kept the old paid amount. These tests pin the ordering that
 * replaced it: the type is changed first, and a refusal stops the save with an error the screen shows.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

function updateInvoiceBody(): string {
  const src = read("src/lib/data.ts");
  const start = src.indexOf("export async function updateInvoice(");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\nexport ", start + 10);
  return src.slice(start, end === -1 ? undefined : end);
}

describe("updateInvoice changes the type before it writes the invoice", () => {
  it("calls setInvoiceKind before the update_invoice RPC", () => {
    const body = updateInvoiceBody();
    const switchAt = body.indexOf("setInvoiceKind(");
    // البادئة مش الاسم الكامل: الكتابة بقت عن طريق `update_invoice_v2` (بوابة نسخة قبل `update_invoice`).
    const rpcAt = body.indexOf('rpc("update_invoice');
    expect(switchAt).toBeGreaterThan(-1);
    expect(rpcAt).toBeGreaterThan(-1);
    expect(switchAt).toBeLessThan(rpcAt);
  });

  it("does not swallow a failed switch", () => {
    const body = updateInvoiceBody();
    expect(body).not.toContain("kind_change_failed");
    expect(body).toContain("KindSwitchError");
    // The only path that lets a failure through untouched is a dropped connection, which queues.
    expect(body).toMatch(/isNetworkFailure\(e\)\) throw e/);
  });

  it("still sends the invoice total with the switch, so a paid amount follows the new type", () => {
    const body = updateInvoiceBody();
    expect(body).toMatch(/setInvoiceKind\(\s*id,\s*wanted as "cash_sale" \| "credit_sale",\s*total,?\s*\)/);
    // ...and the total it sends is the edit's own, falling back to the invoice's current total.
    expect(body).toContain('invoice.total ?? ');
  });

  it("shows the failure on the invoice screen instead of reporting a save", () => {
    const screen = read("src/routes/_authenticated/new-invoice.tsx");
    expect(stripComments(screen)).not.toContain("kind_change_failed");
    const at = screen.indexOf("instanceof KindSwitchError");
    expect(at).toBeGreaterThan(-1);
    const after = screen.slice(at, at + 400);
    expect(after).toContain("toast.error(");
    expect(after).toContain("return;");
  });
});
