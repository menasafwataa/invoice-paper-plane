/**
 * Where the customer order page lives.
 *
 * The app on the phone is local files, so a link the customer opens must point at the hosted web
 * build of the same program. Change this one line when the page moves host.
 */
export const PUBLIC_ORDER_BASE = "https://menasafwataa.github.io/Almandoub-app";

/** The link a customer opens: no account, no install. Null until the company has a token. */
export function publicOrderLink(token: string | null | undefined): string | null {
  const clean = (token ?? "").trim();
  return clean ? `${PUBLIC_ORDER_BASE}/order/${clean}` : null;
}
