import { beforeEach, describe, expect, it } from "vitest";
import { forgetSearchText, searchTextFor } from "./invoice-search-text";
import type { Invoice } from "./types";

const base = {
  id: "inv-1",
  number: "10400",
  party_name: "أحمد علي",
  invoice_type: "cash_sale",
  created_at: "2025-06-01T10:00:00.000Z",
  total: 1500,
} as unknown as Invoice;

beforeEach(() => forgetSearchText());

describe("the text an invoice is searched by", () => {
  it("finds the invoice by its number, its name and its amount", () => {
    const text = searchTextFor(base);
    expect(text).toContain("10400");
    expect(text).toContain("أحمد علي");
    expect(text).toContain("1500");
    expect(text).toContain("01/06/2025");
  });

  it("is built once and reused for the same invoice", () => {
    const first = searchTextFor(base);
    // The list hands over a fresh row object on every fetch; the text must still be the work done
    // once, not a rebuild on every visit.
    const second = searchTextFor({ ...base } as Invoice);
    expect(second).toBe(first);
  });

  it("is rebuilt when a field it is built from changes", () => {
    const first = searchTextFor(base);
    const renamed = searchTextFor({ ...base, party_name: "محمود" } as Invoice);
    expect(renamed).not.toBe(first);
    expect(renamed).toContain("محمود");
    expect(searchTextFor({ ...base, total: 2500 } as Invoice)).toContain("2500");
  });
});
