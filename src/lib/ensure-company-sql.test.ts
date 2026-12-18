import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const MIGRATION = "supabase/migrations/20261208090000_ensure_my_company.sql";

describe("a new account gets a company", () => {
  it("attaches the signup trigger the repo was missing", async () => {
    const sql = await readFile(MIGRATION, "utf8");
    expect(sql).toContain("create trigger on_auth_user_created");
    expect(sql).toContain("after insert on auth.users");
    expect(sql).toContain("execute function public.handle_new_user_settings()");
  });

  it("gives the app a way to heal an account that signed up without one", async () => {
    const sql = await readFile(MIGRATION, "utf8");
    expect(sql).toContain("create or replace function public.ensure_my_company()");
    expect(sql).toContain("security definer");
    // The three rows a working account needs, and the settings row the app reads on open.
    expect(sql).toContain("insert into public.companies");
    expect(sql).toContain("insert into public.company_members");
    expect(sql).toContain("insert into public.company_join_codes");
    expect(sql).toContain("insert into public.app_settings");
    expect(sql).toContain("grant execute on function public.ensure_my_company() to authenticated");
  });

  it("never calls itself from the editor, where there is no session", async () => {
    const sql = await readFile(MIGRATION, "utf8");
    const calls = sql.split("\n").filter((line) => /^\s*select\s+public\.ensure_my_company\(\)/i.test(line));
    expect(calls).toEqual([]);
  });

  it("is what the app actually calls: on open, and before restore refuses", async () => {
    const layout = await readFile("src/routes/_authenticated/route.tsx", "utf8");
    expect(layout).toContain("ensureMyCompany()");
    const restore = await readFile("src/routes/_authenticated/import-legacy.tsx", "utf8");
    expect(restore).toContain("cid = await ensureMyCompany()");
    // The refusal that blocked the new customer must not be reachable before the company is made.
    expect(restore.indexOf("ensureMyCompany()")).toBeLessThan(restore.indexOf("مش قادر أجهّز شركة للحساب ده"));
  });
});
