/** قفل الرقم السري: العداد بيعيش بعد إغلاق البرنامج، مش في الشاشة. */
import { beforeEach, describe, expect, it } from "vitest";
import { PIN_MAX_TRIES, PIN_WAIT_SECONDS, clearPinFailures, pinWaitLeft, readPinGuard, recordPinFailure } from "./pin";

const ME = "user-1";

beforeEach(() => localStorage.clear());

describe("محاولات الرقم السري", () => {
  it("بتتسجل على الجهاز وتفضل بعد إعادة الفتح", () => {
    recordPinFailure(ME);
    recordPinFailure(ME);
    expect(readPinGuard(ME).fails).toBe(2);
  });

  it("بعد خمس محاولات فيه انتظار، والانتظار بيمنع المحاولة", () => {
    for (let i = 0; i < PIN_MAX_TRIES; i += 1) recordPinFailure(ME, 1000);
    const guard = readPinGuard(ME, 1000);
    expect(guard.until).toBe(1000 + PIN_WAIT_SECONDS * 1000);
    expect(pinWaitLeft(ME, 1000)).toBe(PIN_WAIT_SECONDS);
    expect(pinWaitLeft(ME, 1000 + (PIN_WAIT_SECONDS - 5) * 1000)).toBe(5);
  });

  it("الانتظار اللي خلص بيرجّع العداد صفر", () => {
    for (let i = 0; i < PIN_MAX_TRIES; i += 1) recordPinFailure(ME, 1000);
    expect(readPinGuard(ME, 1000 + PIN_WAIT_SECONDS * 1000).fails).toBe(0);
  });

  it("الفتح الصح بيمسح العداد", () => {
    recordPinFailure(ME);
    clearPinFailures(ME);
    expect(readPinGuard(ME).fails).toBe(0);
  });

  it("حساب تاني ما بيورثش محاولات حد", () => {
    recordPinFailure(ME);
    expect(readPinGuard("other").fails).toBe(0);
  });
});
