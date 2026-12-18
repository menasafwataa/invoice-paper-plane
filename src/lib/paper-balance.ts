import { servedCopiesSnapshot } from "./offline-cache";
import { cairoDay } from "./cairo-time";

/** «HH:MM» for today, «dd/MM HH:MM» for an earlier day. */
export function formatCopyTime(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  const p2 = (n: number) => String(n).padStart(2, "0");
  // الساعة بتوقيت القاهرة، زي باقي الشاشات: موبايل بتوقيت تاني كان بيقول «امبارح» لنسخة النهاردة.
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  const sameDay = cairoDay(d) === cairoDay(now);
  return sameDay ? hm : `${cairoDay(d).slice(8, 10)}/${cairoDay(d).slice(5, 7)} ${hm}`;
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
