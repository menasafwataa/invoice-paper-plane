import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الفرع الضايع بيتسترجع من مستندات الجهاز** (٢٨ ديسمبر ٢٠٢٦).
 *
 * عيب تصفير الفرع اتصلح، بس الإصلاح بيمنع الفقد مش بيرجّع فرعًا ضاع. الاختبارات دي بتثبت إن
 * الاسترجاع بيمشي على دليل الجهاز نفسه، وإنه بيسيب الفرع فاضي لما المستندات شايلة أكتر من فرع
 * (الاختيار مش اختيار الجهاز).
 */
const queue = vi.hoisted(() => ({ rows: [] as Array<{ localId: string; branchId?: string }> }));

vi.mock("./offline-queue", () => ({ readQueue: () => queue.rows }));
vi.mock("./offline-cache", () => ({ readOfflineEntry: async () => undefined }));

import { recoverBranchFromDevice, singleBranchIn } from "./branch-recover";
import { forgetScope, storedBranchId } from "./scope";

const U = "u-branch-recover";
const seedScope = (company: string, branch: string | null) => {
  localStorage.setItem(`scope-v1:${U}`, JSON.stringify({ company_id: company, branch_id: branch }));
  forgetScope();
};

beforeEach(() => {
  localStorage.clear();
  forgetScope();
  queue.rows = [];
});

describe("singleBranchIn: الفرع الوحيد على مستندات صاحب الجهاز", () => {
  it("بيرجّع الفرع لما كل المستندات على فرع واحد", () => {
    expect(singleBranchIn([{ branch_id: "B" }, { branch_id: "B" }, { branch_id: null }], U)).toBe("B");
  });

  it("بيسيبها فاضية لما فيه أكتر من فرع — الاختيار مش اختيار الجهاز", () => {
    expect(singleBranchIn([{ branch_id: "B" }, { branch_id: "C" }], U)).toBeNull();
  });

  it("مستندات مندوب تاني ما بتقولش حاجة عن فرع الجهاز ده", () => {
    expect(singleBranchIn([{ branch_id: "B", created_by: "other" }], U)).toBeNull();
    expect(singleBranchIn([{ branch_id: "B", created_by: U }], U)).toBe("B");
  });
});

describe("recoverBranchFromDevice", () => {
  it("بياخد الفرع من صف الطابور ويكتبه في نطاق الجهاز", async () => {
    seedScope("c1", null);
    queue.rows = [{ localId: "L1", branchId: "B" }];
    expect(await recoverBranchFromDevice(U)).toBe("B");
    expect(storedBranchId(U)).toBe("B");
  });

  it("ما بيمسحش فرعًا موجود", async () => {
    seedScope("c1", "A");
    queue.rows = [{ localId: "L1", branchId: "B" }];
    expect(await recoverBranchFromDevice(U)).toBeNull();
    expect(storedBranchId(U)).toBe("A");
  });

  it("من غير شركة محفوظة ما بيكتبش حاجة", async () => {
    localStorage.setItem(`scope-v1:${U}`, JSON.stringify({ company_id: "none", branch_id: null }));
    forgetScope();
    queue.rows = [{ localId: "L1", branchId: "B" }];
    expect(await recoverBranchFromDevice(U)).toBeNull();
  });

  it("من غير أي دليل بيسيب الفرع فاضي", async () => {
    seedScope("c1", null);
    expect(await recoverBranchFromDevice(U)).toBeNull();
    expect(storedBranchId(U)).toBeNull();
  });
});
