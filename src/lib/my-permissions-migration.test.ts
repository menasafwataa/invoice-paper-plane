/** الميجريشن اللي بينزّل حكم الصلاحيات للجهاز: لازم يسأل can() نفسها، مش نسخة تانية من القواعد. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SQL = readFileSync(resolve(process.cwd(), "supabase/migrations/20261219240000_my_permissions.sql"), "utf8");

describe("my_permissions()", () => {
  it("بترجّع كل مفتاح وحكمه من can()", () => {
    expect(SQL).toMatch(/CREATE OR REPLACE FUNCTION public\.my_permissions\(\)/);
    expect(SQL).toMatch(/permission_keys\(\)/);
    expect(SQL).toMatch(/public\.can\(k\.key\)/);
    expect(SQL).toMatch(/SECURITY DEFINER/);
  });

  it("مش مفتوحة لغير المسجلين", () => {
    expect(SQL).toMatch(/REVOKE EXECUTE ON FUNCTION public\.my_permissions\(\) FROM PUBLIC, anon/);
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION public\.my_permissions\(\) TO authenticated/);
  });
});
