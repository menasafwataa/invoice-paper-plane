import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { linesBeforeFilter } from "./data";
import { stripComments } from "@/test/strip-comments";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");

type Row = { id: string; created_at: string; total: number; party_id: string };

/**
 * The same keyset the download uses, over an in-memory table: order (created_at desc, id desc), take
 * a page, and continue strictly before (at, id). Written out here so the test proves the *rule* -
 * ties included - rather than trusting the SQL string alone.
 */
function pageAll(rows: Row[], pageSize: number, resume?: { at: string; id: string }, pages = Infinity) {
  const sorted = [...rows].sort((a, b) =>
    a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1,
  );
  const before = (r: Row) =>
    !resume || r.created_at < resume.at || (r.created_at === resume.at && r.id < resume.id);
  const out: Row[] = [];
  let taken = 0;
  for (let from = 0; taken < pages; taken++) {
    const page = sorted.filter(before).slice(from, from + pageSize);
    out.push(...page);
    if (page.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

const row = (id: string, at: string, total: number, party = "p1"): Row => ({ id, created_at: at, total, party_id: party });

describe("مؤشر الاستكمال", () => {
  it("الوقت لوحده مش مؤشر: الفلتر بيستخدم الوقت + الـid", () => {
    const f = linesBeforeFilter("2026-12-14T09:00:00+00:00", "inv-9");
    expect(f).toContain("created_at.lt.");
    expect(f).toContain("and(created_at.eq.");
    expect(f).toContain("id.lt.inv-9");
  });

  it("الكود بيستخدم المؤشر المركّب مش الوقت لوحده", () => {
    expect(DATA).toContain("q.or(linesBeforeFilter(before.at, before.id))");
    expect(stripComments(DATA)).not.toContain('q.lt("created_at", beforeIso)');
  });
});

describe("صفوف بنفس الثانية على حد الصفحة", () => {
  // Ten invoices stamped at the exact same second - a shop saving two bills together, or an import
  // that stamps a whole day at 00:00 - plus older and newer ones around them.
  const sameSecond = "2026-12-01T10:00:00+00:00";
  const rows: Row[] = [
    row("inv-20", "2026-12-05T10:00:00+00:00", 100),
    ...Array.from({ length: 10 }, (_, i) => row(`inv-1${String(i).padStart(2, "0")}`, sameSecond, 50)),
    row("inv-05", "2026-11-20T10:00:00+00:00", 25),
    row("inv-04", "2026-11-10T10:00:00+00:00", 25),
  ];

  it("القطع بعد أول صفحة والاستكمال ما بيسقطش ولا صف ولا جنيه", () => {
    const pageSize = 4;
    const firstPage = pageAll(rows, pageSize, undefined, 1);
    expect(firstPage.length).toBe(pageSize);
    const last = firstPage[firstPage.length - 1]!;
    const rest = pageAll(rows, pageSize, { at: last.created_at, id: last.id });
    const all = [...firstPage, ...rest];
    expect(all.length).toBe(rows.length);
    expect(new Set(all.map((r) => r.id)).size).toBe(rows.length);
    expect(all.reduce((s, r) => s + r.total, 0)).toBe(rows.reduce((s, r) => s + r.total, 0));
  });

  it("عميل عنده فاتورتين بنفس الثانية: الاتنين بينزلوا", () => {
    const two = [row("inv-31", sameSecond, 300, "cust-x"), row("inv-32", sameSecond, 400, "cust-x")];
    const got = pageAll(two, 1);
    expect(got.length).toBe(2);
    expect(got.reduce((s, r) => s + r.total, 0)).toBe(700);
  });
});
