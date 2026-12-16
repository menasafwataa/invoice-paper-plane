import { beforeEach, describe, expect, it } from "vitest";
import { clearResumeMarker, progressText, readResumeMarker, resumeFrom, writeResumeMarker } from "./resumable-list";

describe("إكمال التنزيل من حيث وقف", () => {
  beforeEach(() => localStorage.clear());

  it("بيكمّل من آخر صف وصل", () => {
    expect(resumeFrom({ rows: 4000, expected: 10695, at: 1 }, 4000, 10695)).toBe(4000);
  });
  it("النسخة على الجهاز أقصر من المسودة: يبدأ من الأول", () => {
    expect(resumeFrom({ rows: 4000, expected: 10695, at: 1 }, 2000, 10695)).toBe(0);
  });
  it("عدّاد السيرفر اتغيّر: يبدأ من الأول", () => {
    expect(resumeFrom({ rows: 4000, expected: 10695, at: 1 }, 4000, 10701)).toBe(0);
  });
  it("مفيش مسودة: من الأول", () => {
    expect(resumeFrom(null, 500, 1000)).toBe(0);
  });
  it("المسودة بتتحفظ وتتمسح", () => {
    writeResumeMarker("u1", "invoices", { rows: 3000, expected: 10695, at: 5 });
    expect(readResumeMarker("u1", "invoices")?.rows).toBe(3000);
    clearResumeMarker("u1", "invoices");
    expect(readResumeMarker("u1", "invoices")).toBeNull();
  });
  it("التقدّم مقروء", () => {
    expect(progressText(3000, 10695)).toBe("3000 / 10695");
    expect(progressText(3000, null)).toBe("3000");
  });
});
