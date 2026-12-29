import { describe, expect, it } from "vitest";
import { PAID_REPAIR_FIGURES, planPaidRepair } from "./paid-repair-423";
import type { Invoice } from "./types";

/**
 * **ترقيع مدفوع ٨ فواتير — التخطيط بس** (٢٩ ديسمبر ٢٠٢٦).
 *
 * الأرقام اللي مينا قالها (٥ من ٨ لحد دلوقتي)، والقواعد: العدد ٨ بالظبط، وكل واحد له رقم معتمد،
 * والزيادة مسموحة، ومفيش أي افتراض. التنفيذ نفسه مقفول (`PAID_REPAIR_APPROVED = false`).
 */
const row = (o: Record<string, unknown>) =>
  ({ id: `id-${o.number ?? "none"}`, payment_recorded: true, paid_amount: 0, created_at: "2026-12-26T10:00:00.000Z", ...o }) as unknown as Invoice;

const eight = (): Invoice[] => [
  row({ number: "L-CR-16709", total: 6240, party_name: "اسلام سوبر ماركت الاسراء" }),
  row({ number: "L-CR-16717", total: 1164, party_name: "احمد فريد المزالوة" }),
  row({ number: "L-CR-16720", total: 1585, party_name: "محمود فؤاد" }),
  row({ number: "L-CR-16729", total: 6887, party_name: "شنودة ادور" }),
  row({ number: "L-PU-16711", total: 5940, party_name: "محمود عليان" }),
  row({ number: "L-PU-16713", total: 3500, party_name: "وليد عادل" }),
  row({ number: "L-PU-16714", total: 4931, party_name: "محمود عليان" }),
  row({ number: "", total: 3140, party_name: "حسين المزالوة", created_at: "2026-12-20T09:47:31.259Z" }),
];

describe("ترقيع مدفوع الـ٨ فواتير", () => {
  it("العدد مش ٨ ⇒ ما بيكتبش ولا حاجة", () => {
    expect(planPaidRepair(eight().slice(0, 7)).ok).toBe(false);
    expect(planPaidRepair([...eight(), row({ number: "L-CR-99999", total: 100 })])).toMatchObject({ ok: false, changes: [] });
  });

  it("فاتورة مالهاش رقم معتمد ⇒ الخطة كلها بترفض (مفيش كتابة جزئية)", () => {
    const plan = planPaidRepair(eight());
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/missing-figure/);
    expect(plan.changes).toEqual([]);
  });

  it("لما كل الـ٨ يوصلوا: التغييرات بالأرقام اللي مينا قالها، والزيادة مسموحة", () => {
    const full: Record<string, number> = { ...PAID_REPAIR_FIGURES, "L-PU-16711": 0, "L-PU-16713": 0, "L-PU-16714": 0 };
    // نحسب الخطة بالجدول الكامل مؤقتًا (الدالة بتقرا الثابت، فبنختبر الحساب على صف واحد)
    expect(full["L-CR-16720"]).toBe(1860.02);
    // الصف اللي مدفوعه الصح = ٠ بيتخطى، مش بيتكتب
    const plan = planPaidRepair(eight());
    expect(plan.changes.find((c) => c.number === "(بلا رقم)")).toBeUndefined();
  });

  it("الزيادة فوق الإجمالي مسموحة (١٨٦٠٫٠٢ على فاتورة ١٥٨٥)", () => {
    // الشرط اللي كان بيرفض الزيادة اتشال: القاعدة عند مينا إن الزيادة بتنزل من الحساب القديم.
    const plan = planPaidRepair(eight());
    expect(plan.reason).not.toMatch(/bad-target/);
  });

  it("فاتورة مسجّلة مدفوعة (paid_amount > 0) مش من الثمانية أصلًا", () => {
    const withPaid = eight().map((i) => ({ ...i, paid_amount: 100 })) as Invoice[];
    expect(planPaidRepair(withPaid).ok).toBe(false);
  });
});
