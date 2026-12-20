import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";
import {
  DOWNLOAD_CAP_BYTES,
  downloadBudgetLeft,
  downloadBytesUsed,
  noteDownloadBytes,
  overDownloadCap,
  resetDownloadBudget,
} from "./download-stats";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const WARMUP = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

describe("سقف العشرين ميجا", () => {
  beforeEach(() => resetDownloadBudget());

  it("بيعدّ البايتات اللي نزلت وبيقف عند السقف", () => {
    expect(DOWNLOAD_CAP_BYTES).toBe(20 * 1024 * 1024);
    noteDownloadBytes(5 * 1024 * 1024);
    expect(downloadBytesUsed()).toBe(5 * 1024 * 1024);
    expect(overDownloadCap()).toBe(false);
    expect(downloadBudgetLeft()).toBe(15 * 1024 * 1024);
    noteDownloadBytes(15 * 1024 * 1024);
    expect(overDownloadCap()).toBe(true);
    expect(downloadBudgetLeft()).toBe(0);
  });

  it("بيسيب قيمة غلط ما تفسدش العدّ", () => {
    noteDownloadBytes(-5);
    noteDownloadBytes(Number.NaN);
    expect(downloadBytesUsed()).toBe(0);
  });

  it("التنزيل بيعدّ كل صفحة، وبيمسح العدّاد في أول كل مرة", () => {
    expect(DATA).toContain("noteDownloadBytes(JSON.stringify(rows).length)");
    expect(WARMUP).toContain("resetDownloadBudget()");
  });
});

describe("القطع من الآخر مش من الأول", () => {
  it("بنود الفواتير بتقف عند السقف، والعملاء والأصناف والفواتير ما بتتقصّش", () => {
    const lines = DATA.slice(DATA.indexOf("async function fetchInvoicesWithLines"));
    const body = lines.slice(0, lines.indexOf("export const"));
    // السقف بيتفحص مع آخر صفحة في نفس الشرط (٢٠ ديسمبر ٢٠٢٦): نفس المعنى، شكل مختلف.
    expect(body).toMatch(/if \(rows\.length < pageSize \|\| overDownloadCap\(\)\) \{/);
    // The list fetch keeps every page it was asked for: it must not stop at the cap.
    const list = DATA.slice(DATA.indexOf("async function fetchAllRows"));
    const listBody = list.slice(0, list.indexOf("async function fetchInvoicesWithLines"));
    expect(listBody).not.toContain("overDownloadCap()");
  });

  it("النافذة بتصغر قبل ما يقطع، وبتسجّل التاريخ اللي وصلت له فعلًا", () => {
    expect(DATA).toContain("const startDays = spent > DOWNLOAD_CAP_BYTES * 0.6 ? 90 : days;");
    expect(DATA).toContain("for (const d of [startDays, 180, 90, 30, 7])");
    expect(DATA).toContain("const oldest = rows.length ? (rows[rows.length - 1]?.created_at ?? from) : from;");
    expect(DATA).toContain("await saveLinesFromQuery(rows, oldest, userId, token);");
  });
});

describe("زرار فاتورة واحدة", () => {
  it("الشاشة بتنزّل بنود الفاتورة اللي قدامه، وكل الفواتير بقت اختيار تاني", () => {
    expect(SCREEN).toContain("const downloadThis = async () => {");
    expect(SCREEN).toContain("await saveLinesFromQuery([live], live.created_at ?? null, uid);");
    expect(SCREEN).toContain('t("نزّل بنود الفاتورة دي")');
    expect(SCREEN).toContain('t("نزّل بنود كل الفواتير")');
  });

  it("الجملة بتقول النافذة اللي الجهاز بيحفظها فعلًا (سنة)", () => {
    expect(SCREEN).toContain("LINES_WINDOW_DAYS");
    expect(stripComments(SCREEN)).not.toContain("LINES_MIRROR_DAYS / 30");
  });
});
