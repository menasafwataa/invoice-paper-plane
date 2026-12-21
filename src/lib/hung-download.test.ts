import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * P57: a download that hangs must not look like a download that finished.
 *
 * The invoices and the vouchers are read with **no deadline** on purpose — a short deadline on a
 * slow link left the phone holding a list that stopped halfway, and a short list is a wrong balance.
 * The cost of that choice is a link that reports itself up and carries nothing: the read waits for
 * ever, the figures behind it never settle, and the screen says nothing.
 *
 * Three things have to be true in that state, and these tests pin them:
 *  1. he can see that it is still going;
 *  2. he has a way out — a retry, not a wait without end;
 *  3. what is not on the phone yet is never presented as the whole book.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("a read with no deadline still cannot wait for ever", () => {
  const cache = read("src/lib/offline-cache.ts");

  it("has a stall window on the attempt, and it is a window and not a deadline on the list", () => {
    expect(cache).toContain("export const NO_DEADLINE_STALL_MS = DOWNLOAD_WAIT_MS;");
    // The attempt is abandoned and its request cancelled; the pages that arrived stay saved and the
    // next attempt resumes from them.
    expect(cache).toContain("withDeadlineAbort(fn, NO_DEADLINE_STALL_MS, controller, true)");
  });

  it("the old «wait for the whole answer» race is gone", () => {
    expect(stripComments(cache)).not.toContain("await Promise.race([fn(controller.signal) as Promise<T | null>, down.promise]);");
  });

  it("the invoice list is still read with no deadline — the fix is not a short deadline", () => {
    // NO_DEADLINE is what keeps a slow link from saving a short list as a complete one. The stall
    // window is on top of it, not instead of it.
    const data = read("src/lib/data.ts");
    expect(data).toContain("const rows = await fetchAllRowsResumable<Invoice>(");
    expect(data).toMatch(/markListComplete\("invoices", rows\.length\);/);
    const at = data.indexOf("export const invoicesQuery = ");
    const body = data.slice(at, data.indexOf("\nexport ", at + 10));
    expect(body).toContain("NO_DEADLINE");
  });
});

describe("«البيانات لسه مش على الموبايل» stays up while the download runs", () => {
  it("a list with nothing saved is marked not-on-the-phone when the read starts", () => {
    const cache = read("src/lib/offline-cache.ts");
    expect(cache).toContain("if (empty !== undefined && !earlyCopy) markNotLoaded(key);");
    // ...and it comes down on a real answer and when a saved copy is served instead.
    expect(cache).toContain("clearNotLoaded(key);");
  });
});

describe("the invoices screen does not print the rows it has as the whole book", () => {
  const screen = read("src/routes/_authenticated/invoices.tsx");

  it("while the history is still coming it says so instead of a net-sales total", () => {
    expect(screen).toContain('لسه بتنزّل باقي القايمة — {n} فاتورة على الموبايل لحد دلوقتي.');
    // The totals are only printed once the history is in hand.
    const line = screen.slice(
      screen.indexOf("{!notLoaded && firstPage !== undefined && ("),
      screen.indexOf("{showFilters && ("),
    );
    expect(line).toContain('allInvoices === undefined && onlineNow');
    expect(line).toContain('{t("{n} فاتورة — صافي البيع {v}"');
  });

  it("and it offers a retry there, on the history read itself", () => {
    expect(screen).toContain("const fullHistory = useQuery({ ...invoicesQuery(), enabled: fullReady });");
    expect(screen).toContain("onClick={() => void fullHistory.refetch()}");
    expect(screen).toContain('{t("جرّب تاني")}');
  });
});

describe("a screen waiting on the download is never silent", () => {
  const pending = read("src/components/app/PendingScreen.tsx");

  it("the skeleton of a phone that worked before gets the quiet line and a retry", () => {
    // ٢٠ ديسمبر ٢٠٢٦: الشاشة الكاملة اللي بتمنع الدخول اتشالت (أول فتح كان بيقف ٣ دقايق على التنزيل)،
    // فالهيكل العظمي بقى الحالة الوحيدة — ولسه فيه السطر الهادي وزرار المحاولة بعد ٧ ثواني.
    expect(stripComments(pending)).not.toContain("if (workedBefore) {");
    expect(pending).toContain('aria-busy="true"');
    expect(pending).toContain("waited &&");
    expect(pending).toContain("2000");
    expect(pending).toContain('{t("إعادة المحاولة")}');
    expect(pending).toContain("void router.invalidate()");
  });

  it("the first-install screen keeps its own line and retry", () => {
    expect(pending).toContain('t("النت بطيء — لسه بنحاول.")');
    expect(pending).toContain('t("مفيش نت — لسه بنحاول.")');
  });
});

describe("a retry replaces the hung attempt instead of queueing behind it", () => {
  it("a second read for the same list cancels the first when it is not a download", () => {
    // This is what makes «جرّب تاني» work: the stuck request is dropped and a fresh one starts,
    // resuming from the pages already saved.
    const cache = read("src/lib/offline-cache.ts");
    expect(cache).toContain("if (!downloadMode) liveAttempts.get(key)?.abort();");
  });
});
