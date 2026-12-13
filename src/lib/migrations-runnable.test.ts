import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A migration that cannot run is worse than a missing one: it looks applied.
 *
 * Two files on this branch ended a function with a bare `$function$` and no `;`, so the statement
 * before `revoke` was unfinished and the editor answered `syntax error at or near "revoke"`. The
 * database was changed by hand instead, which left the file and the database disagreeing.
 */
const DIR = resolve(process.cwd(), "supabase/migrations");

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql"));

describe("every migration file can actually run", () => {
  it("closes every dollar-quoted block with a semicolon", () => {
    const broken: string[] = [];
    for (const f of files) {
      const lines = readFileSync(join(DIR, f), "utf8").split("\n");
      lines.forEach((line, i) => {
        // A closing tag alone on its line: `$$`, `$function$`, `$body$`. It must be followed by `;`
        // (either on the same line, or the file simply has it as `$$;`).
        if (/^\$[A-Za-z_]*\$$/.test(line.trim())) broken.push(`${f}:${i + 1}`);
      });
    }
    expect(broken).toEqual([]);
  });

  it("is not left mid-statement at the end of the file", () => {
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(DIR, f), "utf8").trimEnd();
      const last = text.split("\n").pop() ?? "";
      // The last line of a migration is a finished statement or a comment.
      if (!/;\s*$/.test(last) && !/^\s*--/.test(last) && last.trim() !== "") bad.push(`${f}: ${last.slice(0, 60)}`);
    }
    expect(bad).toEqual([]);
  });
});

describe("a backup file carries every column of every table", () => {
  it("reads whole rows, so a column added later is never left out of his only backup", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/backup.ts"), "utf8");
    // The export loop over TABLES and EXTRA_TABLES: `select("*")`, not a column list.
    expect(src).toMatch(/supabase\.from\(t as never\)\.select\("\*"\)/);
    // And the restore sends the rows as they are, so nothing is dropped on the way back in.
    expect(src).toContain("const payload: Record<string, unknown> = { [table]: rows };");
  });
});
