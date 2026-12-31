import { describe, expect, it } from "vitest";
import { COMMANDS } from "./permission-catalog.generated";
import { COMMAND_KEYS, COMMAND_LABELS } from "./permission-command-keys";
import { allowedFor, commandState, screenState, type PermissionRows, type Person } from "./permission-matrix";

const rep: Person = { userId: "u1", name: "مندوب", role: "rep" };
const manager: Person = { userId: "u2", name: "مدير", role: "manager" };
const owner: Person = { userId: "u0", name: "المالك", role: "owner" };
const rows = (roles: Record<string, boolean> = {}, users: Record<string, boolean> = {}): PermissionRows => ({ roles, users });

describe("كل أمر في الكود ليه مفتاح مكتوب", () => {
  it("مفيش أمر من غير سطر في جدول المفاتيح", () => {
    const missing = COMMANDS.map((c) => c.id).filter((id) => !(id in COMMAND_KEYS));
    expect(missing).toEqual([]);
  });

  it("كل أمر ليه اسم عربي في الكشف", () => {
    const missing = COMMANDS.map((c) => c.id).filter((id) => !COMMAND_LABELS[id]);
    expect(missing).toEqual([]);
  });
});

describe("الحالات التلاتة", () => {
  it("المالك بيفتح كل حاجة", () => {
    const r = rows({ "rep:suppliers": false });
    expect(allowedFor(r, owner, "suppliers")).toBe(true);
    expect(screenState(r, owner, "settings", ["saveSettings"])).toBe("open");
  });

  it("شاشة مقفولة = مقفول", () => {
    expect(screenState(rows(), rep, "suppliers", [null])).toBe("closed");
  });

  it("شاشة مفتوحة وكل أوامرها مقفولة = يشوف بس", () => {
    const r = rows({ "rep:invoice_edit_delete": false });
    expect(screenState(r, rep, null, ["invoice_edit_delete", "invoice_edit_delete"])).toBe("view");
  });

  /**
   * **تعديل/حذف الفواتير مقفول افتراضيًا** (٣١ ديسمبر ٢٠٢٦، قرار الوالد): القرار المكتوب بيغلب
   * الافتراضي، والتسلسل بينزّل قفل المشرف للمندوب — فالافتراضي مقفول، والحذف ما بيتفتحش لحد من
   * غير منح صريح. (البين المطلوب على الحذف نفسه لسه ما اتبناش، وده الحارس لحد ما يتبني.)
   */
  it("تعديل/حذف الفواتير مقفول افتراضيًا للمندوب والمشرف", () => {
    expect(screenState(rows(), rep, null, ["invoice_edit_delete"])).toBe("view");
    const supervisor: Person = { userId: "u3", name: "مشرف", role: "supervisor" };
    expect(screenState(rows(), supervisor, null, ["invoice_edit_delete"])).toBe("view");
    // والمنح الصريح بيفتح.
    expect(screenState(rows({ "rep:invoice_edit_delete": true }), rep, null, ["invoice_edit_delete"])).toBe("open");
  });

  it("أمر واحد مفتوح = يفتح", () => {
    const r = rows({ "rep:invoice_edit_delete": true });
    expect(screenState(r, rep, null, ["invoice_edit_delete"])).toBe("open");
  });

  it("أمر مقفول في شاشة مفتوحة = يشوف بس، ومقفول في شاشة مقفولة = مقفول", () => {
    expect(commandState("open", false)).toBe("view");
    expect(commandState("view", false)).toBe("view");
    expect(commandState("closed", false)).toBe("closed");
    expect(commandState("closed", true)).toBe("open");
  });

  it("صف المستخدم بيغلب صف الدور", () => {
    const r = rows({ "rep:suppliers": false }, { "u1:suppliers": true });
    expect(allowedFor(r, rep, "suppliers")).toBe(true);
  });

  it("الافتراضي: المندوب مقفول عليه فواتير الشراء، المدير مفتوح له", () => {
    expect(allowedFor(rows(), rep, "purchase_invoices")).toBe(false);
    expect(allowedFor(rows(), manager, "purchase_invoices")).toBe(true);
    expect(screenState(rows(), rep, "purchase_invoices", [])).toBe("closed");
  });

  it("شاشة مالهاش مفتاح ومفيهاش أوامر = مفتوحة للكل", () => {
    expect(screenState(rows(), rep, null, [])).toBe("open");
  });
});
