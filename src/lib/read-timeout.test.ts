import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useReadTimeout } from "./read-timeout";

describe("مهلة القراءة", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("بتفضل بتستنى قبل المهلة", () => {
    const { result } = renderHook(() => useReadTimeout("inv-1", 2000));
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(1999));
    expect(result.current).toBe(false);
  });

  it("بعد المهلة بتخلص وما بترجعش تستنى لنفس الفاتورة مهما أعادت القراءة", () => {
    const { result, rerender } = renderHook(({ k }) => useReadTimeout(k, 2000), {
      initialProps: { k: "inv-1" },
    });
    act(() => void vi.advanceTimersByTime(2000));
    expect(result.current).toBe(true);
    // القراءة رجعت تنتظر: الـhook أعاد الرسم كتير — الوقت خلص خلاص لهذه الفاتورة.
    for (let i = 0; i < 5; i += 1) rerender({ k: "inv-1" });
    expect(result.current).toBe(true);
    act(() => void vi.advanceTimersByTime(60000));
    expect(result.current).toBe(true);
  });

  it("فاتورة تانية بتبدأ عدّ جديد", () => {
    const { result, rerender } = renderHook(({ k }) => useReadTimeout(k, 2000), {
      initialProps: { k: "inv-1" },
    });
    act(() => void vi.advanceTimersByTime(2000));
    expect(result.current).toBe(true);
    rerender({ k: "inv-2" });
    expect(result.current).toBe(false);
    act(() => void vi.advanceTimersByTime(2000));
    expect(result.current).toBe(true);
  });
});
