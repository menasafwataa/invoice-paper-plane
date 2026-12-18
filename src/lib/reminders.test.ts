import { beforeEach, describe, expect, it } from "vitest";
import {
  dueForReminder,
  forgetReminders,
  lastReminded,
  markReminded,
  readPrefs,
  savePrefs,
  shouldAutoOpen,
  markAutoOpened,
  todayReminders,
} from "./reminders";

const row = (id: string, owed: number, daysLate: number, phone: string | null = "0100000000") => ({
  id,
  name: `عميل ${id}`,
  phone,
  owed,
  daysLate,
});

describe("تذكيرات النهاردة", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetReminders();
  });

  it("اللي عليه فلوس بس، والأقدم الأول", () => {
    const list = todayReminders([row("a", 100, 5), row("b", 500, 40), row("c", 0, 90)], "2026-12-18");
    expect(list.map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("العميل اللي اتكلمنا معاه النهاردة أو امبارح ما يظهرش", () => {
    markReminded("a", "2026-12-18");
    markReminded("b", "2026-12-17");
    const list = todayReminders([row("a", 100, 5), row("b", 200, 6), row("c", 300, 7)], "2026-12-18");
    expect(list.map((r) => r.id)).toEqual(["c"]);
  });

  it("بعد يومين يرجع يظهر تاني", () => {
    markReminded("a", "2026-12-16");
    expect(dueForReminder(lastReminded("a"), "2026-12-18")).toBe(true);
    expect(todayReminders([row("a", 100, 5)], "2026-12-18")).toHaveLength(1);
  });

  it("عميل عمره ما اتكلمنا معاه يظهر فورًا", () => {
    expect(dueForReminder(null, "2026-12-18")).toBe(true);
  });

  it("الساعة الافتراضية ١٠ صباحًا، والقايمة بتفتح لوحدها بس لو الإشعارات مرفوضة", () => {
    expect(readPrefs().hour).toBe(10);
    expect(shouldAutoOpen("2026-12-18")).toBe(false);
    savePrefs({ notificationDenied: true });
    expect(shouldAutoOpen("2026-12-18")).toBe(true);
    markAutoOpened("2026-12-18");
    expect(shouldAutoOpen("2026-12-18")).toBe(false);
    expect(shouldAutoOpen("2026-12-19")).toBe(true);
  });
});
