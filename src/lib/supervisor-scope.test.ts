import { beforeEach, describe, expect, it } from "vitest";
import { readSupervisedReps, setSupervisedReps, supervisorSeesRep } from "./permissions-local";
import { capabilities, roleOf } from "./permissions";
import { permissionDefault } from "./permissions-device";

/**
 * **المشرف** (٢٥ ديسمبر ٢٠٢٦، قرار مينا): بيشوف المناديب المتعيّنين عليه بس.
 * **الافتراضي مافيش حد — مش الكل.** مشرف جديد ما بيشوفش ولا فاتورة لحد ما حد يعيّن له.
 */
const CO = "local-company-1";

beforeEach(() => localStorage.clear());

describe("نطاق المشرف", () => {
  it("مشرف بلا تعيين → ما يشوفش حد", () => {
    expect(readSupervisedReps(CO, "sup-1")).toEqual([]);
    expect(supervisorSeesRep(CO, "sup-1", "rep-1")).toBe(false);
  });

  it("مشرف له مندوب → يشوفه، ومش مندوب تاني", () => {
    setSupervisedReps(CO, "sup-1", ["rep-1"]);
    expect(supervisorSeesRep(CO, "sup-1", "rep-1")).toBe(true);
    expect(supervisorSeesRep(CO, "sup-1", "rep-2")).toBe(false);
  });

  it("مشرف تاني ما بياخدش مناديب غيره", () => {
    setSupervisedReps(CO, "sup-1", ["rep-1"]);
    setSupervisedReps(CO, "sup-2", ["rep-2"]);
    expect(readSupervisedReps(CO, "sup-2")).toEqual(["rep-2"]);
  });
});

describe("صلاحيات المشرف الافتراضية", () => {
  it("شغل مناديبه مفتوح، وفلوس الشركة مقفولة", () => {
    expect(permissionDefault("supervisor", "customers")).toBe(true);
    expect(permissionDefault("supervisor", "products")).toBe(true);
    expect(permissionDefault("supervisor", "stock")).toBe(true);
    expect(permissionDefault("supervisor", "reports")).toBe(true);
    expect(permissionDefault("supervisor", "suppliers")).toBe(false);
    expect(permissionDefault("supervisor", "purchase_cost")).toBe(false);
    expect(permissionDefault("supervisor", "profits")).toBe(false);
    expect(permissionDefault("supervisor", "backup")).toBe(false);
    expect(permissionDefault("supervisor", "users")).toBe(false);
    expect(permissionDefault("supervisor", "settings")).toBe(false);
  });

  it("مش مدير: ما بيشوفش مستندات الشركة كلها", () => {
    expect(capabilities("supervisor").seeAllDocuments).toBe(false);
    expect(capabilities("supervisor").seeRepReports).toBe(true);
    expect(capabilities("supervisor").manageTeam).toBe(false);
  });

  it("الدور بيتقري صح — مش بيرجع مندوب بالغلط", () => {
    expect(roleOf("supervisor")).toBe("supervisor");
  });
});
