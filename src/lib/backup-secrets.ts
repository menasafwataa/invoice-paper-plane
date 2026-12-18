/**
 * What a backup file must never carry.
 *
 * A backup travels through WhatsApp and sits in shared folders. Two kinds of thing stay out:
 * - app_pin_hash: it is a way into the app, not data.
 * - rep_code / manager_code: with these anyone holding the file can join the company. They can be
 *   regenerated from the app at any time, so losing them costs nothing.
 */
export const SECRET_COLUMNS = ["app_pin_hash", "rep_code", "manager_code"] as const;

export function withoutSecrets<T extends Record<string, unknown>>(row: T): T {
  const copy = { ...row };
  for (const key of SECRET_COLUMNS) delete copy[key];
  return copy;
}
