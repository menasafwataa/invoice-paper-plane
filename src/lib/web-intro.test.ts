import { beforeEach, describe, expect, it } from "vitest";
import { hasStoredSession, introSeen, isIntroExemptPath, markIntroSeen, shouldShowWebIntro } from "./web-intro";

const fresh = { path: "/", native: false, standalone: false, seen: false, hasSession: false };

describe("web intro", () => {
  beforeEach(() => localStorage.clear());
  it("shows to a new browser, on phone or desktop", () => {
    expect(shouldShowWebIntro(fresh)).toBe(true);
    expect(shouldShowWebIntro({ ...fresh, path: "/invoices/123" })).toBe(true);
  });
  it("shows once: after it is marked seen, never again", () => {
    expect(introSeen()).toBe(false);
    markIntroSeen();
    expect(shouldShowWebIntro({ ...fresh, seen: introSeen() })).toBe(false);
  });
  it("never blocks the installed app, an installed web app, or someone already signed in", () => {
    expect(shouldShowWebIntro({ ...fresh, native: true })).toBe(false);
    expect(shouldShowWebIntro({ ...fresh, standalone: true })).toBe(false);
    localStorage.setItem("sb-abc-auth-token", "{}");
    expect(hasStoredSession()).toBe(true);
    expect(shouldShowWebIntro({ ...fresh, hasSession: hasStoredSession() })).toBe(false);
  });
  it("skips customer and reset pages", () => {
    for (const p of ["/order/abc", "/privacy", "/reset-password"]) {
      expect(isIntroExemptPath(p)).toBe(true);
      expect(shouldShowWebIntro({ ...fresh, path: p })).toBe(false);
    }
    expect(isIntroExemptPath("/orders")).toBe(false);
  });
});
