import { describe, expect, it } from "vitest";
import { ASK_AFTER_DAYS, ASK_AGAIN_DAYS, dismissAsk, noteFirstOpen, readDismissed, shouldAskForContact } from "./keep-account";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;

describe("keep-account reminder", () => {
  it("does not ask before 7 days", () => {
    expect(shouldAskForContact({ now: T0 + 6 * DAY, firstOpenAt: T0, dismissedAt: null, hasContact: false })).toBe(false);
  });
  it("asks after 7 days when nothing is attached", () => {
    expect(shouldAskForContact({ now: T0 + ASK_AFTER_DAYS * DAY, firstOpenAt: T0, dismissedAt: null, hasContact: false })).toBe(true);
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
