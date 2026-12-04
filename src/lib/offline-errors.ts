/**
 * The one thing a screen or a save can say when the answer needs the connection.
 *
 * Two different situations look the same to the code and must not look the same to the person:
 * a save the server refused (a permission, a duplicate name) is a real answer and is shown as it
 * is, while a request that never reached the server is not an answer at all. Everything that
 * touches the network decides through here, so a lost connection never turns into
 * "تعذر الحفظ" with no way forward.
 */

/** Thrown by a screen whose figures cannot be worked out from what is saved on the device. */
export class NeedsConnectionError extends Error {
  constructor(message = "needs connection") {
    super(message);
    this.name = "NeedsConnectionError";
  }
}

export const isOnline = (): boolean => (typeof navigator === "undefined" ? true : navigator.onLine);

/** A failure of the connection, not a refusal by the server: PostgREST errors carry a code. */
export function isNetworkFailure(e: unknown): boolean {
  if (e instanceof NeedsConnectionError) return true;
  if (!isOnline()) return true;
  const err = e as { code?: string | null; message?: string } | null;
  return !err?.code && /fetch|network|timeout|load failed|abort|offline/i.test(String(err?.message ?? e));
}

/** The words for an action that needs the connection. Arabic is the key, like every other string. */
export const NEEDS_CONNECTION = "العملية دي محتاجة نت — جرّب لما الشبكة ترجع";
/** The words for a screen whose figures are not on the device. */
export const NEEDS_CONNECTION_PAGE = "الصفحة دي محتاجة نت";
