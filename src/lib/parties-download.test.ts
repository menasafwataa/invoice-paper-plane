import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PARTY_DOWNLOAD_COLS, partiesQuery } from "./data";
import { resetRoleCache } from "./data";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const WARMUP = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");

describe("قايمة العملاء في التنزيل", () => {
  it("قراءة العملاء ما بتستناش أي نداء شبكة غير القايمة نفسها", () => {
    // The role used to come from auth.getUser(): a second request, no deadline, awaited in the same
    // Promise.all as the list. One slow answer and the customer list never landed while the products
    // (no such call) did - which is exactly what Mena's phone showed.
    const body = DATA.slice(DATA.indexOf("async function myRole"), DATA.indexOf("export function resetRoleCache"));
    expect(body).not.toMatch(/supabase\.auth\.getUser\(\)/);
    expect(body).toContain("storedUserId()");
    // And the remaining role read is bounded: it can never hold the list for ever.
    expect(body).toContain("ROLE_WAIT_MS");
    expect(body).toContain("Promise.race([");
  });

  it("بتنزّل الأعمدة اللي الشاشة والطبع بيقروها بس", () => {
    const cols = PARTY_DOWNLOAD_COLS.split(",").map((c) => c.trim());
    for (const keep of ["id", "name", "phone", "address", "opening_balance", "credit_limit", "price_list_id"]) {
      expect(cols).toContain(keep);
    }
    for (const drop of ["company_id", "created_by", "user_id"]) expect(cols).not.toContain(drop);
    // **أعمدة الموردين مش زي العملاء** (١٩ ديسمبر ٢٠٢٦): `credit_limit` مش موجود على `suppliers`،
    // فالقايمة بتتبني بـ`partyColumns(kind)` بدل ما تطلب عمود مش موجود في كل تنزيل.
    expect(DATA).toContain("const partyCols = partyColumns(kind);");
    expect(DATA).toContain('fetchAllRows<Party>(kind, partyCols, "name", true, signal)');
  });

  it("الخطوة موجودة في التنزيل باسمها", () => {
    expect(WARMUP).toContain('label: "العملاء"');
    expect(WARMUP).toContain('partiesQuery("customers")');
  });

  it("الخطوة اللي تفشل بتتسمّى، مش بتتعدّ بس", () => {
    expect(WARMUP).toContain("failedLabels.push(step.label)");
    expect(WARMUP).toContain('t("ما نزلش: {list} — جرّب تاني لما الشبكة تبقى أحسن."');
    expect(WARMUP).toContain("failedLabels,");
  });
});

describe("نداء القايمة", () => {
  beforeEach(() => {
    resetRoleCache();
    localStorage.clear();
  });

  it("بيقرا من السيرفر بمفتاح القايمة الصح", async () => {
    const q = partiesQuery("customers");
    expect(q.queryKey).toEqual(["customers"]);
    expect(typeof q.queryFn).toBe("function");
  });
});

describe("قايمة الفريق", () => {
  it("ما بتستناش auth.getUser قبل ما تقرا الأعضاء", async () => {
    const { teamQuery } = await import("./data");
    const src = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
    const body = src.slice(src.indexOf("export const teamQuery"), src.indexOf("export const teamQuery") + 1600);
    expect(body).not.toMatch(/await supabase\.auth\.getUser\(\)/);
    expect(body).toContain("storedUserId()");
    expect(teamQuery().queryKey).toEqual(["team"]);
  });
});
