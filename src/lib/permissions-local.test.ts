import { beforeEach, describe, expect, it } from "vitest";
import { clearLocalUser, localEffective, readLocalMatrix, setLocalPermission } from "./permissions-local";

/**
 * **الصلاحيات بتتحفظ على الجهاز** (٢٥ ديسمبر ٢٠٢٦، سكرين شوت مينا: «مش قادر أحفظ الصلاحية — محتاج نت»).
 *
 * الشاشة كانت بتحفظ `upsert` على السيرفر وبس. البرنامج محلي بالكامل (والسيرفر ٥٣٠)، فكل دوسة على
 * مفتاح كانت ترمي، المفتاح يرجع لمكانه، والرسالة تقول «مفيش حاجة اتغيرت» — والشاشة دي مالهاش أي
 * حاجة على السيرفر أصلًا.
 */
const CO = "local-company-1";

beforeEach(() => localStorage.clear());

describe("مصفوفة الصلاحيات على الجهاز", () => {
  it("قفل مفتاح لدور بيتحفظ وبيتقري", () => {
    setLocalPermission(CO, "role", "rep", "suppliers.view", false);
    expect(readLocalMatrix(CO).roles["rep:suppliers.view"]).toBe(false);
  });

  it("وبيفضل بعد ما الشاشة تتقفل وتتفتح (قراءة جديدة من التخزين)", () => {
    setLocalPermission(CO, "role", "rep", "profits.view", false);
    const again = readLocalMatrix(CO);
    expect(again.roles["rep:profits.view"]).toBe(false);
  });

  it("صلاحية الشخص بتسبق صلاحية دوره", () => {
    setLocalPermission(CO, "role", "rep", "reports.view", true);
    setLocalPermission(CO, "user", "u-9", "reports.view", false);
    expect(localEffective(readLocalMatrix(CO), "u-9", "rep")["reports.view"]).toBe(false);
    expect(localEffective(readLocalMatrix(CO), "u-8", "rep")["reports.view"]).toBe(true);
  });

  it("مسح استثناءات شخص بيرجّعه لدوره — وما بيمسحش غيره", () => {
    setLocalPermission(CO, "user", "u-9", "reports.view", false);
    setLocalPermission(CO, "user", "u-8", "profits.view", false);
    clearLocalUser(CO, "u-9");
    const m = readLocalMatrix(CO);
    expect(m.users["u-9:reports.view"]).toBeUndefined();
    expect(m.users["u-8:profits.view"]).toBe(false);
  });

  it("شركة تانية مالهاش نفس المفاتيح", () => {
    setLocalPermission(CO, "role", "rep", "suppliers.view", false);
    expect(readLocalMatrix("local-company-2").roles["rep:suppliers.view"]).toBeUndefined();
  });
});
