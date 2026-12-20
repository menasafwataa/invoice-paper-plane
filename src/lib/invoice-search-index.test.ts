/**
 * حارس البحث في شاشة الفواتير: الفهرس بقى بيتحسب عند أول بحث بدل أول رسم — والبحث نفسه ما اتغيّرش.
 *
 * القياس (٢٠ ديسمبر ٢٠٢٦، ٣٨ ألف فاتورة): حساب نص البحث لكل فاتورة مع أول رسم للشاشة كان كتلة
 * ٢٩٥ مللي في الانتقال للقايمة. التستات هنا بتثبّت السلوك القديم اللي كان ممكن يتأثر:
 * البحث بالاسم بحروف عربية مختلفة، وبرقم الفاتورة، وبالمبلغ — وكل الفواتير لما الخانة فاضية.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetSearchIndex,
  forgetSearchText,
  invoiceMatchesSearch,
  invoiceSearchIndex,
  searchNeedle,
} from "./invoice-search-text";
import type { Invoice } from "./types";

const inv = (id: string, name: string, number: number, total: number): Invoice =>
  ({
    id,
    number,
    invoice_type: "credit_sale",
    party_id: `c-${id}`,
    party_name: name,
    subtotal: total,
    discount: 0,
    extra_total: 0,
    total,
    paid_amount: 0,
    created_at: "2026-12-14T10:00:00.000Z",
    stock_applied: true,
  }) as unknown as Invoice;

const rows = [
  inv("i1", "أحمد محمود", 10001, 1500),
  inv("i2", "فاطمة علي", 10002, 2400),
  inv("i3", "شركة النور", 10003, 980),
];

const find = (text: string) => {
  const index = invoiceSearchIndex(rows);
  const needle = searchNeedle(text);
  return rows.filter((r) => invoiceMatchesSearch(index, r, needle)).map((r) => r.id);
};

beforeEach(() => {
  forgetSearchText();
  forgetSearchIndex();
});

describe("بحث الفواتير", () => {
  it("خانة فاضية = كل الفواتير", () => {
    expect(find("")).toEqual(["i1", "i2", "i3"]);
  });

  it("الاسم بحروف عربية مختلفة بيتلاقى (احمد = أحمد)", () => {
    expect(find("احمد")).toEqual(["i1"]);
    expect(find("أحمد")).toEqual(["i1"]);
  });

  it("بالاسم الجزئي", () => {
    expect(find("نور")).toEqual(["i3"]);
  });

  it("برقم الفاتورة", () => {
    expect(find("10002")).toEqual(["i2"]);
  });

  it("بالمبلغ", () => {
    expect(find("980")).toEqual(["i3"]);
  });

  it("اللي مش موجود ما بيرجّعش حاجة", () => {
    expect(find("مفيش كده")).toEqual([]);
  });

  it("الفهرس بيتحسب مرة واحدة لنفس القايمة", () => {
    expect(invoiceSearchIndex(rows)).toBe(invoiceSearchIndex(rows));
  });
});
