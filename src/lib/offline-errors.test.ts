import { describe, expect, it } from "vitest";
import { linesCoverPeriod } from "./data";
import {
  NEEDS_CONNECTION,
  NeedsConnectionError,
  invoiceSendProblem,
  isCancellation,
  isNetworkFailure,
} from "./offline-errors";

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

  it("a refusal that says «refused» is an answer, not a dropped link", () => {
    // «refused» وقعت في لستة كلمات الشبكة عشان `net::ERR_CONNECTION_REFUSED`، والكلمة لوحدها
    // خلت أي رفض من السيرفر فيها يتقري انقطاع: الطابور يعدّه «مستني»، ما يعدّش رفض، وعمره ما
    // يوصل لـ«مرفوض» — المستند يفضل بيتبعت كل دورة للأبد (١٧ ديسمبر ٢٠٢٦).
    expect(isNetworkFailure(new Error("refused"))).toBe(false);
    expect(isNetworkFailure(new Error("insert refused by policy"))).toBe(false);
    // أشكال الانقطاع الحقيقية لسه انقطاع.
    expect(isNetworkFailure(new TypeError("net::ERR_CONNECTION_REFUSED"))).toBe(true);
    expect(isNetworkFailure(new Error("connect ECONNREFUSED 127.0.0.1:5432"))).toBe(true);
  });

  it("has words for both", () => {
    expect(NEEDS_CONNECTION.length).toBeGreaterThan(0);
  });

  /**
   * A phone on Wi-Fi with no internet says `onLine: true` and fails with
   * `AbortError("connection lost")`, which carries `code = 20` for legacy reasons. The message
   * check in `isCancellation` lets it through as «not a cancellation», then the `!err.code` guard
   * read that 20 as a PostgREST code and answered «not the network» — the one answer that is
   * forbidden, because the screen then shows «حدث خطأ» instead of the copy saved on the device.
   */
  it("counts a lost connection as the network even while the phone says it is online", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const setOnline = (value: boolean) => {
      const nav = (globalThis as { navigator?: object }).navigator ?? {};
      Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });
      Object.defineProperty(nav, "onLine", { value, configurable: true });
    };
    try {
      setOnline(true);
      const lost = new DOMException("connection lost", "AbortError");
      expect(isCancellation(lost)).toBe(false);
      expect(isNetworkFailure(lost)).toBe(true);
      expect(isNetworkFailure(new DOMException("The network connection was lost.", "AbortError"))).toBe(
        true,
      );
      expect(isNetworkFailure(new DOMException("Network connection aborted", "AbortError"))).toBe(true);
      // A cancellation the app made itself is still a cancellation, and not the network.
      const cancelled = new DOMException("The operation was aborted.", "AbortError");
      expect(isCancellation(cancelled)).toBe(true);
      expect(isNetworkFailure(cancelled)).toBe(false);
      // A PostgREST refusal keeps its code, so it is still an answer and not the network.
      expect(isNetworkFailure(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
      else delete (globalThis as { navigator?: object }).navigator;
    }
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

  /**
   * «connection lost» was in none of the four hand-written word lists in the app, so a save the
   * link dropped read as «فشل الإرسال» and a restore the link dropped read as «سبب غير معروف».
   */
  it("says the connection for a lost link, and only for a lost link", () => {
    expect(invoiceSendProblem(new Error("connection lost"))).toContain("النت");
    expect(invoiceSendProblem(new DOMException("connection lost", "AbortError"))).toContain("النت");
    expect(invoiceSendProblem(new Error("socket reset by peer"))).toContain("النت");
    expect(invoiceSendProblem(Object.assign(new Error("duplicate key"), { code: "23505" }))).toContain(
      "متسجلة",
    );
    expect(invoiceSendProblem(new Error("boom"))).not.toContain("النت");
  });

  it("keeps a company problem a sign-in, not a refusal", () => {
    expect(invoiceSendProblem(code("no company"))).toContain("شركة");
  });
});
