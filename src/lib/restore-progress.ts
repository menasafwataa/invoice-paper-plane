import { DEVICE_COPIES } from "./backup";

export interface RestoreProgress {
  at: number;
  label: string;
  done: string[];
  remaining: string[];
  total: number;
}

const KEY = (userId: string) => `restore-progress-v1:${userId}`;

export function restoreTables(): string[] {
  return [...Object.keys(DEVICE_COPIES), "invoice_items", "app_settings", "branches"];
}

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readRestoreProgress(userId: string): RestoreProgress | null {
  if (!userId) return null;
  try {
    const raw = store()?.getItem(KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RestoreProgress;
    if (!parsed || !Array.isArray(parsed.remaining) || !Array.isArray(parsed.done)) return null;
    if (parsed.remaining.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeRestoreProgress(userId: string, progress: RestoreProgress): void {
  if (!userId) return;
  try {
    store()?.setItem(KEY(userId), JSON.stringify(progress));
  } catch {
    /* الحالة مساعدة، مش شرط للاسترجاع */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}

export function clearRestoreProgress(userId: string): void {
  if (!userId) return;
  try {
    store()?.removeItem(KEY(userId));
  } catch {
    /* noop */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}

export function restoreProgressText(p: RestoreProgress): string {
  return `اتعمل ${p.done.length} من ${p.total}`;
}
