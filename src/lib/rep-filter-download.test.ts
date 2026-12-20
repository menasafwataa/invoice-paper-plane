import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const resume = DATA.slice(DATA.indexOf("async function fetchAllRowsResumable"), DATA.indexOf("async function countOfTable"));
const range = DATA.slice(DATA.indexOf("async function fetchRangeWithRetry"), DATA.indexOf("async function fetchAllRowsResumable"));
const count = DATA.slice(DATA.indexOf("async function countRows"), DATA.indexOf("async function fetchRangeWithRetry"));

/**
 * فلتر المندوب على **التنزيل** نفسه.
 *
 * السيرفر بيقفل قراءة شغل غيره، لكن الجهاز كان بيطلب كل شغل الشركة وينزّله ويخزّنه على موبايل
 * المندوب. الفلتر بقى على العدّاد والقراءة والاستكمال (٢٠ ديسمبر ٢٠٢٦).
 */
describe("تنزيل المندوب", () => {
  it("العدّاد والقراءة بيتفلتروا بـcreated_by", () => {
    expect(count).toContain('if (onlyMine) q = q.eq("created_by", onlyMine);');
    expect(range).toContain('if (onlyMine) q = q.eq("created_by", onlyMine);');
    expect(range.indexOf('q.eq("created_by", onlyMine)')).toBeLessThan(range.indexOf(".range(from, from + size - 1)"));
  });

  it("الاستكمال ما بيحسبش صفوف حد تاني محفوظة من قبل", () => {
    expect(resume).toContain("const saved = onlyMine");
    expect(resume).toContain("r?.created_by === onlyMine");
    expect(resume).toContain("countRows(list, onlyMine)");
  });

  it("قايمة الفواتير والتنزيل في الخلفية والسندات كلهم بيمروا بالفلتر", () => {
    expect(DATA).toContain("downloadInvoicesInBackground(uid: string, onlyMine: string | null = null)");
    expect(DATA).toContain("bgScope.filtering ? bgScope.userId ?? uid : null");
    expect(DATA).toContain("fullScope.filtering ? fullScope.userId ?? uid : null");
  });
});
