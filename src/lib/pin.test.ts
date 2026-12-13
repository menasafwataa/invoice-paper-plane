import { describe, expect, it } from "vitest";
import { hashPin, pinNeedsUpgrade, verifyPin } from "./pin";

/** The hash the first version wrote: one SHA-256 of `mandoob:<userId>:<pin>`. */
async function legacy(pin: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`mandoob:${userId}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const USER = "u-1";

describe("the app PIN", () => {
  it("verifies a fresh salted hash", async () => {
    const stored = await hashPin("1234", USER);
    expect(stored.startsWith("pbkdf2-sha256$210000$")).toBe(true);
    expect(await verifyPin("1234", USER, stored)).toEqual({ ok: true });
  });

  it("refuses a wrong PIN", async () => {
    const stored = await hashPin("1234", USER);
    expect((await verifyPin("1243", USER, stored)).ok).toBe(false);
  });

  it("never stores the same hash twice, so two users with 1234 look nothing alike", async () => {
    const a = await hashPin("1234", "u-a");
    const b = await hashPin("1234", "u-b");
    const c = await hashPin("1234", "u-a");
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    // The PIN itself is nowhere in the stored value.
    expect(a).not.toContain("1234");
  });

  it("accepts an old unsalted hash and hands back the salted replacement", async () => {
    const old = await legacy("4321", USER);
    expect(pinNeedsUpgrade(old)).toBe(true);
    const check = await verifyPin("4321", USER, old);
    expect(check.ok).toBe(true);
    expect(check.upgraded).toBeTruthy();
    expect(pinNeedsUpgrade(check.upgraded)).toBe(false);
    // The replacement opens the same PIN, so he is never asked to choose a new one.
    expect((await verifyPin("4321", USER, check.upgraded)).ok).toBe(true);
    // And the old hash no longer matches a different PIN.
    expect((await verifyPin("0000", USER, old)).ok).toBe(false);
  });

  it("says nothing about a PIN nobody set", async () => {
    expect(await verifyPin("1234", USER, null)).toEqual({ ok: false });
    expect(await verifyPin("1234", USER, "")).toEqual({ ok: false });
  });

  it("treats a damaged stored value as a refusal, not a crash", async () => {
    expect((await verifyPin("1234", USER, "pbkdf2-sha256$abc$zz")).ok).toBe(false);
    expect((await verifyPin("1234", USER, "pbkdf2-sha256$210000$$")).ok).toBe(false);
  });
});
