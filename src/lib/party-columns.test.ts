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

  it("أعمدة الموردين بتفضل كل حاجة ما عدا credit_limit، وقايمة الأساس جواها", () => {
    // الموردين ليهم `price_list_id` و`active` زي العملاء — اللي مش موجود عندهم هو `credit_limit`
    // بس. وقايمة الأساس (`PARTY_BASE_COLS`) لازم تبقى **جزء** من أعمدة الموردين، عشان قراءة
    // التعافي ترجّع نفس الأعمدة اللي الشاشة متوقعاها.
    const supplierCols = partyColumns("suppliers").split(",");
    for (const c of PARTY_BASE_COLS.split(",")) {
      expect(supplierCols).toContain(c);
    }
    expect(supplierCols).toEqual(PARTY_DOWNLOAD_COLS.split(",").filter((c) => c !== "credit_limit"));
  });
});
