import type { AppSettings } from "@/lib/types";
import { saveSettings } from "@/lib/data";

/**
 * Settings are this phone's own preferences, so they are saved here first and sent when they can
 * be. Waiting on a request before saying "saved" turned a local preference into a failure the
 * moment the network was gone, and the message it showed («تعذر حفظ الإعدادات») said nothing
 * about which part failed or why.
 */
export type SettingsPatch = Partial<Omit<AppSettings, "user_id">>;

const key = (userId: string) => `mandoob-settings-pending:${userId}`;

export function readPendingSettings(userId: string): SettingsPatch | null {
  try {
    const raw = localStorage.getItem(key(userId));
    return raw ? (JSON.parse(raw) as SettingsPatch) : null;
  } catch {
    return null;
  }
}

export function queueSettings(userId: string, patch: SettingsPatch): void {
  const merged = { ...(readPendingSettings(userId) ?? {}), ...patch };
  try {
    localStorage.setItem(key(userId), JSON.stringify(merged));
  } catch {
    // Not being able to remember it only means the server keeps the older value.
  }
}

/** Drops the keys that just reached the server, leaving anything else still waiting. */
export function settleSettings(userId: string, patch: SettingsPatch): void {
  const pending = readPendingSettings(userId);
  if (!pending) return;
  for (const k of Object.keys(patch)) delete pending[k as keyof SettingsPatch];
  try {
    if (Object.keys(pending).length === 0) localStorage.removeItem(key(userId));
    else localStorage.setItem(key(userId), JSON.stringify(pending));
  } catch {
    // ignore
  }
}

/** Sends what was saved with no connection. True when nothing is left waiting. */
export async function flushSettings(userId: string): Promise<boolean> {
  const pending = readPendingSettings(userId);
  if (!pending) return true;
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  try {
    await saveSettings(pending);
    settleSettings(userId, pending);
    return true;
  } catch {
    return false;
  }
}
