import { describe, expect, it } from "vitest";
import { tagParties } from "./balance-keys";
import { deviceBalancesFor } from "./party-balances";
import { partyBalanceMapOf } from "./pending";

/**
 * **أساس خريطة الشاشات = نفس محرّك `balancesOfParties`** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الخريطة اللي الرئيسية والأطراف والحسابات والتحصيلات بتعرضها كانت بتتبني بـ`devicePartyBalances` على
 * قوايم منفصلة (عملاء لوحدهم، موردين لوحدهم)، والكانون (`balancesOfParties` → `deviceBalancesFor`)
 * بيوحّد معرّف الطرف ويقسّم النوع من الصف نفسه. النتيجة: صف طرف مسجّل بمفتاح تاني (`clientId`/`qid`)
 * أو مورد من غير `party_type` كان ممكن يقرا رقمين — أو صفر — على شاشتين.
 *
 * الحارس ده بيثبّت القاعدة: في الوضع المحلي (الطابور فاضي، القاعدة مش مغطّية) الخريطة = الكانون.
 */
const customer = { id: "c1", name: "عميل", opening_balance: 50 } as never;
/** صف شايل مفتاح تاني غير `id` — الفواتير بتتكتب بيه. */
const aliased = { id: "c2", clientId: "x2", name: "عميل بمفتاح بديل", opening_balance: 0 } as never;
/** صف في قايمة الموردين من غير `party_type` — بيتحسب عميل (نفس قاعدة `devicePartyBalances`). */
const untyped = { id: "s1", name: "صف بلا نوع", opening_balance: 20 } as never;

const sale = (id: string, partyId: string, total: number) =>
  ({
    id,
    number: id,
    invoice_type: "credit_sale",
    party_id: partyId,
    party_name: "عميل",
    total,
    paid_amount: 0,
    created_at: "2026-12-27T09:00:00.000Z",
    invoice_items: [],
  }) as never;

const purchase = (id: string, partyId: string, total: number) =>
  ({
    id,
    number: id,
    invoice_type: "purchase",
    party_id: partyId,
    party_name: "مورد",
    total,
    paid_amount: 0,
    created_at: "2026-12-27T10:00:00.000Z",
    invoice_items: [],
  }) as never;

const invoices = [sale("inv-1", "c1", 30), sale("inv-2", "x2", 500), purchase("inv-3", "s1", 300)];
const parties = [customer, aliased, untyped];
/** الكانون بياخد الصفوف موسومة زي `readAll("parties")` — نفس اللي `deviceBase` بيعمله دلوقتي. */
const tagged = () => tagParties([customer, aliased], [untyped]);

const screensMap = () =>
  partyBalanceMapOf({
    server: { rows: [] } as never,
    serverInvoices: invoices,
    serverPayments: [],
    customers: [customer, aliased],
    suppliers: [untyped],
    counts: null,
    queue: [],
    writes: [],
    openings: new Map(),
    dbBalances: null,
  } as never).map;

describe("خريطة الشاشات من نفس محرّك الكانون", () => {
  it("نفس المفاتيح ونفس الأرقام زي `deviceBalancesFor` (الكانون)", () => {
    const screens = screensMap();
    const canon = deviceBalancesFor(tagged() as never, invoices as never, [] as never);
    expect([...screens.keys()].sort()).toEqual([...canon.keys()].sort());
    for (const [key, value] of canon) expect([key, screens.get(key)]).toEqual([key, value]);
  });

  it("الفاتورة المكتوبة بمفتاح بديل بتقع على صف الطرف مش على مفتاح شبح", () => {
    const screens = screensMap();
    expect(screens.get("customer:c2")).toBe(500);
    expect(screens.has("customer:x2")).toBe(false);
  });

  it("صف في قايمة الموردين من غير `party_type` بيفضل مورد (نوع القايمة) وافتتاحيه داخل", () => {
    const screens = screensMap();
    expect(screens.get("supplier:s1")).toBe(320);
    expect(screens.has("customer:s1")).toBe(false);
  });

  it("الافتتاحي داخل في الرقم", () => {
    expect(screensMap().get("customer:c1")).toBe(80);
  });

  it("قاعدة الجهاز لما تغطي الأرصدة هي الخريطة نفسها (الطابور فاضي)", () => {
    const db = new Map([
      ["customer:c1", 999],
      ["customer:c2", 1],
    ]);
    const view = partyBalanceMapOf({
      server: { rows: [] } as never,
      serverInvoices: [],
      serverPayments: [],
      customers: [],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      openings: new Map(),
      dbBalances: db,
    } as never);
    expect([...view.map.entries()]).toEqual([...db.entries()]);
  });
});
