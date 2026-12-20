import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  INVOICE_DOWNLOAD_COLS,
  ITEM_DOWNLOAD_COLS,
  LINES_WINDOW_DAYS,
  PRODUCT_DOWNLOAD_COLS,
} from "./data";
import { readDownloadStats, saveDownloadStats } from "./download-stats";
import { stripComments } from "@/test/strip-comments";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const WARMUP = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
const STATS = readFileSync(resolve(process.cwd(), "src/lib/download-stats.ts"), "utf8");
const cols = (s: string) => s.split(",").map((c) => c.trim());

describe("أعمدة التنزيل", () => {
  it("الفاتورة بتاخد كل اللي الشاشة والطبع بيقروا، ومش بتاخد أعمدة مفيش حد بيقراها", () => {
    const c = cols(INVOICE_DOWNLOAD_COLS);
    for (const keep of ["notes", "paid_parts", "party_phone", "extra_charges", "stock_applied", "total"]) {
      expect(c).toContain(keep);
    }
    // `created_by` بقى بيتقرا: فلتر المندوب على نسخة الجهاز بيقارن بيه (P57). `user_id` لسه مفيش حد بيقراه.
    expect(c).toContain("created_by");
    for (const drop of ["user_id"]) expect(c).not.toContain(drop);
  });

  it("البند والصنف من غير أعمدة الشركة والمستخدم", () => {
    for (const list of [ITEM_DOWNLOAD_COLS, PRODUCT_DOWNLOAD_COLS]) {
      const c = cols(list);
      for (const drop of ["company_id", "created_by", "user_id"]) expect(c).not.toContain(drop);
    }
    // The line keeps what the paper and the profit screens read.
    // `promo_name` left the download with the trimmed columns: the profit maths reads
    // `promo_discount`, and the promo label is not printed on the paper.
    for (const keep of ["product_name", "qty", "price", "unit_cost", "promo_discount"]) {
      expect(cols(ITEM_DOWNLOAD_COLS)).toContain(keep);
    }
  });

  it("مفيش select * في التنزيل، وصفحة البنود بحجم التنزيل مش ١٠٠٠", () => {
    // The paged list fetch and the returns list carry the trimmed columns; a single invoice opened on
    // demand may still take everything, because it is one row.
    expect((DATA.match(/invoice_items\(\$\{ITEM_DOWNLOAD_COLS\}\)/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(DATA).toContain("const pageSize = downloadPageSize();");
    expect(DATA).toContain('fetchAllRowsResumable<Invoice>("invoices", INVOICE_DOWNLOAD_COLS');
    // أعمدة المنتجات بقت متغيّر `cols` مش الثابت نفسه: سلسلة الصلاحيات بتشيل `cost_price` لغير
    // المسموح له قبل التنزيل (مش نسخة مخبّية تتقري بعدين). اللي مهم إن القايمة هي
    // `PRODUCT_DOWNLOAD_COLS` نفسها، وإن اللي بيتشال هو `cost_price` بس.
    // التكلفة بتتقرا من الـview للمالك/المدير، ومن `products` لغيرهم (١٩ ديسمبر ٢٠٢٦).
    expect(DATA).toContain('(allowed ? "products_with_cost" : "products") as unknown as TableName');
    expect(DATA).toContain('filter((c) => c !== "cost_price")');
  });
});

describe("نافذة البنود", () => {
  it("سنة، وبتصغر ٦ شهور وبعدها ٣ بدل ما تفضل سنتين", () => {
    expect(LINES_WINDOW_DAYS).toBe(365);
    expect(DATA).toContain("for (const d of [startDays, 180, 90, 30, 7])");
    expect(WARMUP).toContain("warmLinesMirror(userId, LINES_WINDOW_DAYS,");
  });
});

describe("ترتيب التنزيل", () => {
  it("الفاتورة بدون بنود قبل البنود، والبنود آخر حاجة", () => {
    const rows = WARMUP.indexOf('label: "كل الفواتير"');
    const lines = WARMUP.indexOf('label: "أصناف فواتير آخر سنة"');
    expect(rows).toBeGreaterThan(-1);
    expect(lines).toBeGreaterThan(rows);
  });

  it("الإعدادات والعملاء والأصناف قبل أي حاجة تقيلة", () => {
    const settings = WARMUP.indexOf('label: "الإعدادات"');
    const customers = WARMUP.indexOf('label: "العملاء"');
    const products = WARMUP.indexOf('label: "الأصناف"');
    const rows = WARMUP.indexOf('label: "كل الفواتير"');
    for (const i of [settings, customers, products]) expect(i).toBeGreaterThan(-1);
    expect(Math.max(settings, customers, products)).toBeLessThan(rows);
  });

  it("الجداول اللي بتحسبها القاعدة بعد صفوف الفواتير، مش قبلها", () => {
    const rows = WARMUP.indexOf('label: "كل الفواتير"');
    for (const label of ['label: "الأرصدة"', 'label: "عدد المستندات"', 'label: "أعمار الديون"']) {
      expect(WARMUP.indexOf(label)).toBeGreaterThan(rows);
    }
  });
});

describe("تشخيص القياس", () => {
  beforeEach(() => localStorage.clear());

  it("بيسجّل أحجام وأترميز بس — مفيش أسماء ولا مبالغ في الطلب", () => {
    expect(STATS).toContain("select=id,created_at");
    for (const forbidden of ["party_name", "total", "price", "phone"]) {
      expect(stripComments(STATS)).not.toContain(`select=id,created_at,${forbidden}`);
    }
  });

  it("القياس بيتحفظ على الجهاز وبيترجع زي ما هو", () => {
    const stats = { at: "2026-12-14T10:00:00Z", rows: 200, jsonBytes: 51200, wireBytes: 8192, encoding: "gzip" };
    saveDownloadStats(stats);
    expect(readDownloadStats()).toEqual(stats);
  });
});
