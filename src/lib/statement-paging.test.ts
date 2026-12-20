import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **كشف الحساب ما يجمّدش** (٢٠ ديسمبر ٢٠٢٦، مينا: فتح كشف المورد = شاشة بيضا والبرنامج بيجمّد،
 * والمورد عنده ١١٠ ألف مستحق وحركات كتير).
 *
 * سببين اتصلحوا:
 * ١) الصفوف كانت بتتحسب في **كل رندر** — وكل ضغطة على الكيبورد في نافذة السند بترندر الشاشة،
 *    فبتعيد حساب الكشف كله. بقت `useMemo`.
 * ٢) كل الحركات كانت بتترسم في الـDOM مرة واحدة. بقت صفحة ٥٠ و«عرض المزيد».
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");

describe("كشف الحساب", () => {
  it("الصفوف بتتحسب مرة، مش مع كل رندر", () => {
    expect(SRC).toContain("const rows = useMemo(");
    expect(SRC).not.toContain("const rows = party\n    ? statementInRange(");
  });

  it("بيرسم صفحة و«عرض المزيد»", () => {
    expect(SRC).toContain("screenRows.slice(0, shownRows).map(");
    expect(SRC).toContain("const [shownRows, setShownRows] = useState(50);");
    expect(SRC).toContain("setShownRows((n) => n + 100)");
  });
});
