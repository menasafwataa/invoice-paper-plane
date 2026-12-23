/**
 * What the server's refusal means, in the user's words.
 *
 * Every save in the app ends in a toast, and a toast that says only «تعذر الحفظ» tells nobody
 * anything: a missing table, a missing value and a refused permission all looked the same, and
 * the one thing that would have named the cause was thrown away. So the code decides the words,
 * and a code nobody has met yet still shows itself, so a screenshot is enough to diagnose it.
 */

export type SaveErrorKind =
  | "duplicate"
  | "missingValue"
  | "refused"
  | "noTable"
  | "missingColumn"
  | "noFunction"
  | "badReference"
  | "unknown";

/** PostgREST/Postgres error code -> the kind of refusal it is. */
export function saveErrorKind(code: string | null | undefined): SaveErrorKind {
  switch ((code ?? "").toUpperCase()) {
    case "23505":
      return "duplicate";
    case "23502":
      return "missingValue";
    case "42501":
      return "refused";
    case "42P01":
    case "PGRST205":
      return "noTable";
    case "PGRST204":
      // PostgREST could not find a column this build sends: the database is behind the app.
      return "missingColumn";
    case "42883":
    case "PGRST202":
      return "noFunction";
    case "23503":
      return "badReference";
    default:
      return "unknown";
  }
}

/**
 * The Arabic line for a refusal. A duplicate is left to the caller, which has its own message.
 *
 * `serverMessage` is what the database itself said. For a code nobody has mapped — P0001 is a
 * RAISE from one of our own functions — that sentence is the only thing that names the cause, so it
 * is kept instead of being replaced by «تعذر الحفظ» and a code.
 */
export function saveErrorMessage(kind: SaveErrorKind, code?: string | null, serverMessage?: string | null): string {
  switch (kind) {
    case "missingValue":
      return "السجل ناقصه قيمة مطلوبة (زي الشركة) — الحفظ ما تمش.";
    case "refused":
      return "مش مسموح بالحفظ ده على حسابك — كلّم صاحب الحساب.";
    // نفس القاعدة: مفيش SQL ولا جداول ولا دوال في الكلام اللي بيتقال لصاحب المحل.
    case "noTable":
    case "missingColumn":
    case "noFunction":
      return "الحفظ مش جاهز على السيرفر لسه — كلّم الدعم.";
    case "badReference":
      return "السجل مربوط بحاجة مش موجودة على السيرفر.";
    case "duplicate":
      return "الاسم موجود بالفعل — اختار اسم تاني.";
    default: {
      const said = String(serverMessage ?? "").trim();
      // نص السيرفر الإنجليزي ما يوصلش للشاشة؛ العربي اللي البرنامج نفسه بيرفعه يفضل زي ما هو.
      if (said && /[\u0600-\u06FF]/.test(said)) return `تعذر الحفظ: ${said.slice(0, 200)}`;
      if (said) console.warn("[save]", said.slice(0, 400), code ?? "");
      return "تعذر الحفظ — جرّب تاني، ولو اتكررت كلّم الدعم";
    }
  }
}

/** How long a save waits for the server before the invoice is kept on the device instead. */
export const SAVE_WAIT_MS = 8000;

/** The server did not answer in time. The answer is unknown: the invoice may or may not be in. */
export class SaveWaitError extends Error {
  constructor() {
    super("save timed out");
  }
}

/** Runs a request but gives up waiting after ms. The request itself is not cancelled. */
export function withSaveDeadline<T>(request: Promise<T>, ms: number = SAVE_WAIT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SaveWaitError()), ms);
    request.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * True only when the database itself refused the data (a rule, a missing value, a permission), so
 * sending it again can never work. Everything else (a lost connection, a timeout, a gateway error,
 * a response that never came) leaves the answer unknown, and the invoice stays on the device.
 */
export function isDefiniteRejection(e: unknown): boolean {
  const code = String((e as { code?: unknown } | null)?.code ?? "").toUpperCase();
  return /^(P0001|22\d{3}|23\d{3}|42\d{3}|PGRST20\d)$/.test(code);
}
