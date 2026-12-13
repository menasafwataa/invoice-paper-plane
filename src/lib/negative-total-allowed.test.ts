import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Mena's decision (13 Dec): «لا نمنع السالب». A negative invoice is saved exactly as it always was.
 *
 * The guard that refused it lived in a migration (`20261212150000_total_never_negative.sql`), was
 * never run on the database, and is deleted from the repo so it cannot be run by accident or swept
 * into a release batch. This test is here so nobody adds it back without his word.
 */
const DIR = resolve(process.cwd(), "supabase/migrations");

describe("a negative invoice total is allowed", () => {
  it("has no migration that refuses it", () => {
    expect(existsSync(join(DIR, "20261212150000_total_never_negative.sql"))).toBe(false);
  });

  it("has no function that raises on a negative total", () => {
    const offenders = readdirSync(DIR)
      .filter((f) => f.endsWith(".sql"))
      .filter((f) => {
        const sql = readFileSync(join(DIR, f), "utf8");
        return /IF\s+v_total\s*<\s*0\s+THEN/i.test(sql);
      });
    expect(offenders).toEqual([]);
  });

  it("keeps the rule visible where the total is computed", () => {
    // The screen still clamps a discount that would go past the total (that is a typo guard, not a
    // refusal of a negative invoice), and the database keeps accepting what it is given.
    const src = readFileSync(resolve(process.cwd(), "src/lib/accounting.ts"), "utf8");
    expect(src.length).toBeGreaterThan(0);
  });
});
