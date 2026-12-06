import { describe, expect, it } from "vitest";
import { SECRET_COLUMNS, withoutSecrets } from "./backup-secrets";

describe("what never goes into a backup file", () => {
  it("strips the app PIN hash and the join codes, and keeps the rest", () => {
    const row = {
      store_name: "مؤسسة النور",
      phone: "01227525066",
      app_pin_hash: "hash",
      rep_code: "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
      manager_code: "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12",
    };
    const out = withoutSecrets(row);
    expect(out).toEqual({ store_name: "مؤسسة النور", phone: "01227525066" });
    expect(Object.keys(row)).toHaveLength(5); // the caller's row is not mutated
  });

  it("keeps every other column, so a setting added later still travels", () => {
    const out = withoutSecrets({ currency_code: "EGP", language: "ar", lock_timeout_minutes: 3, pin_for_delete: true });
    expect(out).toEqual({ currency_code: "EGP", language: "ar", lock_timeout_minutes: 3, pin_for_delete: true });
    expect(SECRET_COLUMNS).not.toContain("currency_code");
  });
});
