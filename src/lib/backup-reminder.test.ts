import { beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_EVERY_DAYS,
  BACKUP_SNOOZE_HOURS,
  noteBackupTaken,
  readLastBackup,
  shouldRemindAboutBackup,
  snoozeBackupReminder,
} from "./backup-reminder";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const T0 = 1_800_000_000_000;

describe("the weekly backup reminder", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("stays quiet until there is work worth copying", () => {
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0, hasDocuments: false })).toBe(false);
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0, hasDocuments: true })).toBe(true);
  });

  it("counts from the last copy he really took, not from install", () => {
    noteBackupTaken("u1", T0);
    expect(readLastBackup("u1")).toBe(T0);
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0 + 6 * DAY, hasDocuments: true })).toBe(false);
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0 + BACKUP_EVERY_DAYS * DAY, hasDocuments: true })).toBe(true);
  });

  it("does not come back on the same day after «بعدين»", () => {
    snoozeBackupReminder("u1", T0);
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0 + HOUR, hasDocuments: true })).toBe(false);
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0 + BACKUP_SNOOZE_HOURS * HOUR, hasDocuments: true })).toBe(true);
  });

  it("goes quiet the moment a copy is taken, even a snoozed one", () => {
    snoozeBackupReminder("u1", T0);
    noteBackupTaken("u1", T0 + HOUR);
    expect(shouldRemindAboutBackup({ userId: "u1", now: T0 + 2 * HOUR, hasDocuments: true })).toBe(false);
  });

  it("keeps one account's copy away from another's", () => {
    noteBackupTaken("u1", T0);
    expect(shouldRemindAboutBackup({ userId: "u2", now: T0 + HOUR, hasDocuments: true })).toBe(true);
  });

  it("takes a copy made outside the reminder as the start of the week", () => {
    expect(
      shouldRemindAboutBackup({ userId: "u1", now: T0 + 2 * DAY, hasDocuments: true, lastBackupAt: T0 }),
    ).toBe(false);
  });
});
