import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { IncompleteDocsNote } from "./IncompleteDocsNote";

/**
 * **سطر النقص: واحد، هادي، وبس لما المحاولة كمان تفشل** (٣١ ديسمبر ٢٠٢٦، قرار الوالد).
 * مفيش «ناقص» على الأرقام، ومفيش لودر على الشاشة كلها.
 */
describe("سطر المستندات الناقصة", () => {
  it("ما بيظهرش لما القراءة كاملة", () => {
    const { container } = render(<IncompleteDocsNote show={false} />);
    expect(container.textContent).toBe("");
  });

  it("بيظهر سطر واحد هادي لما القراءة ناقصة", () => {
    render(<IncompleteDocsNote show />);
    const line = screen.getByRole("status");
    expect(line.textContent).toBe("بعض المستندات ما نزلتش — بنحاول تاني.");
    // مش تحذير ومش بلوك: نص رمادي صغير.
    expect(line.className).toContain("text-muted-foreground");
  });

  it("شاشة الفواتير بتقرا العلم وبتعيد المحاولة في الخلفية", () => {
    const screenSrc = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoices.tsx"), "utf8");
    expect(screenSrc).toContain("lastEntriesReadWasComplete()");
    expect(screenSrc).toContain("<IncompleteDocsNote show={docsIncomplete && !isLocalOnly()} />");
    expect(screenSrc).toContain("invalidateQueries({ queryKey: [\"invoices\"] })");
    // الشاشة ما بتتقفلش ولا بتوقف: مفيش رجوع مبكر ولا لودر على السطر ده.
    expect(screenSrc).not.toContain("if (docsIncomplete) return null");
  });
});
