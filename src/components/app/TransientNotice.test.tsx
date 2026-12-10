import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTICE_FADE_MS, NOTICE_HOLD_MS, NOTICE_RELEASE_GRACE_MS, useTransientNotice } from "./TransientNotice";

const hook = (active: boolean) => renderHook(({ a }) => useTransientNotice(a), { initialProps: { a: active } });

describe("useTransientNotice", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows for two seconds, fades for a quarter of a second, then leaves", () => {
    const { result, rerender } = hook(false);
    expect(result.current.shown).toBe(false);

    rerender({ a: true });
    expect(result.current.shown).toBe(true);
    expect(result.current.fading).toBe(false);

    act(() => {
      vi.advanceTimersByTime(NOTICE_HOLD_MS - 1);
    });
    expect(result.current.fading).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.fading).toBe(true);
    expect(result.current.shown).toBe(true);

    act(() => {
      vi.advanceTimersByTime(NOTICE_FADE_MS);
    });
    expect(result.current.shown).toBe(false);
    expect(result.current.fading).toBe(false);
  });

  it("stays gone while the condition stays true", () => {
    const { result } = hook(true);
    expect(result.current.shown).toBe(true);
    act(() => {
      vi.advanceTimersByTime(NOTICE_HOLD_MS + NOTICE_FADE_MS + 60_000);
    });
    expect(result.current.shown).toBe(false);
  });

  it("comes back when the condition becomes true again after being false", () => {
    const { result, rerender } = hook(true);
    act(() => {
      vi.advanceTimersByTime(NOTICE_HOLD_MS + NOTICE_FADE_MS);
    });
    expect(result.current.shown).toBe(false);

    rerender({ a: false });
    expect(result.current.shown).toBe(false);

    rerender({ a: true });
    expect(result.current.shown).toBe(true);
    act(() => {
      vi.advanceTimersByTime(NOTICE_HOLD_MS + NOTICE_FADE_MS);
    });
    expect(result.current.shown).toBe(false);
  });

  it("goes at once when the condition turns false", () => {
    const { result, rerender } = hook(true);
    expect(result.current.shown).toBe(true);
    rerender({ a: false });
    expect(result.current.shown).toBe(false);
    expect(result.current.fading).toBe(false);
  });

  it("stays up while it is held, and fades a grace later when released", () => {
    const { result } = hook(true);
    act(() => {
      result.current.hold();
    });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(result.current.shown).toBe(true);
    expect(result.current.fading).toBe(false);

    act(() => {
      result.current.release();
    });
    act(() => {
      vi.advanceTimersByTime(NOTICE_RELEASE_GRACE_MS);
    });
    expect(result.current.fading).toBe(true);
    act(() => {
      vi.advanceTimersByTime(NOTICE_FADE_MS);
    });
    expect(result.current.shown).toBe(false);
  });
});
