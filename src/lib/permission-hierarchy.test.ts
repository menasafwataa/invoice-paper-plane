import { describe, expect, it } from "vitest";
import { allowedFor, type Person } from "./permission-matrix";

/**
 * **دور أدنى ما يملكش حاجة مش عند اللي فوقه** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc367: المندوب عنده
 * «تعديل وحذف الفواتير» ✓ والمشرف ✗ — ونفس الحالة في ٣ مفاتيح تانية).
 */
const person = (role: Person["role"]): Person => ({ userId: `u-${role}`, name: role, role });

describe("ترتيب الأدوار في الصلاحيات", () => {
  it("مندوب عنده مفتاح والمشرف لأ ⇒ المندوب مقفول", () => {
    const rows = { roles: { "rep:invoice_edit_delete": true, "supervisor:invoice_edit_delete": false }, users: {} };
    expect(allowedFor(rows, person("rep"), "invoice_edit_delete")).toBe(false);
  });

  it("المشرف عنده والمندوب لأ ⇒ المشرف مفتوح", () => {
    const rows = { roles: { "supervisor:invoice_edit_delete": true, "rep:invoice_edit_delete": false }, users: {} };
    expect(allowedFor(rows, person("supervisor"), "invoice_edit_delete")).toBe(true);
    expect(allowedFor(rows, person("rep"), "invoice_edit_delete")).toBe(false);
  });

  it("المالك دايماً مفتوح", () => {
    const rows = { roles: { "owner:anything": false }, users: {} };
    expect(allowedFor(rows, person("owner"), "anything")).toBe(true);
  });
});
