import { describe, expect, it } from "vitest";
import { ASK_AGAIN_DAYS, dismissAsk, noteFirstOpen, readDismissed, shouldAskForContact } from "./keep-account";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;

describe("keep-account reminder", () => {
  it("asks from the first open, not after a week", () => {
    // A device-only account is one cleared browser away from an empty app on day one.
    expect(shouldAskForContact({ now: T0, firstOpenAt: T0, dismissedAt: null, hasContact: false })).toBe(true);
    expect(shouldAskForContact({ now: T0, firstOpenAt: T0, dismissedAt: null, hasContact: true })).toBe(false);
  });
  it("never asks someone with an email or phone", () => {
    expect(shouldAskForContact({ now: T0 + 30 * DAY, firstOpenAt: T0, dismissedAt: null, hasContact: true })).toBe(false);
  });
  it("stays quiet after dismissal, then comes back", () => {
    const d = T0 + 8 * DAY;
    expect(shouldAskForContact({ now: d + DAY, firstOpenAt: T0, dismissedAt: d, hasContact: false })).toBe(false);
    expect(shouldAskForContact({ now: d + ASK_AGAIN_DAYS * DAY, firstOpenAt: T0, dismissedAt: d, hasContact: false })).toBe(true);
  });
  it("does not ask when first open is unknown", () => {
    expect(shouldAskForContact({ now: T0, firstOpenAt: null, dismissedAt: null, hasContact: false })).toBe(false);
  });
  it("stores first open once and the dismissal", () => {
    localStorage.clear();
    expect(noteFirstOpen("u1", 100)).toBe(100);
    expect(noteFirstOpen("u1", 999)).toBe(100);
    dismissAsk("u1", 555);
    expect(readDismissed("u1")).toBe(555);
  });
});

describe("«ما تشوفهاش تاني»", () => {
  it("قرار نهائي: مفيش سؤال تاني حتى لو عدّت الأيام", () => {
    const base = { now: 1_000_000, firstOpenAt: 1, dismissedAt: null, hasContact: false };
    expect(shouldAskForContact(base)).toBe(true);
    expect(shouldAskForContact({ ...base, neverAsk: true })).toBe(false);
  });
});
