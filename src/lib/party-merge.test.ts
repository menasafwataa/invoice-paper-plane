import { describe, expect, it } from "vitest";
import { mergeById, mergeByIdSlow } from "./party-merge";

/**
 * **شرط الدخول لتحسين شاشة الفاتورة** (٢٧ ديسمبر ٢٠٢٦): نفس مجموعة المستندات بالحرف. الاختبار
 * بيقارن الدمج الجديد بالقديم على بيانات فيها فاتورة + مرتجع + سندات + صف طابور، وبيعيد الحساب على
 * قايمة فيها تكرار حقيقي (نفس الفاتورة من الجهاز ومن السيرفر ومن الطابور).
 */
type Row = { id: string; party_id?: string; invoice_type?: string; total?: number };

const device: Row[] = [
  { id: "inv-1", party_id: "p1", invoice_type: "cash_sale", total: 1000 },
  { id: "inv-2", party_id: "p1", invoice_type: "credit_sale", total: 500 },
];
const fromServer: Row[] = [
  { id: "inv-2", party_id: "p1", invoice_type: "credit_sale", total: 500 },
  { id: "ret-1", party_id: "p1", invoice_type: "sale_return", total: 100 },
];
const queued: Row[] = [
  { id: "inv-3", party_id: "p1", invoice_type: "cash_sale", total: 450 },
  { id: "inv-1", party_id: "p1", invoice_type: "cash_sale", total: 1000 },
];
const local: Row[] = [{ id: "inv-1", party_id: "p1", invoice_type: "cash_sale", total: 1000 }];

describe("mergeById", () => {
  it("بيعطي نفس نتيجة الدمج القديم بالحرف", () => {
    const fast = mergeById(local, fromServer, device, queued);
    const slow = mergeByIdSlow(local, fromServer, device, queued);
    expect(fast).toEqual(slow);
    expect(fast.map((r) => r.id)).toEqual(["inv-1", "inv-2", "ret-1", "inv-3"]);
  });

  it("أول ظهور هو اللي يفضل، زي findIndex", () => {
    const first = { id: "a", total: 1 };
    const later = { id: "a", total: 2 };
    expect(mergeById([first], [later])).toEqual([first]);
    expect(mergeByIdSlow([first], [later])).toEqual([first]);
  });

  it("بيتجاهل الصفوف بلا معرّف في الاتنين", () => {
    const rows: Row[] = [{ id: "" }, { id: "b" }];
    expect(mergeById(rows)).toEqual(mergeByIdSlow(rows));
  });

  it("رصيد الطرف من القايمة المدمجة زي القديم على نفس البيانات", () => {
    const sum = (rows: Row[]) => rows.filter((r) => r.invoice_type !== "sale_return").reduce((s, r) => s + (r.total ?? 0), 0);
    const returns = (rows: Row[]) => rows.filter((r) => r.invoice_type === "sale_return").reduce((s, r) => s + (r.total ?? 0), 0);
    const fast = mergeById(local, fromServer, device, queued);
    const slow = mergeByIdSlow(local, fromServer, device, queued);
    expect(sum(fast) - returns(fast)).toBe(sum(slow) - returns(slow));
    expect(sum(fast) - returns(fast)).toBe(1000 + 500 + 450 - 100);
  });
});
