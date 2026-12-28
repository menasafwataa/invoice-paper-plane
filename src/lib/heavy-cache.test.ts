import { describe, expect, it } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { releaseHeavyQueries } from "./heavy-cache";

const client = () =>
  new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } },
  });

describe("releaseHeavyQueries", () => {
  it("بيشيل النتائج التقيلة اللي مفيش شاشة مفتوحة بتستخدمها", () => {
    const qc = client();
    qc.setQueryData(["invoices", "company-1"], [{ id: "a" }]);
    qc.setQueryData(["invoices_full"], [{ id: "a" }]);
    qc.setQueryData(["invoices_lines_since", "2026-01-01", "company-1"], [{ id: "l1" }]);
    qc.setQueryData(["party_balances"], [{ id: "p1" }]);

    expect(releaseHeavyQueries(qc)).toBe(4);
    expect(qc.getQueryData(["invoices", "company-1"])).toBeUndefined();
    expect(qc.getQueryData(["invoices_full"])).toBeUndefined();
    expect(qc.getQueryData(["party_balances"])).toBeUndefined();
  });

  it("ما بيلمسش نتيجة شاشة مفتوحة دلوقتي", () => {
    const qc = client();
    qc.setQueryData(["invoices", "company-1"], [{ id: "a" }]);
    qc.setQueryData(["party_balances"], [{ id: "p1" }]);

    const open = new QueryObserver(qc, { queryKey: ["invoices", "company-1"], staleTime: Infinity });
    const unsubscribe = open.subscribe(() => undefined);
    try {
      expect(releaseHeavyQueries(qc)).toBe(1);
      expect(qc.getQueryData(["invoices", "company-1"])).toEqual([{ id: "a" }]);
      expect(qc.getQueryData(["party_balances"])).toBeUndefined();
    } finally {
      unsubscribe();
    }
  });

  it("ما بيلمسش المفاتيح الخفيفة ولا مفاتيح تانية بتبدأ بنفس الحروف", () => {
    const qc = client();
    qc.setQueryData(["settings"], { v: 1 });
    qc.setQueryData(["products"], [{ id: "p" }]);
    qc.setQueryData(["invoices_page", 20, "company-1"], [{ id: "a" }]);
    qc.setQueryData(["invoices_recent", "company-1"], [{ id: "a" }]);

    expect(releaseHeavyQueries(qc)).toBe(0);
    expect(qc.getQueryData(["settings"])).toEqual({ v: 1 });
    expect(qc.getQueryData(["products"])).toEqual([{ id: "p" }]);
    expect(qc.getQueryData(["invoices_page", 20, "company-1"])).toEqual([{ id: "a" }]);
  });

  it("مفتاح مش نص في أول القايمة ما بيكسرش", () => {
    const qc = client();
    qc.setQueryData([123, "x"], { v: 1 });
    expect(releaseHeavyQueries(qc)).toBe(0);
    expect(qc.getQueryData([123, "x"])).toEqual({ v: 1 });
  });
});
