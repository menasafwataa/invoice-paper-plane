/** A name the way the database compares it: trimmed, spaces collapsed, case ignored. */
export const normName = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Whether another row already carries this name. Asked on the device, at the moment he taps save,
 * so a duplicate is refused before anything is written and he can fix it while he is still there.
 */
export function nameTaken(rows: Array<{ id: string; name: string }>, name: string, exceptId?: string | null): boolean {
  const n = normName(name);
  if (!n) return false;
  return rows.some((r) => r.id !== exceptId && normName(r.name) === n);
}
