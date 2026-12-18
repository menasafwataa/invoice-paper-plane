import { beforeEach, describe, expect, it } from "vitest";
import {
  canChangeRole,
  canRemoveMember,
  capabilities,
  roleChangeRefusal,
  roleOf,
} from "./permissions";
import { enforceRoleScope, forgetRoleStamp, readRoleStamp } from "./role-scope";

/**
 * الصلاحيات: مالك / مدير / مندوب — مين يشوف إيه، ومين يغيّر إيه.
 * والقاعدة الأهم: جهاز نزل دوره لمندوب ما يفضلش شايل نسخة الشركة كلها.
 */

const ME = "user-me";
const OTHER = "user-other";

describe("what each role may do", () => {
  it("treats an unknown or missing role as a rep, never as an admin", () => {
    expect(roleOf(null)).toBe("rep");
    expect(roleOf(undefined)).toBe("rep");
    expect(roleOf("superuser")).toBe("rep");
    expect(capabilities(roleOf("nonsense")).manageTeam).toBe(false);
  });

  it("gives team management and targets to the owner only", () => {
    expect(capabilities("owner")).toMatchObject({ manageTeam: true, setTargets: true, seeAllDocuments: true });
    expect(capabilities("manager")).toMatchObject({ manageTeam: false, setTargets: false, seeAllDocuments: true });
    expect(capabilities("rep")).toMatchObject({ manageTeam: false, seeAllDocuments: false, seeRepReports: false });
  });

  it("lets only the owner change roles, and never through the owner's own row", () => {
    expect(canChangeRole("owner", "rep", "manager")).toBe(true);
    expect(canChangeRole("owner", "manager", "rep")).toBe(true);
    expect(canChangeRole("manager", "rep", "manager")).toBe(false);
    expect(canChangeRole("owner", "owner", "rep")).toBe(false);
    expect(canChangeRole("owner", "rep", "owner")).toBe(false);
    expect(roleChangeRefusal("manager", "rep", "manager")).toContain("صاحب الحساب");
    expect(roleChangeRefusal("owner", "rep", "owner")).toContain("نقل الملكية");
    expect(roleChangeRefusal("owner", "rep", "manager")).toBeNull();
  });

  it("never lets anyone remove themselves", () => {
    expect(canRemoveMember("owner", false)).toBe(true);
    expect(canRemoveMember("owner", true)).toBe(false);
    expect(canRemoveMember("manager", false)).toBe(false);
  });
});

describe("the device remembers the role and drops the copy it may no longer keep", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetRoleStamp(ME);
  });

  it("records the role on first open without touching anything", () => {
    expect(enforceRoleScope({ userId: ME, role: "manager", companyId: "co-1" })).toBe("first");
    expect(readRoleStamp(ME)).toMatchObject({ role: "manager", companyId: "co-1" });
  });

  it("keeps the copy when the role is unchanged", () => {
    enforceRoleScope({ userId: ME, role: "rep", companyId: "co-1" });
    expect(enforceRoleScope({ userId: ME, role: "rep", companyId: "co-1" })).toBe("kept");
  });

  it("clears the company copy when an admin becomes a rep", () => {
    enforceRoleScope({ userId: ME, role: "owner", companyId: "co-1" });
    expect(enforceRoleScope({ userId: ME, role: "rep", companyId: "co-1" })).toBe("cleared");
    expect(readRoleStamp(ME)?.role).toBe("rep");
  });

  it("clears it when the device moves to another company", () => {
    enforceRoleScope({ userId: ME, role: "owner", companyId: "co-1" });
    expect(enforceRoleScope({ userId: ME, role: "owner", companyId: "co-2" })).toBe("cleared");
  });

  it("does not clear anything when a rep is promoted", () => {
    enforceRoleScope({ userId: ME, role: "rep", companyId: "co-1" });
    expect(enforceRoleScope({ userId: ME, role: "manager", companyId: "co-1" })).toBe("kept");
  });
});
