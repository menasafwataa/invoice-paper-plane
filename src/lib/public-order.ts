/**
 * Where the customer order page lives.
 *
 * The page is one standalone file served by GitHub Pages, so it opens on any phone with no install
 * and no account, and it does not depend on the app build. Change this line when it moves host.
 */
export const PUBLIC_ORDER_BASE = "https://menasafwataa.github.io/Almandoub-app";

/** The link a customer opens: no account, no install. Null until the company has a token. */
export function publicOrderLink(token: string | null | undefined): string | null {
  const clean = (token ?? "").trim();
  return clean ? `${PUBLIC_ORDER_BASE}/order.html?t=${encodeURIComponent(clean)}` : null;
}
