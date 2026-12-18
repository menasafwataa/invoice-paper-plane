import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("supabase/migrations/20261201160000_batch6.sql", "utf8");
const data = readFileSync("src/lib/data.ts", "utf8");

function fn(text: string, name: string): string {
  const start = text.indexOf(`FUNCTION public.${name}(`);
  const end = text.indexOf("$$;", text.indexOf("$$", start) + 2);
  return text.slice(start, end);
}

describe("delete my data", () => {
  const body = fn(sql, "delete_my_data");
  it("only deletes rows of the caller's own company", () => {
    const deletes = body.match(/DELETE FROM [^;]+;/g) ?? [];
    expect(deletes.length).toBeGreaterThan(5);
    for (const d of deletes) expect(d).toMatch(/WHERE company_id = cid;/);
  });
  it("never removes the company or its members", () => {
    expect(body).not.toMatch(/companies\b[^;]*DELETE|DELETE FROM (public\.)?companies|DELETE FROM (public\.)?company_members/i);
  });
  it("works only for the owner of a company with no other members", () => {
    expect(body).toContain("my_role() <> 'owner'");
    expect(body).toContain("user_id <> uid");
  });
  it("makes sure the account still has a company afterwards", () => {
    const client = data.slice(data.indexOf("export async function deleteMyData"), data.indexOf("export async function bumpDataEpoch"));
    expect(client).toContain("ensureMyCompany()");
  });
});
