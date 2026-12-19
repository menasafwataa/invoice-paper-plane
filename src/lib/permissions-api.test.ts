/**
 * كاش الصلاحيات على الجهاز: الحكم بيتقرا من غير شبكة، والكتابة على السيرفر بترمي الخطأ
 * (مفيش طابور أوفلاين للصلاحيات — «هتتبعت لما النت يرجع» معناه إن صاحب الحساب فاكر إنه قفل مندوب).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const from = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => from(...a) },
}));

import {
  forgetPermissionCache,
  permissionAllowedOnDevice,
  permissionStateOnDevice,
  readPermissionCache,
  refreshMyPermissions,
  writePermissionCache,
} from "./permissions-api";
import { saveRoleOnDevice, forgetRoleOnDevice } from "./rep-scope";

const ME = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  localStorage.clear();
  forgetPermissionCache(ME);
  forgetRoleOnDevice();
  rpc.mockReset();
  from.mockReset();
});

describe("الحكم من الجهاز", () => {
  it("من غير كاش ومن غير دور = مش معروف (مش مقفول)", () => {
    expect(permissionStateOnDevice(ME, "customers")).toBe("unknown");
    expect(permissionAllowedOnDevice(ME, "customers")).toBe(false);
  });

  it("دور معروف من غير كاش = افتراضي الدور", () => {
    saveRoleOnDevice(ME, "rep");
    expect(permissionStateOnDevice(ME, "suppliers")).toBe("denied");
    expect(permissionStateOnDevice(ME, "customers")).toBe("allowed");
  });

  it("الكاش بيغلب الافتراضي، وبيتقرا بعد إعادة الفتح", () => {
    saveRoleOnDevice(ME, "rep");
    writePermissionCache(ME, { companyId: "co1", at: 5, rows: { suppliers: true, customers: false } });
    expect(permissionStateOnDevice(ME, "suppliers")).toBe("allowed");
    expect(permissionStateOnDevice(ME, "customers")).toBe("denied");
    expect(readPermissionCache(ME)?.rows["suppliers"]).toBe(true);
  });

  it("كل حساب بيشوف كاشه هو، والخروج بيمسحه", () => {
    writePermissionCache(ME, { companyId: "co1", at: 5, rows: { customers: true } });
    expect(readPermissionCache("other")).toBeNull();
    forgetPermissionCache(ME);
    expect(readPermissionCache(ME)).toBeNull();
  });

  it("بينزّل my_permissions() ويحفظها", async () => {
    rpc.mockResolvedValue({ data: [{ permission_key: "suppliers", allowed: true }, { permission_key: "profits", allowed: false }], error: null });
    const cache = await refreshMyPermissions(ME, "co1");
    expect(rpc).toHaveBeenCalledWith("my_permissions");
    expect(cache.rows).toEqual({ suppliers: true, profits: false });
    expect(permissionStateOnDevice(ME, "profits")).toBe("denied");
  });

  it("لو الدالة مش موجودة بيرجع لصفوف المستخدم نفسه، مش لـ«مسموح»", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "function not found" } });
    const eq = vi.fn().mockResolvedValue({ data: [{ permission_key: "cheques", allowed: false }], error: null });
    const select = vi.fn(() => ({ eq }));
    from.mockReturnValue({ select });
    const cache = await refreshMyPermissions(ME, "co1");
    expect(from).toHaveBeenCalledWith("user_permissions");
    expect(cache.rows).toEqual({ cheques: false });
  });
});
