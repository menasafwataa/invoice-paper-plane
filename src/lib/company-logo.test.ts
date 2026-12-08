import { describe, expect, it } from "vitest";
import { effectiveLogoPath, shouldCarryOverLogo } from "./company-logo";

describe("the logo a printout carries", () => {
  it("uses the company's logo, whoever is printing", () => {
    expect(effectiveLogoPath("company/logo.png", null)).toBe("company/logo.png");
    expect(effectiveLogoPath("company/logo.png", "u1/own.png")).toBe("company/logo.png");
  });

  it("falls back to the account's own logo while the company has none", () => {
    expect(effectiveLogoPath(null, "u1/own.png")).toBe("u1/own.png");
    expect(effectiveLogoPath("  ", "u1/own.png")).toBe("u1/own.png");
  });

  it("says there is no logo when neither side has one", () => {
    expect(effectiveLogoPath(null, null)).toBeNull();
    expect(effectiveLogoPath("", "   ")).toBeNull();
  });

  it("carries an existing logo up to the company once", () => {
    expect(shouldCarryOverLogo(null, "u1/own.png")).toBe(true);
    expect(shouldCarryOverLogo("company/logo.png", "u1/own.png")).toBe(false);
    expect(shouldCarryOverLogo(null, null)).toBe(false);
  });
});
