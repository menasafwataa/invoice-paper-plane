import { describe, expect, it } from "vitest";
import { linesCoverPeriod } from "./data";
import { NEEDS_CONNECTION, NeedsConnectionError, invoiceSendProblem, isNetworkFailure } from "./offline-errors";

/**
 * The two questions every screen asks before it says anything: can the device answer this period,
 * and is this failure the connection or a real refusal from the server.
 */
describe("offline answers", () => {
  it("answers a period that starts inside the saved window", () => {
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z")).toBe(true);
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", "2026-09-01T00:00:00.000Z")).toBe(true);
  });

  it("refuses a period that starts before it, and the whole history", () => {
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(false);
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", null)).toBe(false);
  });

  it("answers everything when every line was saved", () => {
    expect(linesCoverPeriod(null, null)).toBe(true);
    expect(linesCoverPeriod(null, "2026-01-01T00:00:00.000Z")).toBe(true);
  });

  it("tells a lost connection apart from a server refusal", () => {
    expect(isNetworkFailure(new NeedsConnectionError())).toBe(true);
    expect(isNetworkFailure(new Error("Failed to fetch"))).toBe(true);
    // PostgREST refusals carry a code: they are answers, and are shown as they are.
    expect(isNetworkFailure(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(false);
    expect(isNetworkFailure(Object.assign(new Error("row-level security"), { code: "42501" }))).toBe(false);
  });

  it("has words for both", () => {
    expect(NEEDS_CONNECTION.length).toBeGreaterThan(0);
  });
});

/**
 * A refusal he can act on. Every one of these used to read «فشل الإرسال — بيحاول تاني لوحده»,
 * which named neither the invoice nor the reason, and promised a retry that could never work.
 */
describe("why an invoice did not go", () => {
  const code = (message: string, c?: string) => Object.assign(new Error(message), c ? { code: c } : {});

  it("says the account is not allowed to write the invoice", () => {
    expect(
      invoiceSendProblem(code('new row violates row-level security policy for table "invoices"', "42501")),
    ).toContain("صلاحية");
  });

  it("says the warehouse is not on the server", () => {
    expect(invoiceSendProblem(code("invalid warehouse"))).toContain("مخزن");
  });

  it("says a return without its original needs a manager", () => {
    expect(invoiceSendProblem(code("return without the original invoice needs a manager"))).toContain("مدير");
  });

  it("says the connection, not the invoice, when nothing arrived", () => {
    expect(invoiceSendProblem(new Error("Failed to fetch"))).toContain("النت");
  });

  it("keeps a company problem a sign-in, not a refusal", () => {
    expect(invoiceSendProblem(code("no company"))).toContain("شركة");
  });
});
