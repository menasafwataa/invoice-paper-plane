import { servedCopiesSnapshot } from "./offline-cache";

/** «HH:MM» for today, «dd/MM HH:MM» for an earlier day. */
export function formatCopyTime(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  const p2 = (n: number) => String(n).padStart(2, "0");
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? hm : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${hm}`;
}

/**
 * When the oldest of these lists was last saved from the server, when any of them is being shown
 * from the copy on the device. undefined when every one of them is live. The paper says so next to
 * the balance, so a number from a copy is never read as a fresh one.
 */
export function copyAsOf(keys: string[]): string | undefined {
  const times = servedCopiesSnapshot()
    .filter((c) => keys.includes(c.key))
    .map((c) => c.savedAt);
  return times.length ? formatCopyTime(Math.min(...times)) : undefined;
}
