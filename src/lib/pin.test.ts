import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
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

/**
 * Every place that checks a PIN must go through `verifyPin`, because that is the only thing that
 * upgrades an old unsalted hash. A screen that compares `hashPin(pin) === stored` itself would keep
 * the old hash alive for ever, on that path, with no sign of it.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    if (!/\.(ts|tsx)$/.test(name) || /\.test\.(ts|tsx)$/.test(name) || name === "pin.ts" || name === "data.ts") return [];
    return [full];
  });
}

describe("nobody checks the PIN by hand", () => {
  it("no screen compares a hash itself", () => {
    const offenders = sourceFiles(resolve(process.cwd(), "src"))
      .filter((f) => /hashPin\([^)]*\)\s*[!=]==/.test(readFileSync(f, "utf8")))
      .map((f) => f.split("/src/")[1]);
    expect(offenders).toEqual([]);
  });

  it("every place that has a PIN to check uses verifyPin", () => {
    const users = sourceFiles(resolve(process.cwd(), "src"))
      .filter((f) => /app_pin_hash|pinHash/.test(readFileSync(f, "utf8")))
      .map((f) => f.split("/src/")[1] ?? "");
    const verifying = users.filter((f) => {
      const src = readFileSync(resolve(process.cwd(), "src", f), "utf8");
      return src.includes("verifyPin(");
    });
    // The four doors: settings, the confirm dialog, the delete dialog, the lock screen.
    expect(verifying.sort()).toEqual([
      "components/app/ConfirmDialog.tsx",
      "components/app/DeleteDataDialog.tsx",
      "components/app/PinLock.tsx",
      "routes/_authenticated/settings.tsx",
    ]);
  });
});
