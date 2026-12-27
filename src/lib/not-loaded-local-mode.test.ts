import { describe, expect, it, vi } from "vitest";

/**
 * **علامة «ما نزلتش» ما بتحبسش شاشة في الوضع المحلي** (٢٧ ديسمبر ٢٠٢٦، الوالد).
 *
 * العلامة بتتنضّف بس من مسارات التنزيل من السيرفر، ومفيش تنزيل في الوضع المحلي — فالعلم يفضل مرفوع
 * للأبد، وكل شاشة تقرا «الرصيد غير متاح» والرقم موجود على الجهاز.
 */
vi.mock("@/lib/local-only", () => ({ isLocalOnly: vi.fn(() => true) }));
vi.mock("@/lib/offline-cache", () => ({
  isNotLoaded: () => true,
  lastLiveAtSnapshot: () => 0,
  notLoadedVersionSnapshot: () => 1,
  servedCopiesSnapshot: () => [],
  subscribeLastLive: () => () => {},
  subscribeNotLoaded: () => () => {},
  subscribeServedCopies: () => () => {},
}));

import { isLocalOnly } from "@/lib/local-only";
import { renderHook } from "@testing-library/react";
import { useNotLoaded } from "./offline-status";

describe("useNotLoaded", () => {
  it("في الوضع المحلي: مفيش «ما نزلتش» — الجهاز هو المصدر", () => {
    (isLocalOnly as unknown as { mockReturnValue: (v: boolean) => void }).mockReturnValue(true);
    const { result } = renderHook(() => useNotLoaded("invoices"));
    expect(result.current).toBe(false);
  });

  it("بره الوضع المحلي: العلامة زي ما هي", () => {
    (isLocalOnly as unknown as { mockReturnValue: (v: boolean) => void }).mockReturnValue(false);
    const { result } = renderHook(() => useNotLoaded("invoices"));
    expect(result.current).toBe(true);
  });
});
