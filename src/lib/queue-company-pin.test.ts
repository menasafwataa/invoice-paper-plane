import { describe, it, expect, beforeEach } from "vitest";
import { resetPin, withServerBranch, type PinDeps } from "./branch-pin";

function deps(activeCompany: string, log: string[]): PinDeps {
  return {
    company: () => activeCompany,
    active: () => "br-1",
    set: async (company: string, branch: string) => {
      log.push(`${company}/${branch}`);
    },
  };
}

describe("الحركة المتراكمة بتتبعت على شركتها", () => {
  beforeEach(() => resetPin());

  it("حركة في شركة أ بتتبعت على أ والشركة النشطة ب", async () => {
    const log: string[] = [];
    let sentTo: string | null = null;
    await withServerBranch("br-1", async () => { sentTo = "أ"; }, deps("ب", log), "أ");
    expect(sentTo).toBe("أ");
    expect(log).toEqual(["أ/br-1"]);
  });

  it("من غير شركة مسجّلة (حركة قديمة) بتفضل على الشركة النشطة زي الأول", async () => {
    const log: string[] = [];
    await withServerBranch("br-1", async () => {}, deps("ب", log));
    expect(log).toEqual(["ب/br-1"]);
  });
});
