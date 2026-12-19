import { describe, expect, it } from "vitest";
import { PARTY_BASE_COLS, PARTY_DOWNLOAD_COLS, partyColumns } from "./data";

describe("partyColumns", () => {
  it("customers get every column, including credit_limit", () => {
    const cols = partyColumns("customers").split(",");
    expect(cols).toContain("credit_limit");
    expect(partyColumns("customers")).toBe(PARTY_DOWNLOAD_COLS);
  });

  it("suppliers never ask for credit_limit — the column does not exist on that table", () => {
    const cols = partyColumns("suppliers").split(",");
    expect(cols).not.toContain("credit_limit");
    // كل عمود تاني بيفضل زي ما هو
    expect(cols).toEqual(
      PARTY_DOWNLOAD_COLS.split(",").filter((c) => c !== "credit_limit"),
    );
  });

  it("supplier columns are a subset of the base columns the app can always read", () => {
    const base = PARTY_BASE_COLS.split(",");
    for (const c of partyColumns("suppliers").split(",")) {
      expect(base).toContain(c);
    }
  });
});
