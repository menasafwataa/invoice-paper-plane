import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { forgetInvoice } from "./invoice-cache";

const inv = (id: string) => ({ id, number: id }) as never;

describe("forgetInvoice", () => {
  it("drops the deleted invoice from every cached list and keeps the rest", () => {
    const qc = new QueryClient();
    qc.setQueryData(["invoices"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoices_full"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoices_recent"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoices_page", 300], [inv("a"), inv("b")]);
    qc.setQueryData(["party_invoices", "p1"], [inv("a"), inv("b")]);
    qc.setQueryData(["invoice", "a"], { id: "a" });
    qc.setQueryData(["invoice_returns", "a"], [inv("r1")]);

    forgetInvoice(qc, "a");

    expect(qc.getQueryData(["invoices"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoices_full"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoices_recent"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoices_page", 300])).toEqual([inv("b")]);
    expect(qc.getQueryData(["party_invoices", "p1"])).toEqual([inv("b")]);
    expect(qc.getQueryData(["invoice", "a"])).toBeUndefined();
    expect(qc.getQueryData(["invoice_returns", "a"])).toBeUndefined();
  });

  it("leaves other parties' lists alone", () => {
    const qc = new QueryClient();
    qc.setQueryData(["party_invoices", "p1"], [inv("a")]);
    qc.setQueryData(["party_invoices", "p2"], [inv("a"), inv("z")]);

    forgetInvoice(qc, "a");

    expect(qc.getQueryData(["party_invoices", "p1"])).toEqual([]);
    expect(qc.getQueryData(["party_invoices", "p2"])).toEqual([inv("z")]);
  });
});
